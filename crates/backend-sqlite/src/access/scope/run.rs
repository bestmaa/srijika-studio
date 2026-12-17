use super::{Fault, Param, Result, Row, Scope};
use crate::sql;
impl Scope<'_> {
    pub(super) async fn run(
        &mut self,
        sql: &str,
        params: &[Param],
        read: bool,
    ) -> Result<(Vec<Row>, u64)> {
        if let Some(error) = self.fault {
            return Err(error);
        }
        self.fault = Some(Fault::Cancelled);
        let source = sql.to_owned();
        let values = params.to_vec();
        let result = self
            .worker
            .request(move |store| sql::run(store, &source, &values, read))
            .await;
        self.fault = result.as_ref().err().copied();
        result
    }
}
