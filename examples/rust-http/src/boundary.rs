use crate::{Response, failure};
use hyper::Request;
use hyper::body::{Body, Bytes};
use srijika_service::{Memory, Service};
use std::{sync::Arc, time::Duration};
use tokio::sync::{Mutex, Semaphore};
use tokio::time::{Instant, timeout_at};

#[derive(Clone)]
pub struct Boundary {
    pub(crate) service: Arc<Mutex<Service<Memory>>>,
    pub(crate) slots: Arc<Semaphore>,
    pub(crate) deadline: Duration,
}
impl Boundary {
    pub async fn handle<B>(&self, request: Request<B>) -> Response
    where
        B: Body<Data = Bytes>,
        B::Error: std::error::Error + Send + Sync + 'static,
    {
        let until = Instant::now() + self.deadline;
        let Ok(permit) = self.slots.clone().try_acquire_owned() else {
            return failure(503, "Service busy.");
        };
        timeout_at(until, self.run(request, until, permit))
            .await
            .unwrap_or_else(|_| failure(504, "Request cancelled."))
    }
}
