use super::{Config, END, Error, Local, Queue, START, State};
mod drain;
mod worker;

#[test]
fn caps_live_leases_across_workers() {
    let config = Config {
        concurrency: 2,
        ..Config::default()
    };
    let q = Local::memory(config).unwrap();
    for id in 0..10 {
        q.enqueue(&id.to_string(), id, END, START).unwrap();
    }
    let jobs = std::thread::scope(|scope| {
        let threads: Vec<_> = (0..10)
            .map(|_| scope.spawn(|| q.claim(START).unwrap()))
            .collect();
        threads
            .into_iter()
            .filter_map(|t| t.join().unwrap())
            .collect::<Vec<_>>()
    });
    assert_eq!(jobs.len(), 2);
    assert_ne!(jobs[0].id, jobs[1].id);
    assert_ne!(jobs[0].token, jobs[1].token);
    q.ack(&jobs[1], START).unwrap();
    assert!(q.claim(START).unwrap().is_some());
}
