use super::{null::Null, scalars};
use crate::{Fault, Param, Result};
use tokio_postgres::types::ToSql;

type Encoded = Box<dyn ToSql + Sync + Send>;

fn bind(param: &Param) -> Result<Encoded> {
    Ok(match param {
        Param::Null => Box::new(Null),
        Param::Text(text) if text.contains('\0') => return Err(Fault::Invalid),
        Param::Text(text) => Box::new(text.clone()),
        Param::Integer(n) => Box::new(*n),
        Param::BigInt(n) => Box::new(*n),
        Param::Boolean(flag) => Box::new(*flag),
        Param::Uuid(id) => Box::new(scalars::uuid(id)?),
        Param::Timestamp(time) => Box::new(scalars::timestamp(time)?),
        Param::Json(value) => Box::new(value.clone()),
        Param::Bytes(bytes) => Box::new(bytes.clone()),
    })
}

pub(crate) fn encode(params: &[Param]) -> Result<Vec<Encoded>> {
    params.iter().map(bind).collect()
}

pub(crate) fn binds(values: &[Encoded]) -> Vec<&(dyn ToSql + Sync)> {
    values.iter().map(|value| value.as_ref() as _).collect()
}
