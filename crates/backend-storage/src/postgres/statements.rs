use super::scope::Scope;
use crate::{Fault, Result};

impl Scope<'_, '_> {
    pub(super) fn start(&mut self, sql: &str) -> Result<()> {
        if let Some(error) = self.fault {
            return Err(error);
        }
        let verb = sql
            .split_ascii_whitespace()
            .next()
            .unwrap_or("")
            .to_ascii_uppercase();
        if !matches!(
            verb.as_str(),
            "SELECT" | "INSERT" | "UPDATE" | "DELETE" | "WITH"
        ) {
            self.fault = Some(Fault::Invalid);
            return Err(Fault::Invalid);
        }
        // Dropping a pending query must also invalidate the enclosing unit of work.
        self.fault = Some(Fault::Cancelled);
        Ok(())
    }
    pub(super) fn finish<T>(&mut self, result: Result<T>) -> Result<T> {
        self.fault = result.as_ref().err().copied();
        result
    }
}
