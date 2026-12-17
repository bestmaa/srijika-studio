use super::{Fault, Param, Result, Row, Scope, Task, Transaction};
mod run;
use super::Worker;
impl Transaction for Scope<'_> {
    fn query<'a>(&'a mut self, sql: &'a str, params: &'a [Param]) -> Task<'a, Vec<Row>> {
        Box::pin(async move { self.run(sql, params, true).await.map(|v| v.0) })
    }
    fn execute<'a>(&'a mut self, sql: &'a str, params: &'a [Param]) -> Task<'a, u64> {
        Box::pin(async move { self.run(sql, params, false).await.map(|v| v.1) })
    }
}
impl Drop for Scope<'_> {
    fn drop(&mut self) {
        if self.active {
            let rollback = |store: &mut crate::workspace::Store| store.rollback();
            let _ = self.worker.jobs.send(Some(Box::new(rollback)));
        }
    }
}
impl<'a> Scope<'a> {
    pub(super) fn new(worker: &'a Worker) -> Self {
        Self {
            worker,
            active: true,
            fault: None,
        }
    }
}
