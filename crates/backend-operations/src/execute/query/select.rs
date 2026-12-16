use crate::execute::{Param, Result, Value, fields};

#[derive(Default)]
pub(crate) struct Plan {
    pub table: String,
    pub condition: String,
    pub params: Vec<Param>,
    pub sort: String,
    pub limit: i64,
    pub offset: i64,
}

impl Plan {
    pub fn bind(&mut self, value: Param) -> String {
        self.params.push(value);
        format!("${}", self.params.len())
    }

    pub fn equal(&mut self, fields: &fields::Fields, key: &str, raw: &Value) -> Result<()> {
        let predicate = match fields::param(fields, key, raw)? {
            Param::Null => format!("\"{key}\" IS NULL"),
            value => format!("\"{key}\" = {}", self.bind(value)),
        };
        let first = self.condition.is_empty();
        let join = if first { " WHERE " } else { " AND " };
        self.condition.push_str(join);
        self.condition.push_str(&predicate);
        Ok(())
    }
}
