use super::{Call, Error, Field, Result, Row, Scope, Value};

fn allows(keys: &Option<Vec<String>>, name: &str) -> bool {
    keys.as_ref()
        .is_none_or(|keys| keys.iter().any(|key| key == name))
}

pub(super) fn readable(field: &Field, scope: &Scope, key: &str) -> bool {
    !field.private && allows(&scope.readable, key)
}

pub(super) fn writable(field: &Field, scope: &Scope, key: &str) -> bool {
    field.writable && !field.private && !field.primary && allows(&scope.writable, key)
}

pub(super) fn project(mut row: Row, call: &Call<'_>, scope: &Scope) -> Row {
    let fields = &call.resource.fields;
    row.retain(|key, _| {
        fields
            .get(key)
            .is_some_and(|field| readable(field, scope, key))
    });
    row
}

pub(super) fn object(input: &Value) -> Result<&Row> {
    input
        .as_object()
        .ok_or_else(|| Error::new(400, "Expected a JSON object."))
}

#[cfg(test)]
mod tests;
