use super::{Fault, Result, Store, Worker, oneshot};

impl Worker {
    pub(super) async fn request<T: Send + 'static>(
        &self,
        work: impl FnOnce(&mut Store) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let (reply, rx) = oneshot::channel();
        let job = move |store: &mut Store| {
            if !reply.is_closed() {
                let _ = reply.send(work(store));
            }
        };
        self.jobs
            .send(Some(Box::new(job)))
            .map_err(|_| Fault::Closed)?;
        rx.await.map_err(|_| Fault::Closed)?
    }
}
impl Drop for Worker {
    fn drop(&mut self) {
        self.shutdown();
    }
}
