use serde::de::{Deserializer, Error, MapAccess, Visitor};
use std::{collections::BTreeMap, fmt};
type Headers = BTreeMap<String, String>;

pub(crate) fn read<'de, D: Deserializer<'de>>(decoder: D) -> Result<Headers, D::Error> {
    decoder.deserialize_map(Unique)
}

struct Unique;
impl<'de> Visitor<'de> for Unique {
    type Value = Headers;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a map of distinct HTTP header names")
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Headers, A::Error> {
        let mut headers = Headers::new();
        while let Some((name, value)) = map.next_entry::<String, String>()? {
            if headers.insert(name.to_ascii_lowercase(), value).is_some() {
                return Err(A::Error::custom("duplicate header"));
            }
        }
        Ok(headers)
    }
}

#[cfg(test)]
mod tests;
