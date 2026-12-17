use super::{Fault, Job, Mutex, Result, Semaphore, Settings, Store, Worker, mpsc, thread};
impl Worker {
    pub(crate) fn start(mut store: Store, settings: Settings) -> Result<Self> {
        let (jobs, rx) = mpsc::channel::<Option<Job>>();
        let handle = thread::Builder::new()
            .spawn(move || {
                while let Ok(Some(job)) = rx.recv() {
                    job(&mut store);
                }
            })
            .map_err(|_| Fault::Unavailable)?;
        Ok(Self {
            jobs,
            thread: Mutex::new(Some(handle)),
            gate: Semaphore::new(1),
            settings,
        })
    }
    pub(crate) fn shutdown(&self) {
        self.gate.close();
        let mut guard = self.thread.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(handle) = guard.take() {
            let _ = self.jobs.send(None);
            let _ = handle.join();
        }
    }
}
