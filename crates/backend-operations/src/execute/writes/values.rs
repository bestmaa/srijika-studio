use crate::execute::{BTreeMap, Call, Error, Param, Result, Scope, access, fields};

pub(super) fn checked(call: &Call<'_>, scope: &Scope) -> Result<BTreeMap<String, Param>> {
    let create = call.operation == "create";
    let input = access::object(call.input)?;
    let fields = &call.resource.fields;
    let mut values = BTreeMap::new();
    for (key, raw) in input {
        let field = fields.get(key);
        if !field.is_some_and(|f| access::writable(f, scope, key)) {
            return Err(Error::new(400, format!("Field cannot be written: {key}")));
        }
        values.insert(key.clone(), fields::param(fields, key, raw)?);
    }
    for (key, raw) in &scope.filter {
        if input.get(key).is_some_and(|v| !fields::same(v, raw)) {
            return Err(Error::new(403, "Record outside policy scope."));
        }
        if create {
            values.insert(key.clone(), fields::param(fields, key, raw)?);
        }
    }
    if create {
        fields::required(fields, |key| values.contains_key(key))?;
    } else if values.is_empty() {
        return Err(Error::new(400, "Provide at least one writable field."));
    }
    Ok(values)
}
