import type { FieldType } from './model.js';
import type { PublicContract, PublicResource } from './public-contract.js';
import { distinctSymbols, pascal, sdkInput, sdkResources } from './sdk-native.js';
import { successStatus } from './ir-validation.js';

const keywords = new Set(
  'as break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self static struct super trait true type unsafe use where while async await dyn abstract become box do final macro override priv typeof unsized virtual yield try gen'.split(
    ' ',
  ),
);
const rustName = (key: string) => (keywords.has(key) ? key + '_' : key);
const rustType = (type: FieldType) =>
  type === 'integer' ? 'i32' : type === 'boolean' ? 'bool' : 'String';
function queryType(type: string, resource: PublicResource) {
  const filters = Object.entries(resource.fields).filter(([, f]) => f.filter);
  const sorts = Object.entries(resource.fields)
    .filter(([, f]) => f.sort)
    .flatMap(([key]) => [key, '-' + key]);
  let fields = '    pub limit: Option<u8>,\n    pub offset: Option<u64>,\n';
  let build =
    '        let ' + (filters.length || sorts.length ? 'mut ' : '') + 'query = String::new();\n';
  if (sorts.length) {
    fields += '    pub sort: Option<String>,\n';
    build +=
      '        if let Some(sort) = &self.sort {\n            if !matches!(sort.as_str(), ' +
      sorts.map((name) => JSON.stringify(name)).join(' | ') +
      ') { return Err(Error::Input("invalid sort")); }\n            append(&mut query, "sort", sort);\n        }\n';
  }
  for (const [key, f] of filters) {
    fields += '    pub filter_' + key + ': Option<' + rustType(f.type) + '>,\n';
    build +=
      '        if let Some(v) = &self.filter_' +
      key +
      ' { append(&mut query, "filter.' +
      key +
      '", v); }\n';
  }
  return (
    '#[derive(Debug, Default)]\npub struct ' +
    type +
    ' {\n' +
    fields +
    '}\n\nimpl ' +
    type +
    ' {\n    fn encode(&self) -> Result<String, Error> {\n' +
    build +
    '        pagination(query, self.limit, self.offset)\n    }\n}\n\n'
  );
}

function formatted(type: FieldType) {
  return type === 'uuid' || type === 'timestamp';
}

function member(
  key: string,
  type: FieldType,
  mode: 'row' | 'required' | 'optional' | 'nullable',
  nullableRow = false,
) {
  const scalar = rustType(type);
  const typed =
    mode === 'required'
      ? scalar
      : mode === 'nullable'
        ? 'Option<Option<' + scalar + '>>'
        : 'Option<' + scalar + '>';
  const skip =
    mode === 'nullable' || mode === 'optional' ? ', skip_serializing_if = "Option::is_none"' : '';
  const read =
    mode !== 'row'
      ? ''
      : formatted(type)
        ? ', default, deserialize_with = "read_formatted::<_, ' +
          nullableRow +
          ', ' +
          (type === 'uuid') +
          '>"'
        : nullableRow
          ? ''
          : ', default, deserialize_with = "read_present"';
  return (
    '    #[serde(rename = "' +
    key +
    '"' +
    skip +
    read +
    ')]\n    pub ' +
    rustName(key) +
    ': ' +
    typed +
    ',\n'
  );
}

export function rustSdk(contract: PublicContract): Record<string, string> {
  const types = distinctSymbols(),
    methods = distinctSymbols();
  let structures = '',
    code = '';
  let list = false,
    usesId = false,
    formattedFields = false,
    requiredFields = false;
  for (const { id, tag, resource } of sdkResources(contract)) {
    const row = types(tag + 'Row'),
      names = distinctSymbols();
    structures +=
      '#[derive(Debug, serde::Deserialize)]\n#[serde(deny_unknown_fields)]\npub struct ' +
      row +
      ' {\n';
    for (const [key, f] of Object.entries(resource.fields)) {
      names(rustName(key));
      structures += member(key, f.type, 'row', f.nullable);
      formattedFields ||= formatted(f.type);
      requiredFields ||= !formatted(f.type) && !f.nullable;
    }
    structures += '}\n\n';
    for (const [name, op] of Object.entries(resource.operations)) {
      const method = methods(id + '_' + name.replaceAll('-', '_'));
      const prefix = tag + pascal(name);
      let args = '&self',
        body = 'None',
        path = JSON.stringify(op.path) + '.to_owned()';
      if (op.path.includes('/:id')) {
        usesId = true;
        args += ', id: &str';
        path = JSON.stringify(op.path) + '.replace("/:id", &segment(id)?)';
      }
      if (name === 'list') {
        list = true;
        const query = types(prefix + 'Query');
        args += ', query: &' + query;
        structures += queryType(query, resource);
        path += ' + &query.encode()?';
      }
      if (op.method === 'POST' || op.method === 'PATCH') {
        const input = types(prefix + 'Input');
        args += ', input: &' + input;
        body = 'Some(serde_json::to_vec(input).map_err(Error::Json)?)';
        const fields = sdkInput(resource, name, op);
        if (fields) {
          const used = distinctSymbols();
          const defaultable = fields.some(([, f]) => f.required) ? '' : ', Default';
          structures +=
            '#[derive(Debug, serde::Serialize' + defaultable + ')]\npub struct ' + input + ' {\n';
          for (const [key, f] of fields) {
            used(rustName(key));
            structures += member(
              key,
              f.type,
              f.required ? 'required' : f.nullable ? 'nullable' : 'optional',
            );
          }
          structures += '}\n\n';
        } else
          structures +=
            'pub type ' + input + ' = std::collections::BTreeMap<String, serde_json::Value>;\n\n';
      }
      const result = name === 'list' ? 'Page<' + row + '>' : name === 'delete' ? '()' : row;
      const call =
        'self.invoke(' +
        JSON.stringify(op.method) +
        ', ' +
        path +
        ', ' +
        body +
        ', ' +
        successStatus(name) +
        ')';
      code += '    pub fn ' + method + '(' + args + ') -> Result<' + result + ', Error> {\n';
      code +=
        name === 'list'
          ? '        let page: ' + result + ' = ' + call + '?;\n        page.checked()\n'
          : name === 'delete'
            ? '        ' + call + '\n'
            : '        let row: Item<' + row + '> = ' + call + '?;\n        Ok(row.data)\n';
      code += '    }\n';
    }
  }
  const source =
    runtime +
    (requiredFields ? readPresent : '') +
    (formattedFields ? readFormatted : '') +
    (formattedFields || usesId ? uuid : '') +
    (usesId ? segment : '') +
    (list ? pagination : '') +
    structures +
    'impl<T: Transport> Client<T> {\n' +
    code +
    '}\n';
  return { 'Cargo.toml': manifest, 'lib.rs': source };
}

const manifest = `[workspace]

[package]
name = "srijika-client"
version = "0.1.0"
edition = "2021"
publish = false

[lib]
path = "lib.rs"

[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
`;

const runtime = String.raw`#![forbid(unsafe_code)]

#[derive(Debug)]
pub struct Request {
    pub method: &'static str,
    pub path: String,
    pub body: Option<Vec<u8>>,
}

#[derive(Debug)]
pub struct Response {
    pub status: u16,
    pub body: Vec<u8>,
}

#[derive(Debug)]
pub enum Error {
    Input(&'static str),
    Transport(String),
    Api { status: u16, message: String },
    Json(serde_json::Error),
    InvalidResponse,
}

impl std::fmt::Display for Error {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Input(reason) => out.write_str(reason),
            Self::Transport(reason) => out.write_str(reason),
            Self::Api { status, message } => write!(out, "HTTP {status}: {message}"),
            Self::Json(reason) => reason.fmt(out),
            Self::InvalidResponse => out.write_str("invalid API response"),
        }
    }
}

impl std::error::Error for Error {}

pub trait Transport {
    fn send(&self, request: Request) -> Result<Response, String>;
}

impl<F> Transport for F where F: Fn(Request) -> Result<Response, String> {
    fn send(&self, request: Request) -> Result<Response, String> { self(request) }
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields, bound(deserialize = "T: serde::Deserialize<'de>"))]
pub struct Item<T> {
    #[serde(deserialize_with = "read_object")]
    pub data: T,
}

struct Object<T>(T);

impl<'de, T: serde::Deserialize<'de>> serde::Deserialize<'de> for Object<T> {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct ObjectVisitor<T>(std::marker::PhantomData<T>);

        impl<'de, T: serde::Deserialize<'de>> serde::de::Visitor<'de> for ObjectVisitor<T> {
            type Value = Object<T>;

            fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                formatter.write_str("an object")
            }

            fn visit_map<A: serde::de::MapAccess<'de>>(self, map: A) -> Result<Self::Value, A::Error> {
                T::deserialize(serde::de::value::MapAccessDeserializer::new(map)).map(Object)
            }
        }

        deserializer.deserialize_map(ObjectVisitor(std::marker::PhantomData))
    }
}

fn read_object<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where D: serde::Deserializer<'de>, T: serde::Deserialize<'de> {
    let Object(value) = serde::Deserialize::deserialize(deserializer)?;
    Ok(value)
}

pub struct Client<T> { transport: T }

impl<T: Transport> Client<T> {
    pub fn new(transport: T) -> Self { Self { transport } }

    fn invoke<R: serde::de::DeserializeOwned>(
        &self, method: &'static str, path: String, body: Option<Vec<u8>>, expected: u16,
    ) -> Result<R, Error> {
        if method == "PATCH" && body.as_deref() == Some(b"{}") {
            return Err(Error::Input("empty update"));
        }
        let reply = self.transport.send(Request { method, path, body }).map_err(Error::Transport)?;
        if reply.status != expected {
            #[derive(serde::Deserialize)]
            struct Failure { error: String }
            let message = serde_json::from_slice::<Failure>(&reply.body)
                .map(|v| v.error).unwrap_or_else(|_| "unexpected response".into());
            return Err(Error::Api { status: reply.status, message });
        }
        if expected == 204 {
            if !reply.body.is_empty() { return Err(Error::InvalidResponse); }
        } else if reply.body.iter().find(|byte| !byte.is_ascii_whitespace()) != Some(&b'{') {
            return Err(Error::InvalidResponse);
        }
        let data = if expected == 204 { b"null".as_slice() } else { &reply.body };
        serde_json::from_slice(data).map_err(Error::Json)
    }
}

`;

const readPresent = String.raw`fn read_present<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where D: serde::Deserializer<'de>, T: serde::Deserialize<'de> {
    T::deserialize(deserializer).map(Some)
}

`;

const readFormatted = String.raw`fn read_formatted<'de, D, const NULLABLE: bool, const UUID: bool>(
    deserializer: D,
) -> Result<Option<String>, D::Error>
where D: serde::Deserializer<'de> {
    let value: Option<String> = if NULLABLE {
        serde::Deserialize::deserialize(deserializer)?
    } else {
        Some(serde::Deserialize::deserialize(deserializer)?)
    };
    if let Some(text) = &value {
        let valid = if UUID { is_uuid(text) } else { is_timestamp(text) };
        if !valid { return Err(serde::de::Error::custom("invalid record field value")); }
    }
    Ok(value)
}

fn is_timestamp(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() != 24 || !bytes.iter().enumerate().all(|(index, byte)| match index {
        4 | 7 => *byte == b'-',
        10 => *byte == b'T',
        13 | 16 => *byte == b':',
        19 => *byte == b'.',
        23 => *byte == b'Z',
        _ => byte.is_ascii_digit(),
    }) {
        return false;
    }
    let number = |start, end| bytes[start..end].iter().fold(0u16, |n, b| n * 10 + u16::from(b - b'0'));
    let year = number(0, 4);
    let max_day = match number(5, 7) {
        4 | 6 | 9 | 11 => 30,
        2 if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => 29,
        2 => 28,
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        _ => return false,
    };
    (1..=max_day).contains(&number(8, 10)) && number(11, 13) < 24 &&
        number(14, 16) < 60 && number(17, 19) < 60
}

`;

const uuid = String.raw`fn is_uuid(value: &str) -> bool {
    value.len() == 36 && value.bytes().enumerate().all(|(index, byte)| {
        if matches!(index, 8 | 13 | 18 | 23) { byte == b'-' } else { byte.is_ascii_hexdigit() }
    })
}

`;

const segment = String.raw`fn segment(id: &str) -> Result<String, Error> {
    if !is_uuid(id) { return Err(Error::Input("expected a UUID")); }
    Ok(format!("/{id}"))
}

`;

const pagination = String.raw`#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PageInfo {
    pub limit: u8,
    pub offset: u64,
    pub has_more: bool,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields, bound(deserialize = "T: serde::Deserialize<'de>"))]
pub struct Page<T> {
    #[serde(deserialize_with = "read_rows")]
    pub data: Vec<T>,
    #[serde(deserialize_with = "read_object")]
    pub page: PageInfo,
}

fn read_rows<'de, D, T>(deserializer: D) -> Result<Vec<T>, D::Error>
where D: serde::Deserializer<'de>, T: serde::Deserialize<'de> {
    let rows: Vec<Object<T>> = serde::Deserialize::deserialize(deserializer)?;
    Ok(rows.into_iter().map(|Object(row)| row).collect())
}

impl<T> Page<T> {
    fn checked(self) -> Result<Self, Error> {
        let p = &self.page;
        if !(1..=100).contains(&p.limit) || p.offset >= 1 << 53 ||
            self.data.len() > p.limit as usize || p.has_more && self.data.len() != p.limit as usize {
            return Err(Error::InvalidResponse);
        }
        Ok(self)
    }
}

fn append(query: &mut String, key: &str, value: impl std::fmt::Display) {
    const HEX: &[u8] = b"0123456789ABCDEF";
    query.push(if query.is_empty() { '?' } else { '&' });
    query.push_str(key);
    query.push('=');
    for b in value.to_string().bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            query.push(char::from(b));
        } else {
            query.push('%');
            query.push(char::from(HEX[(b >> 4) as usize]));
            query.push(char::from(HEX[(b & 15) as usize]));
        }
    }
}

fn pagination(mut query: String, limit: Option<u8>, offset: Option<u64>) -> Result<String, Error> {
    if let Some(limit) = limit {
        if !(1..=100).contains(&limit) { return Err(Error::Input("invalid limit")); }
        append(&mut query, "limit", limit);
    }
    if let Some(offset) = offset {
        if offset >= 1 << 53 { return Err(Error::Input("invalid offset")); }
        append(&mut query, "offset", offset);
    }
    Ok(query)
}

`;
