use super::{Call, Plan, Result, Scope, sort};
use crate::execute::{Error, access, fields};

pub(super) fn apply(
    plan: &mut Plan,
    call: &Call<'_>,
    scope: &Scope,
    key: &str,
    raw: &str,
) -> Result<()> {
    let name = if key == "sort" {
        raw.strip_prefix('-').unwrap_or(raw)
    } else {
        key.strip_prefix("filter.").unwrap_or("")
    };
    let fields = &call.resource.fields;
    let field = fields
        .get(name)
        .filter(|f| access::readable(f, scope, name))
        .ok_or_else(|| Error::new(400, "Unknown query field."))?;
    if key == "sort" && field.sort {
        plan.sort = sort(name, raw.starts_with('-'));
    } else if key.starts_with("filter.") && field.filter {
        plan.equal(fields, name, &fields::filter(field, raw))?;
    } else {
        return Err(Error::new(400, "Unsupported query field."));
    }
    Ok(())
}
