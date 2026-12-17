use crate::book::Book;
use crate::snapshot::Snapshot;
use std::marker::PhantomData;
use std::sync::Mutex;
mod change;
mod open;
mod session;
mod worker;

pub struct Local<T> {
    storage: Option<Snapshot>,
    state: Mutex<Session>,
    payload: PhantomData<fn() -> T>,
}
struct Session {
    book: Book,
    draining: bool,
    failed: bool,
}
impl<T> Local<T> {
    fn create(book: Book, storage: Option<Snapshot>) -> Self {
        let state = Session::new(book);
        Self {
            storage,
            state: Mutex::new(state),
            payload: PhantomData,
        }
    }
}
