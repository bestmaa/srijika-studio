use crate::{
    execute::{Call, Scope, Value, access, json},
    routes::Endpoint,
};
mod reference;
pub(super) fn project(routes: &[Endpoint], call: &Call<'_>, scope: &Scope) -> Value {
    let mut fields = json!({});
    for (name, f) in &call.resource.fields {
        let read = access::readable(f, scope, name);
        let write = matches!(call.operation, "create" | "update")
            && access::writable(f, scope, name)
            && !scope.filter.contains_key(name);
        if !read && !write {
            continue;
        }
        fields[name] = json!({"type":f.kind,"nullable":!(f.primary||f.required),"writable":f.writable,
            "filter":read&&f.filter,"sort":read&&f.sort,"read":read,"write":write});
        if let Some(target) = &f.references
            && reference::public(routes, target)
        {
            fields[name]["references"] = Value::from(target.as_str());
        }
    }
    fields
}
