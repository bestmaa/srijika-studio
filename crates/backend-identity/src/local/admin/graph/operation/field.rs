use super::{Graph, Value};
impl Graph {
    pub(super) fn field(&mut self, r: &str, op: &str, name: &str, f: &Value, operation: &str) {
        let id = format!("{r}/field/{name}");
        self.node(&id, "field", &format!("{r}.{name}"));
        if op != "delete" && f["read"] == true {
            self.link(operation, &id, "May return field");
        }
        if f["write"] == true {
            self.link(operation, &id, "Validates writable input");
        }
        if op == "list" && f["filter"] == true {
            let filter = format!("{r}/filter/{name}");
            self.node(&filter, "filter", &format!("{r}.{name} filter"));
            self.link(&filter, &id, "Filters field");
            self.link(operation, &filter, "Accepts filter");
        }
    }
}
