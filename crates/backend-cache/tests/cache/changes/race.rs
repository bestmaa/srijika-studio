use super::{each, policy, read, record};
use crate::support::{order, selected};
use std::sync::Barrier;

#[test]
fn late_load_cannot_overwrite_a_committed_value() {
    each(|cache| {
        let gate = Barrier::new(2);
        let scope = || Some(policy("mia"));
        let authorize = || Ok::<_, u16>(selected(scope()));
        std::thread::scope(|workers| {
            let delayed = || {
                gate.wait();
                gate.wait();
                Ok(order(10))
            };
            let reader = &cache;
            let slow = workers.spawn(move || reader.read(1, authorize, delayed));
            gate.wait();
            cache.change(&record(), || Ok::<_, u16>(())).unwrap();
            let current = read(&cache, 2, scope(), 20);
            gate.wait();
            assert_eq!(current, 20);
            assert_eq!(slow.join().unwrap().unwrap()["total"], 10);
        });
        assert_eq!(read(&cache, 3, scope(), 30), 20);
    })
}
