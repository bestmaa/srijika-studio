use serde::de::{Deserialize, Deserializer, Error, MapAccess, Visitor};
use serde_json::value::RawValue;
use std::collections::BTreeMap;
use std::fmt;

pub(super) struct Fields(pub(super) BTreeMap<String, Box<RawValue>>);
struct Unique;

impl<'de> Deserialize<'de> for Fields {
    fn deserialize<D: Deserializer<'de>>(input: D) -> Result<Self, D::Error> {
        input.deserialize_map(Unique)
    }
}

impl<'de> Visitor<'de> for Unique {
    type Value = Fields;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("an object with unique fields")
    }
    fn visit_map<A: MapAccess<'de>>(self, mut input: A) -> Result<Fields, A::Error> {
        let mut row = BTreeMap::new();
        while let Some((key, value)) = input.next_entry()? {
            if row.len() >= 32 || row.insert(key, value).is_some() {
                return Err(A::Error::custom("invalid gateway fields"));
            }
        }
        Ok(Fields(row))
    }
}
