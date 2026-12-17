use srijika_cache::{Access, Cache, Record, Row, Scope};

mod session;
pub use session::Session;
mod permission;

pub fn order() -> Record {
    Record {
        tenant: "north".into(),
        resource: "orders".into(),
        id: "42".into(),
    }
}
pub fn read(cache: &Cache, now: u64, user: &Session, total: i32) -> Result<Row, u16> {
    cache.read(
        now,
        || user.authorize(order()),
        || {
            Ok(Row::from_iter([
                ("id".into(), order().id.into()),
                ("total".into(), total.into()),
                ("internal_note".into(), "staff only".into()),
            ]))
        },
    )
}
