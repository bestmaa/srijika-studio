use super::{Cache, Memory, policy, record};
use crate::support::read;
use srijika_cache::{Entry, Provider, Unavailable};
use std::sync::{Arc, Mutex};
mod binding;
mod inspect;

type Signal = Arc<Mutex<&'static str>>;
struct Flaky(Memory, Signal);

fn configured() -> (Cache, Signal) {
    let gate = Arc::new(Mutex::new("ok"));
    (Cache::new(Flaky(Memory::default(), gate.clone())), gate)
}

#[test]
fn failed_invalidation_is_fenced_after_recovery() {
    let (c, gate) = configured();
    let get = |total| read(&c, 1, Some(policy("sam")), total);
    assert_eq!(get(20), 20);
    *gate.lock().unwrap() = "invalidate";
    assert_eq!(c.change(&record(), || Ok::<_, u16>(1)), Ok(1));
    *gate.lock().unwrap() = "ok";
    assert_eq!(get(40), 40);
    assert_eq!(get(50), 40);
}
