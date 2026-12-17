use super::{Access, Cache, Row, Scope};

pub fn selected(scope: Option<Scope>) -> Access {
    Access {
        fields: vec!["total".into()],
        scope,
    }
}

pub fn order(amount: i32) -> Row {
    Row::from_iter([
        ("total".into(), amount.into()),
        ("internal".into(), "private".into()),
    ])
}

pub fn read(c: &Cache, now: u64, scope: Option<Scope>, amount: i32) -> i64 {
    let view = c
        .read(now, || Ok::<_, u16>(selected(scope)), || Ok(order(amount)))
        .unwrap();
    assert!(!view.contains_key("internal"));
    view["total"].as_i64().unwrap()
}
