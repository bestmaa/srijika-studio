use super::{Config, END, Error, Local, Queue, START, State};
use srijika_queue::{Delivery, run_one};
use std::sync::mpsc::channel;
use std::thread;

#[test]
fn graceful_stop_waits_for_an_active_handler() {
    let queue = Local::memory(Config::default()).unwrap();
    queue.enqueue("ready", 27, END, START).unwrap();
    let (start, started) = channel();
    let (stop, finish) = channel();
    thread::scope(|scope| {
        let handle = move |job: &Delivery<i32>| {
            start.send(job.payload).unwrap();
            finish.recv().unwrap();
            Ok(())
        };
        let worker = scope.spawn(|| run_one(&queue, || START, handle));
        let payload = started.recv().unwrap();
        let waiting = queue.shutdown(START);
        let stopped = queue.claim(START);
        stop.send(()).unwrap();
        assert_eq!(payload, 27);
        assert_eq!(waiting, Ok(false));
        assert!(matches!(stopped, Err(Error::Closed)));
        assert_eq!(worker.join().unwrap(), Ok(Some(State::Done)));
    });
    assert_eq!(queue.shutdown(START), Ok(true));
}
