use crate::{Bindings, Call, Error, Request, Result, Scope};
use serde_json::Value;
use srijika_storage::{Database, Row, Task, Transaction};
pub(super) struct Probe(pub Value);

impl Bindings for Probe {
    async fn authenticate(&self, request: &Request) -> Result<Value> {
        assert_eq!(request.body, self.0, "authentication input");
        Ok(Value::from("staff"))
    }
    fn scope(&self, call: &Call<'_>) -> Result<Scope> {
        assert_eq!(*call.input, self.0, "policy input");
        Err(Error::denied())
    }
    async fn action(&self, _: &mut dyn Transaction, _: &Call<'_>, _: Row) -> Result<Row> {
        unreachable!()
    }
}

pub(super) struct Db;
impl Database for Db {
    async fn transaction<T: Send, F>(&self, _: F) -> srijika_storage::Result<T>
    where
        F: Send + for<'a> FnOnce(&'a mut dyn Transaction) -> Task<'a, T>,
    {
        panic!("the policy denied access")
    }
    fn close(&self) {}
}
