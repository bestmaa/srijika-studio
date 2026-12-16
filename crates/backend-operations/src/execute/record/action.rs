use super::{Bindings, Call, Result, Row, Transaction};
use crate::execute::{Error, Param, Value, fields, json};

pub(super) fn checked(call: &Call<'_>) -> Result<Value> {
    let mut input = call.input.clone();
    if input.is_null() {
        input = json!({});
    }
    let object = input.as_object_mut().ok_or_else(Error::invalid)?;
    if let Some(fields) = &call.route.input {
        for (name, value) in object.iter_mut() {
            if let Param::Integer(n) = fields::param(fields, name, value)? {
                *value = n.into();
            }
        }
        fields::required(fields, |name| object.contains_key(name))?;
    }
    Ok(input)
}

pub(super) async fn run(
    db: &mut dyn Transaction,
    call: &Call<'_>,
    row: Row,
    bindings: &impl Bindings,
) -> Result<Row> {
    let input = &checked(call)?;
    let action = Call { input, ..*call };
    bindings.action(db, &action, row).await
}
