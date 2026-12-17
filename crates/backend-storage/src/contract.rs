use crate::Result;
use serde_json::{Map, Value};
use std::pin::Pin;

pub type Row = Map<String, Value>;
pub type Task<'a, T> = Pin<Box<dyn Future<Output = Result<T>> + Send + 'a>>;
#[derive(Clone)]
pub enum Param {
    Null,
    Text(String),
    Integer(i32),
    BigInt(i64),
    Boolean(bool),
    Uuid(String),
    Timestamp(String),
    Json(Value),
    Bytes(Vec<u8>),
}
pub trait Transaction: Send {
    fn query<'a>(&'a mut self, sql: &'a str, params: &'a [Param]) -> Task<'a, Vec<Row>>;
    fn execute<'a>(&'a mut self, sql: &'a str, params: &'a [Param]) -> Task<'a, u64>;
}
pub trait Database: Send + Sync {
    fn transaction<T: Send, F>(&self, work: F) -> impl Future<Output = Result<T>> + Send
    where
        F: Send + for<'a> FnOnce(&'a mut dyn Transaction) -> Task<'a, T>;
    fn close(&self);
}
