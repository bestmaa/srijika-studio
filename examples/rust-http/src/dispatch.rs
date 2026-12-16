use crate::{Boundary, Response, input, output, worker};
use hyper::Request;
use hyper::body::{Body, Bytes};
use tokio::{sync::OwnedSemaphorePermit, time::Instant};

impl Boundary {
    pub(crate) async fn run<B: Body<Data = Bytes>>(
        &self,
        request: Request<B>,
        until: Instant,
        permit: OwnedSemaphorePermit,
    ) -> Response
    where
        B::Error: std::error::Error + Send + Sync + 'static,
    {
        let request = match input::convert(request).await {
            Ok(r) => r,
            Err(e) => return output::encode(e.into()),
        };
        let service = self.service.clone().lock_owned().await;
        worker::dispatch(service, request, until, permit).await
    }
}
