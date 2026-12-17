mod check;
use crate::{Access, Record};
use uuid::Uuid;
mod digest;
mod hash;
mod validate;

pub(crate) struct Key {
    pub id: String,
    pub tag: String,
    pub expires: u64,
}
impl Key {
    pub(crate) fn prepare(space: Uuid, access: &Access, now: u64) -> Option<Self> {
        let scope = access.scope.as_ref()?;
        if !validate::eligible(scope, &access.fields) {
            return None;
        }
        let expires = now.checked_add(scope.ttl_ms)?;
        let tag = hash::record(space, &scope.record);
        let id = hash::projection(space, &tag, scope, &access.fields);
        Some(Self { id, tag, expires })
    }
    pub(crate) fn tag(space: Uuid, record: &Record) -> String {
        hash::record(space, record)
    }
}
