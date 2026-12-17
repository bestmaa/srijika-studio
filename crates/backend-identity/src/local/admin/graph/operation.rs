use super::{Graph, Value};
impl Graph {
    pub(super) fn operation(&mut self, r: &str, op: &str, fields: &Value) {
        let operation = format!("{r}/operation/{op}");
        let client = format!("{r}/client/{op}");
        self.node(&operation, "operation", &format!("{r} · {op}"));
        self.node(&client, "client", &format!("{r}.{op}"));
        let grant = format!("{r}/grant/{op}");
        let contract = format!("{r}/contract/{op}");
        self.node(&grant, "grant", &format!("{r}.{op} access"));
        self.node(&contract, "contract", &format!("{r}.{op} contract"));
        self.link(&operation, &grant, "Checks route access");
        self.link(&contract, &operation, "Describes operation");
        self.link(&client, &contract, "Uses public contract");
        self.link(&client, &operation, "Calls operation");
        self.link(&operation, r, "Registered on resource");
        let Some(fields) = fields.as_object() else {
            return;
        };
        for (name, f) in fields {
            self.field(r, op, name, f, &operation);
        }
    }
}
mod field;
