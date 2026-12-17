use super::scope::Scope;
use crate::{Param, Result, codec};
use tokio_postgres::types::ToSql;

type Values = Vec<Box<dyn ToSql + Sync + Send>>;

impl Scope<'_, '_> {
    pub(super) fn arguments(&mut self, sql: &str, params: &[Param]) -> Result<Values> {
        self.start(sql)?;
        codec::encode(params).inspect_err(|e| self.fault = Some(*e))
    }
}
