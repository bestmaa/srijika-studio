export const rustQuery = String.raw`use crate::Rows;
use crate::dispatch::{Failure, Field, Route};
use serde_json::{Value, json};
use std::cmp::Ordering;
use std::collections::BTreeSet;

fn compare(a: &Value, b: &Value) -> Ordering {
    match (a, b) {
        (Value::Null, Value::Null) => Ordering::Equal,
        (Value::Null, _) => Ordering::Greater,
        (_, Value::Null) => Ordering::Less,
        (Value::Bool(x), Value::Bool(y)) => x.cmp(y),
        (Value::Number(x), Value::Number(y)) => x.as_i64().cmp(&y.as_i64()),
        (Value::String(x), Value::String(y)) => x.cmp(y),
        _ => Ordering::Equal,
    }
}
fn parse(field: &Field, value: &str) -> Result<Value, Failure> {
    let bad = Failure::invalid;
    match field.kind {
        "integer" if !value.starts_with('+') => {
            value.parse::<i32>().map(Value::from).map_err(|_| bad())
        }
        "boolean" => value.parse::<bool>().map(Value::from).map_err(|_| bad()),
        "uuid" => crate::models::normalize_uuid(value)
            .map(Value::from)
            .ok_or_else(bad),
        "timestamp" => crate::models::normalize_timestamp(value)
            .map(Value::from)
            .ok_or_else(bad),
        "text" => Ok(value.into()),
        _ => Err(bad()),
    }
}

fn number(raw: &str, max: u64) -> Result<usize, Failure> {
    let invalid = || Failure::new(400, "Invalid pagination.");
    if !raw.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid());
    }
    raw.parse::<u64>()
        .ok()
        .filter(|v| *v <= max)
        .and_then(|v| v.try_into().ok())
        .ok_or_else(invalid)
}
pub(crate) fn list(route: &Route, query: &str, rows: &Rows) -> Result<Value, Failure> {
    let mut seen = BTreeSet::new();
    let (mut limit, mut offset, mut sort, mut desc) = (25, 0, "id", false);
    let mut filters = Vec::new();
    let invalid = || Failure::new(400, "Invalid query parameters.");
    for (key, raw) in form_urlencoded::parse(query.as_bytes()) {
        if !seen.insert(key.clone()) {
            return Err(invalid());
        }
        match key.as_ref() {
            "limit" => {
                limit = number(&raw, 100)?;
                if limit == 0 {
                    return Err(Failure::new(400, "Invalid pagination."));
                }
            }
            "offset" => offset = number(&raw, 9007199254740991)?,
            "sort" => {
                desc = raw.starts_with('-');
                let name = raw.strip_prefix('-').unwrap_or(&raw);
                sort = route
                    .fields
                    .iter()
                    .find(|field| field.name == name && !field.private && field.sort)
                    .ok_or_else(invalid)?
                    .name;
            }
            _ => {
                let name = key.strip_prefix("filter.").ok_or_else(invalid)?;
                let field = route
                    .fields
                    .iter()
                    .find(|field| field.name == name && !field.private && field.filter)
                    .ok_or_else(|| Failure::new(400, "Unknown query field."))?;
                filters.push((field.name, parse(field, &raw)?));
            }
        }
    }
    let mut matches: Vec<_> = rows
        .values()
        .filter(|row| filters.iter().all(|(k, v)| row[*k] == *v))
        .collect();
    matches.sort_by(|a, b| {
        let order = compare(&a[sort], &b[sort]);
        (if desc { order.reverse() } else { order }).then_with(|| compare(&a["id"], &b["id"]))
    });
    let more = matches.len().saturating_sub(offset) > limit;
    let data = matches
        .into_iter()
        .skip(offset)
        .take(limit)
        .map(|row| route.project(row))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(json!({"data":data,"page":{"limit":limit,"offset":offset,"hasMore":more}}))
}
`;
