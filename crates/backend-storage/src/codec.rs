use crate::{Fault, Result, Row};
mod cell;
mod null;
mod params;
mod scalars;
mod value;
pub(crate) use params::{binds, encode};

fn insert(row: &mut Row, name: &str, value: serde_json::Value) -> Result<()> {
    if row.contains_key(name) {
        return Err(Fault::Database);
    }
    row.insert(name.into(), value);
    Ok(())
}

pub(crate) fn decode(row: tokio_postgres::Row) -> Result<Row> {
    let mut result = Row::new();
    for (index, column) in row.columns().iter().enumerate() {
        let value: cell::Cell = row.try_get(index).map_err(|_| Fault::Database)?;
        insert(&mut result, column.name(), value.0)?;
    }
    Ok(result)
}

#[cfg(test)]
mod roundtrip;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod validation;
