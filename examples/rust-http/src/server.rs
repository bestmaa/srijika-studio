use crate::{Boundary, config, connection};
use srijika_service::{Memory, Service};
use std::{io, sync::Arc, time::Duration};
use tokio::{
    runtime::Builder,
    sync::{Mutex, Semaphore},
};

pub fn launch<F: crate::Handler>(build: impl FnOnce(Boundary) -> F) -> io::Result<()> {
    let config = config::parse(std::env::args().skip(1))?;
    let host = build(Boundary {
        slots: Arc::new(Semaphore::new(config.concurrency)),
        service: Arc::new(Mutex::new(Service::new(Memory::default()))),
        deadline: config.deadline,
    });
    let runtime = Builder::new_multi_thread().enable_all().build()?;
    let result = runtime.block_on(connection::listen(config, host));
    runtime.shutdown_timeout(Duration::from_secs(1));
    result
}
