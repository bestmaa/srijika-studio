use srijika_queue::{Config, Local, Queue, State};
const NOW: u64 = 1_700_000_000_000;

pub type Jobs = Local<[i64; 2]>;

pub fn open(concurrency: usize) -> Option<Jobs> {
    Jobs::memory(Config {
        concurrency,
        ..Config::default()
    })
    .ok()
}

pub fn deliver(jobs: &Jobs, n: usize) -> Option<i64> {
    let id = format!("order:{n}");
    jobs.enqueue(&id, [125, 2], NOW + 60_000, NOW).ok()?;
    let job = jobs.claim(NOW).ok()??;
    let [price, units] = job.payload;
    let result = price * units;
    (jobs.ack(&job, NOW).ok()? == State::Done).then_some(result)
}
