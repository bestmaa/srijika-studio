use super::{Call, Plan, Result, Scope, filters};
use crate::execute::{BTreeMap, Error};

fn number(raw: &str, min: i64, max: i64) -> Result<i64> {
    raw.parse()
        .ok()
        .filter(|v| (min..=max).contains(v) && raw.bytes().all(|b| b.is_ascii_digit()))
        .ok_or_else(|| Error::new(400, "Invalid pagination."))
}

pub(super) fn parse(plan: &mut Plan, call: &Call<'_>, scope: &Scope) -> Result<()> {
    let mut counts = BTreeMap::new();
    for (key, _) in call.query {
        *counts.entry(key).or_insert(0) += 1;
    }
    for (key, raw) in call.query {
        if call.operation != "list" || counts[key] != 1 {
            return Err(Error::new(400, "Invalid query parameters."));
        }
        match key.as_str() {
            "limit" => plan.limit = number(raw, 1, 100)?,
            "offset" => plan.offset = number(raw, 0, 9_007_199_254_740_991)?,
            _ => filters::apply(plan, call, scope, key, raw)?,
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests;
