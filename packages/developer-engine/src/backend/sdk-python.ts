import type { PublicContract } from './public-contract.js';
import { successStatus } from './ir-validation.js';

const pythonRuntime = String.raw`"""Generated public client for Python 3.11 or newer."""
from collections.abc import Callable, Mapping
from datetime import datetime
from http.client import HTTPConnection, HTTPSConnection
import json
import re
from typing import NotRequired, TypedDict, cast
from urllib.parse import quote, urlencode, urlsplit

Transport = Callable[[str, str, Mapping[str, str], bytes | None], tuple[int, bytes]]
Page = TypedDict("Page", {"limit": int, "offset": int, "hasMore": bool})
_UUID = re.compile(r"[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}")
_TIMESTAMP = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z")


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def send(method: str, url: str, headers: Mapping[str, str], body: bytes | None) -> tuple[int, bytes]:
    target = urlsplit(url)
    connection = HTTPSConnection if target.scheme == "https" else HTTPConnection
    session = connection(target.netloc, timeout=30)
    try:
        session.request(method, target.path + ("?" + target.query if target.query else ""),
                        body=body, headers=dict(headers))
        response = session.getresponse()
        raw = response.read((16 << 20) + 1)
        if len(raw) > (16 << 20):
            raise ValueError("Response exceeds 16 MiB")
        return response.status, raw
    finally:
        session.close()


def _id(value: str) -> str:
    if not isinstance(value, str) or not _UUID.fullmatch(value):
        raise ValueError("Expected a UUID")
    return quote(value, safe="")


def _query(values: object) -> str:
    if not isinstance(values, dict) or not values:
        return ""
    return "?" + urlencode({k: str(v).lower() if isinstance(v, bool) else v
                            for k, v in values.items()})


`;

const client = String.raw`
def _object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate response field")
        result[key] = value
    return result


def _timestamp(value: str) -> bool:
    if not _TIMESTAMP.fullmatch(value):
        return False
    # datetime has no year zero. Year 400 has the same Gregorian calendar.
    try:
        datetime.fromisoformat("0400" + value[4:] if value.startswith("0000") else value)
    except ValueError:
        return False
    return True


def _validate(row: object, fields: Mapping[str, tuple[type, str, bool]]) -> None:
    if not isinstance(row, dict):
        raise ValueError("Expected a public record")
    for key, value in row.items():
        if key not in fields:
            raise ValueError("Unexpected record field")
        expected, kind, nullable = fields[key]
        if value is None and nullable:
            continue
        if type(value) is not expected:
            raise ValueError("Unexpected record field type")
        if ((kind == "integer" and not -(1 << 31) <= value < (1 << 31)) or
                (kind == "uuid" and not _UUID.fullmatch(value)) or
                (kind == "timestamp" and not _timestamp(value))):
            raise ValueError("Invalid record field value")


class Client:
    def __init__(self, base_url: str, headers: Mapping[str, str] | None = None,
                 transport: Transport = send):
        parts = urlsplit(base_url)
        if (parts.scheme not in ("http", "https") or not parts.hostname or
                parts.username is not None or "?" in base_url or "#" in base_url):
            raise ValueError("Use a service origin with an optional path prefix")
        self.base_url = base_url.rstrip("/")
        self.headers = dict(headers or {})
        self.transport = transport

    def _call(self, method: str, path: str, expected: int,
              fields: Mapping[str, tuple[type, str, bool]], listing: bool,
              body: Mapping[str, object] | None = None) -> object:
        headers = dict(self.headers)
        data = None
        if body is not None:
            data = json.dumps(dict(body), allow_nan=False).encode()
            headers["Content-Type"] = "application/json"
        status, raw = self.transport(method, self.base_url + path, headers, data)
        if status != expected:
            message = "HTTP " + str(status)
            try:
                decoded = json.loads(raw)
                if isinstance(decoded, dict) and isinstance(decoded.get("error"), str):
                    message = decoded["error"]
            except (ValueError, UnicodeError):
                pass
            raise ApiError(status, message)
        if status == 204:
            if raw:
                raise ValueError("Expected an empty response")
            return None
        result = json.loads(raw, object_pairs_hook=_object)
        keys = {"data","page"} if listing else {"data"}
        if not isinstance(result, dict) or set(result) != keys:
            raise ValueError("Invalid service response")
        if listing:
            rows, page = result["data"], result["page"]
            if (not isinstance(rows, list) or not isinstance(page, dict) or
                    set(page) != {"limit","offset","hasMore"} or
                    type(page["limit"]) is not int or not 1 <= page["limit"] <= 100 or
                    type(page["offset"]) is not int or not 0 <= page["offset"] < (1 << 53) or
                    type(page["hasMore"]) is not bool or len(rows) > page["limit"] or
                    (page["hasMore"] and len(rows) != page["limit"])):
                raise ValueError("Invalid page")
            for row in rows:
                _validate(row, fields)
        else:
            _validate(result["data"], fields)
        return result
`;

function scalar(type: string, nullable = false, optional = false) {
  const name =
    (type === 'boolean' ? 'bool' : type === 'integer' ? 'int' : 'str') +
    (nullable ? ' | None' : '');
  return optional ? 'NotRequired[' + name + ']' : name;
}
const quoted = JSON.stringify;
function dictionary(name: string, fields: [string, string][]) {
  return (
    name +
    ' = TypedDict(' +
    quoted(name) +
    ', {' +
    fields.map(([key, value]) => quoted(key) + ': ' + value).join(', ') +
    '})'
  );
}

export function pythonSdk(contract: PublicContract): Record<string, string> {
  const definitions: string[] = [],
    methods: string[] = [];
  const seen = new Set<string>();
  for (const [name, resource] of Object.entries(contract.resources)) {
    const fields = Object.entries(resource.fields);
    const row = 'Row_' + name;
    definitions.push(
      '_fields_' +
        name +
        ': dict[str, tuple[type, str, bool]] = {' +
        fields
          .map(
            ([key, f]) =>
              quoted(key) +
              ': (' +
              scalar(f.type) +
              ', ' +
              quoted(f.type) +
              ', ' +
              (f.nullable ? 'True' : 'False') +
              ')',
          )
          .join(', ') +
        '}',
    );
    definitions.push(
      dictionary(
        row,
        fields.map(([key, f]) => [key, scalar(f.type, f.nullable, true)]),
      ),
    );
    definitions.push(dictionary('Result_' + name, [['data', row]]));
    for (const [op, spec] of Object.entries(resource.operations)) {
      const method = name + '_' + op.replaceAll('-', '_');
      if (seen.has(method)) throw new Error('Python client method collision: ' + method);
      seen.add(method);
      const args: string[] = ['self'];
      let path = quoted(spec.path);
      if (spec.path.includes('/:id')) {
        args.push('record_id: str');
        path = path + '.replace("/:id", "/" + _id(record_id))';
      }
      let result = 'Result_' + name;
      let body = '';
      if (op === 'list') {
        definitions.push(
          dictionary('Page_' + name, [
            ['data', 'list[' + row + ']'],
            ['page', 'Page'],
          ]),
        );
        const query: [string, string][] = [
          ['limit', 'NotRequired[int]'],
          ['offset', 'NotRequired[int]'],
        ];
        if (fields.some(([, f]) => f.sort)) query.push(['sort', 'NotRequired[str]']);
        for (const [field, f] of fields)
          if (f.filter) query.push(['filter.' + field, scalar(f.type, false, true)]);
        definitions.push(dictionary('Query_' + name, query));
        args.push('query: Query_' + name + ' | None = None');
        path += ' + _query(query)';
        result = 'Page_' + name;
      } else if (spec.method === 'POST' || spec.method === 'PATCH') {
        let input = 'Input_' + method;
        if (op === 'create' || op === 'update')
          definitions.push(
            dictionary(
              input,
              fields
                .filter(([, f]) => f.writable)
                .map(([field, f]) => [
                  field,
                  scalar(f.type, f.nullable, f.nullable || op === 'update'),
                ]),
            ),
          );
        else if (spec.input)
          definitions.push(
            dictionary(
              input,
              Object.entries(spec.input).map(([field, f]) => [
                field,
                scalar(f.type, !f.required, !f.required),
              ]),
            ),
          );
        else input = 'Mapping[str, object]';
        args.push('body: ' + input);
        body = ', body';
      }
      const call =
        'self._call(' +
        quoted(spec.method) +
        ', ' +
        path +
        ', ' +
        successStatus(op) +
        ', _fields_' +
        name +
        ', ' +
        (op === 'list' ? 'True' : 'False') +
        body +
        ')';
      const signature = '    def ' + method + '(' + args.join(', ') + ') -> ';
      methods.push(
        op === 'delete'
          ? signature + 'None:\n        ' + call
          : signature + result + ':\n        return cast(' + result + ', ' + call + ')',
      );
    }
  }
  return {
    'srijika_client.py':
      pythonRuntime + definitions.join('\n') + '\n\n' + client + '\n' + methods.join('\n\n') + '\n',
  };
}
