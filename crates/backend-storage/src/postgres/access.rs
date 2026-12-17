use super::{errors::classify, scope::Scope};
use crate::{Param, Row, Task, Transaction, codec};

impl Transaction for Scope<'_, '_> {
    fn query<'a>(&'a mut self, sql: &'a str, params: &'a [Param]) -> Task<'a, Vec<Row>> {
        Box::pin(async move {
            let values = self.arguments(sql, params)?;
            let result = self
                .tx
                .query(sql, &codec::binds(&values))
                .await
                .map_err(classify);
            self.finish(result.and_then(|rows| rows.into_iter().map(codec::decode).collect()))
        })
    }
    fn execute<'a>(&'a mut self, sql: &'a str, params: &'a [Param]) -> Task<'a, u64> {
        Box::pin(async move {
            let values = self.arguments(sql, params)?;
            let result = self
                .tx
                .execute(sql, &codec::binds(&values))
                .await
                .map_err(classify);
            self.finish(result)
        })
    }
}
