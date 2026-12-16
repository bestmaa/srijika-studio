use crate::execute::{BTreeMap, Param, query};
use query::Plan;

pub(super) fn insert(plan: &mut Plan, values: BTreeMap<String, Param>) -> String {
    plan.params.clear();
    if values.is_empty() {
        return format!("INSERT INTO {} DEFAULT VALUES", plan.table);
    }
    let mut columns = Vec::new();
    let mut slots = Vec::new();
    for (key, value) in values {
        columns.push(format!("\"{key}\""));
        slots.push(plan.bind(value));
    }
    let cols = columns.join(",");
    let data = slots.join(",");
    format!("INSERT INTO {} ({cols}) VALUES ({data})", plan.table)
}

pub(super) fn update(plan: &mut Plan, values: BTreeMap<String, Param>) -> String {
    let mut assignments = Vec::new();
    for (key, value) in values {
        assignments.push(format!("\"{key}\" = {}", plan.bind(value)));
    }
    let data = assignments.join(",");
    format!("UPDATE {} SET {data}{}", plan.table, plan.condition)
}
