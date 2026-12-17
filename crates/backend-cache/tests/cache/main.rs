use srijika_cache::{Access, Cache, Memory, Record, Row, Scope};
mod access;
mod changes;
mod providers;
mod support;

fn each(run: impl Fn(Cache)) {
    run(Cache::new(Memory::default()));
    #[cfg(feature = "sqlite")]
    run(Cache::new(srijika_cache::Sqlite::open().unwrap()));
}

fn record() -> Record {
    Record {
        tenant: "north".into(),
        resource: "orders".into(),
        id: "42".into(),
    }
}
fn policy(actor: &str) -> Scope {
    Scope {
        record: record(),
        actor: actor.into(),
        route: "orders.read".into(),
        policy: "limited".into(),
        ttl_ms: 10,
    }
}
