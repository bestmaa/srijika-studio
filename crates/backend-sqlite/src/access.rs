use crate::workspace::Store;
use srijika_storage::{Fault, Param, Result, Row, Settings, Task, Transaction};
use std::{
    sync::{Mutex, mpsc},
    thread,
    time::Instant,
};
use tokio::{
    sync::{Semaphore, oneshot},
    time::timeout,
};
mod lifecycle;
mod request;
mod scope;
mod transaction;

type Job = Box<dyn FnOnce(&mut Store) + Send>;

pub(crate) struct Worker {
    jobs: mpsc::Sender<Option<Job>>,
    thread: Mutex<Option<thread::JoinHandle<()>>>,
    gate: Semaphore,
    settings: Settings,
}

struct Scope<'a> {
    worker: &'a Worker,
    active: bool,
    fault: Option<Fault>,
}
