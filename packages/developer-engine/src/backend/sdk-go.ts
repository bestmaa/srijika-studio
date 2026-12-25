import type { FieldType } from './model.js';
import type { PublicContract, PublicResource } from './public-contract.js';
import { distinctSymbols, pascal, sdkInput, sdkResources } from './sdk-native.js';
import { successStatus } from './ir-validation.js';

const goType = (type: FieldType) =>
  type === 'integer' ? 'int32' : type === 'boolean' ? 'bool' : 'string';
const field = (key: string, type: string, optional: boolean) =>
  '\t' + pascal(key) + ' ' + type + ' `json:"' + key + (optional ? ',omitempty' : '') + '"`\n';

function queryType(type: string, resource: PublicResource) {
  const filters = Object.entries(resource.fields).filter(([, f]) => f.filter);
  const sorts = Object.entries(resource.fields)
    .filter(([, f]) => f.sort)
    .flatMap(([key]) => [key, '-' + key]);
  let fields = '\tLimit, Offset *int64\n';
  let build = '\tv := url.Values{}\n';
  for (const [key, f] of filters) {
    const member = 'Filter' + pascal(key);
    fields += '\t' + member + ' *' + goType(f.type) + '\n';
    build +=
      '\tif q.' +
      member +
      ' != nil { v.Set("filter.' +
      key +
      '", fmt.Sprint(*q.' +
      member +
      ')) }\n';
  }
  if (sorts.length) {
    fields += '\tSort string\n';
    build +=
      '\tswitch q.Sort {\n\tcase "":\n\tcase ' +
      sorts.map((x) => JSON.stringify(x)).join(', ') +
      ': v.Set("sort", q.Sort)\n\tdefault: return "", errors.New("invalid sort")\n\t}\n';
  }
  return (
    'type ' +
    type +
    ' struct {\n' +
    fields +
    '}\n\nfunc (q ' +
    type +
    ') query() (string, error) {\n' +
    build +
    '\treturn pagination(v, q.Limit, q.Offset)\n}\n\n'
  );
}

export function goSdk(contract: PublicContract): Record<string, string> {
  const types = distinctSymbols(),
    methods = distinctSymbols();
  let out = runtime;
  for (const { tag, resource } of sdkResources(contract)) {
    const names = distinctSymbols();
    const row = types(tag + 'Row');
    out += 'type ' + row + ' struct {\n';
    for (const [key, f] of Object.entries(resource.fields)) {
      names(pascal(key));
      out += field(key, '*' + goType(f.type), false);
    }
    out += '}\n\n';
    for (const [name, op] of Object.entries(resource.operations)) {
      const method = methods(tag + pascal(name));
      const id = op.path.includes('/:id');
      let args = 'ctx context.Context' + (id ? ', id string' : '');
      let body = 'nil';
      if (name === 'list') {
        const query = types(method + 'Query');
        args += ', q ' + query;
        out += queryType(query, resource);
      }
      if (op.method === 'POST' || op.method === 'PATCH') {
        const input = types(method + 'Input');
        args += ', input ' + input;
        body = 'input';
        const fields = sdkInput(resource, name, op);
        if (fields) {
          const used = distinctSymbols();
          out += 'type ' + input + ' struct {\n';
          for (const [key, f] of fields) {
            used(pascal(key));
            out += field(
              key,
              (f.required ? '' : f.nullable ? '**' : '*') + goType(f.type),
              !f.required,
            );
          }
          out += '}\n\n';
        } else out += 'type ' + input + ' map[string]any\n\n';
      }
      const result =
        name === 'delete'
          ? 'error'
          : name === 'list'
            ? '(Page[' + row + '], error)'
            : '(' + row + ', error)';
      out += 'func (c *Client) ' + method + '(' + args + ') ' + result + ' {\n';
      const path = JSON.stringify(op.path);
      const request =
        'ctx, ' +
        JSON.stringify(op.method) +
        ', ' +
        path +
        ', ' +
        (id ? 'id' : '""') +
        ', ' +
        body +
        ', ' +
        successStatus(name);
      if (name === 'list')
        out +=
          '\tquery, err := q.query()\n\tif err != nil { return Page[' +
          row +
          ']{}, err }\n\treturn listRows[' +
          row +
          '](c, ctx, ' +
          path +
          '+query)\n';
      else if (name === 'delete') out += '\treturn c.send(' + request + ', nil)\n';
      else out += '\treturn oneRow[' + row + '](c, ' + request + ')\n';
      out += '}\n\n';
    }
  }
  return {
    'go.mod': 'module example.org/srijika/client\n\ngo 1.22\n',
    'client.go': out.trimEnd() + '\n',
  };
}

const runtime = String.raw`package client

import (
  "bytes"
  "context"
  "encoding/json"
  "errors"
  "fmt"
  "io"
  "net/http"
  "net/url"
  "regexp"
  "strings"
)

type Transport interface { Do(*http.Request) (*http.Response, error) }
type Client struct { base string; http Transport }
type APIError struct { Status int; Message string }

func (e *APIError) Error() string { return fmt.Sprintf("HTTP %d: %s", e.Status, e.Message) }

func New(base string, transport Transport) (*Client, error) {
  u, err := url.Parse(base)
  if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" ||
     u.User != nil || strings.ContainsAny(base, "?#") {
    return nil, errors.New("expected an HTTP service URL with optional mount")
  }
  if transport == nil { transport = http.DefaultClient }
  return &Client{strings.TrimRight(base, "/"), transport}, nil
}

func Ptr[T any](v T) *T { return &v }
func Set[T any](v T) **T { return Ptr(&v) }
func Null[T any]() **T { return Ptr((*T)(nil)) }

type PageInfo struct { Limit, Offset int64; HasMore bool }
type Page[T any] struct { Data []T; Page PageInfo }

var uuid = regexp.MustCompile("^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$")
var malformed = errors.New("invalid API response")

func pagination(v url.Values, limit, offset *int64) (string, error) {
  if limit != nil {
    if *limit < 1 || *limit > 100 { return "", errors.New("invalid limit") }
    v.Set("limit", fmt.Sprint(*limit))
  }
  if offset != nil {
    if *offset < 0 || *offset >= 1<<53 { return "", errors.New("invalid offset") }
    v.Set("offset", fmt.Sprint(*offset))
  }
  if len(v) == 0 { return "", nil }
  return "?" + v.Encode(), nil
}

func (c *Client) send(ctx context.Context, method, path, id string, input any, status int, out any) error {
  if strings.Contains(path, "/:id") {
    if !uuid.MatchString(id) { return errors.New("expected a UUID") }
    path = strings.Replace(path, "/:id", "/"+url.PathEscape(id), 1)
  }
  var payload []byte
  if input != nil {
    data, err := json.Marshal(input)
    if err != nil { return err }
    if len(data)==0 || data[0]!='{' || method == "PATCH" && len(data)==2 { return errors.New("invalid request payload") }
    payload = data
  }
  req, err := http.NewRequestWithContext(ctx, method, c.base+path, bytes.NewReader(payload))
  if err != nil { return err }
  if input != nil { req.Header.Set("Content-Type", "application/json") }
  res, err := c.http.Do(req)
  if err != nil { return err }
  if res == nil || res.Body == nil { return malformed }
  defer res.Body.Close()
  const capBytes = 16 << 20
  raw, err := io.ReadAll(io.LimitReader(res.Body, capBytes + 1))
  if err != nil { return err }
  if res.StatusCode != status {
    var msg struct { Error string }
    if json.Unmarshal(raw, &msg) != nil || msg.Error == "" { msg.Error = http.StatusText(res.StatusCode) }
    return &APIError{res.StatusCode, msg.Error}
  }
  if len(raw) > capBytes { return malformed }
  if status == 204 {
    if len(raw)!=0 { return malformed }
    return nil
  }
  decoder := json.NewDecoder(bytes.NewReader(raw))
  decoder.DisallowUnknownFields()
  if decoder.Decode(out) != nil || decoder.Decode(new(any)) != io.EOF { return malformed }
  return nil
}

func oneRow[T any](c *Client, ctx context.Context, method, path, id string, input any, status int) (T,error) {
  var result struct { Data *T }
  var zero T
  if err := c.send(ctx,method,path,id,input,status,&result); err != nil { return zero,err }
  if result.Data == nil { return zero,malformed }
  return *result.Data,nil
}

func listRows[T any](c *Client, ctx context.Context, path string) (Page[T],error) {
  var result struct {
    Data []T
    Page struct { Limit, Offset *int64; HasMore *bool }
  }
  if err := c.send(ctx,"GET",path,"",nil,200,&result); err != nil { return Page[T]{},err }
  p := result.Page
  if result.Data == nil || p.Limit == nil || p.Offset == nil || p.HasMore == nil ||
     *p.Limit < 1 || *p.Limit > 100 || *p.Offset < 0 || *p.Offset >= 1<<53 ||
     int64(len(result.Data)) > *p.Limit || *p.HasMore && int64(len(result.Data)) != *p.Limit {
    return Page[T]{},malformed
  }
  return Page[T]{result.Data, PageInfo{*p.Limit, *p.Offset, *p.HasMore}},nil
}

`;
