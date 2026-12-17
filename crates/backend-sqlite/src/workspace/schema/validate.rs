use super::{Connection, Fields};
pub(super) fn columns(db: &Connection, name: &str, fields: &Fields) -> rusqlite::Result<()> {
    let sql = r#"SELECT name,type,"notnull",pk FROM pragma_table_xinfo(?1)"#;
    let mut stmt = db.prepare(sql)?;
    let mut rows = stmt.query([format!("srijika_data_{name}")])?;
    let mut count = 0;
    let invalid = rusqlite::Error::InvalidQuery;
    while let Some(row) = rows.next()? {
        let column = row.get::<_, String>(0)?;
        let field = fields.get(&column).ok_or(rusqlite::Error::InvalidQuery)?;
        let kind = match field.kind.as_str() {
            "integer" | "boolean" => "INTEGER",
            "uuid" | "timestamp" | "text" => "TEXT",
            _ => return Err(invalid),
        };
        if row.get::<_, String>(1)? != kind
            || row.get::<_, bool>(2)? != (field.primary || field.required)
            || row.get::<_, bool>(3)? != field.primary
        {
            return Err(invalid);
        }
        count += 1;
    }
    if count == 0 || count != fields.len() {
        return Err(invalid);
    }
    Ok(())
}
