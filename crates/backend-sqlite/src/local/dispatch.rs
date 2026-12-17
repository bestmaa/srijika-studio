use super::{Backend, Database, Local, Result, Task, Transaction};

impl Database for Local {
    async fn transaction<T: Send, F>(&self, work: F) -> Result<T>
    where
        F: Send + for<'a> FnOnce(&'a mut dyn Transaction) -> Task<'a, T>,
    {
        match &self.0 {
            Backend::Server(db) => db.transaction(work).await,
            Backend::SQLite(worker) => worker.transaction(work).await,
        }
    }
    fn close(&self) {
        match &self.0 {
            Backend::Server(db) => db.close(),
            Backend::SQLite(worker) => worker.shutdown(),
        }
    }
}
