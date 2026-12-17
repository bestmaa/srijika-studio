#[derive(Clone)]
pub struct Record {
    pub tenant: String,
    pub resource: String,
    pub id: String,
}

#[derive(Clone)]
pub struct Scope {
    pub record: Record,
    pub actor: String,
    pub route: String,
    pub policy: String,
    pub ttl_ms: u64,
}

/// Only fields explicitly approved by the current authorization check may be returned.
/// Leave scope unset for sensitive, dynamic or otherwise uncacheable reads.
#[derive(Default)]
pub struct Access {
    pub fields: Vec<String>,
    pub scope: Option<Scope>,
}
impl Access {
    pub(crate) fn project(&self, mut row: crate::Row) -> crate::Row {
        row.retain(|key, _| self.fields.contains(key));
        row
    }
}
