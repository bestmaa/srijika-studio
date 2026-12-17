const values = `
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub enum Input<T> {
    #[default]
    Missing,
    Null,
    Value(T),
}

impl<T> Input<T> {
    pub fn is_missing(&self) -> bool {
        matches!(self, Self::Missing)
    }
}

impl<T> From<Option<T>> for Input<T> {
    fn from(value: Option<T>) -> Self {
        value.map_or(Self::Null, Self::Value)
    }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Input<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Option::<T>::deserialize(d).map(Self::from)
    }
}

impl<T: Serialize> Serialize for Input<T> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Missing => Err(serde::ser::Error::custom("Omit a missing field.")),
            Self::Null => s.serialize_none(),
            Self::Value(value) => value.serialize(s),
        }
    }
}`;

const uuid = `pub fn normalize_uuid(value: &str) -> Option<String> {
    let canonical = uuid::Uuid::parse_str(value).ok()?.hyphenated().to_string();
    canonical.eq_ignore_ascii_case(value).then_some(canonical)
}`;

const timestamp = `pub fn normalize_timestamp(value: &str) -> Option<String> {
    if value.as_bytes().get(10) != Some(&b'T') {
        return None;
    }
    let parsed = chrono::DateTime::parse_from_rfc3339(value).ok()?;
    let utc = parsed.to_utc().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    if utc.len() != 24 || parsed.timestamp_subsec_nanos() >= 1_000_000_000 {
        return None;
    }
    Some(utc)
}`;

const present = `// Nullable stored columns must still be present on a full row.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<T, D::Error> {
    T::deserialize(d)
}`;

const nonNull = `fn non_null<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Input<T>, D::Error> {
    T::deserialize(d).map(Input::Value)
}`;

export function rustValues(used: ReadonlySet<string>, mode: 'service' | 'types' = 'service') {
  const imports = 'use serde::{Deserialize, Deserializer, Serialize, Serializer};';
  const json = mode === 'service' ? '\nuse serde_json::Value;' : '';
  const result = [imports + json + '\n' + values, uuid, timestamp];
  if (used.has('present')) result.push(present);
  if (used.has('non_null')) result.push(nonNull);
  for (const key of ['uuid', 'timestamp']) {
    const scalar = `parse_${key}(String::deserialize(d)?)`;
    const optional = `Option::<String>::deserialize(d)?.map(parse_${key}).transpose()`;
    const conversions = [
      [key, 'String', scalar],
      ['nullable_' + key, 'Option<String>', optional],
      ['optional_' + key, 'Input<String>', optional + '.map(Input::from)'],
      ['non_null_' + key, 'Input<String>', scalar + '.map(Input::Value)'],
    ] as const;
    if (!conversions.some(([name]) => used.has(name))) continue;
    result.push(`fn parse_${key}<E: serde::de::Error>(value: String) -> Result<String, E> {
    normalize_${key}(&value).ok_or_else(|| E::custom("Invalid ${key}."))
}`);
    for (const [name, type, body] of conversions)
      if (used.has(name)) {
        result.push(`fn ${name}<'de, D: Deserializer<'de>>(d: D) -> Result<${type}, D::Error> {
    ${body}
}`);
      }
  }
  return result.join('\n\n');
}
