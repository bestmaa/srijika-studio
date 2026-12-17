use super::{Access, Record, Scope, Session};

impl Session<'_> {
    pub(super) fn authorize(&self, record: Record) -> Result<Access, u16> {
        if !self.read || self.tenant != record.tenant {
            return Err(403);
        }
        let mut fields = vec!["id".into()];
        if self.finance {
            fields.push("total".into());
        }
        Ok(Access {
            fields,
            scope: Some(Scope {
                record,
                actor: self.id.into(),
                route: "GET /api/orders/:id".into(),
                policy: "branch-v1".into(),
                ttl_ms: 5_000,
            }),
        })
    }
}
