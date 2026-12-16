export const rustDispatch = String.raw`use crate::{Repository, Rows, models};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub method: String,
    pub path: String,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    #[serde(default)]
    pub body: Value,
}
#[derive(Serialize)]
pub struct Reply {
    pub status: u16,
    pub body: Value,
}
#[derive(Debug)]
pub struct Failure {
    status: u16,
    message: &'static str,
}
impl Failure {
    pub fn new(status: u16, message: &'static str) -> Self {
        if !(400..600).contains(&status) {
            return Self::internal();
        }
        Self { status, message }
    }
    pub fn invalid() -> Self {
        Self::new(400, "Invalid input.")
    }
    pub fn internal() -> Self {
        Self {
            status: 500,
            message: "Internal error.",
        }
    }
}
impl From<Failure> for Reply {
    fn from(error: Failure) -> Self {
        Self {
            status: error.status,
            body: json!({"error":error.message}),
        }
    }
}
pub struct Call {
    pub actor: Option<String>,
    pub resource: &'static str,
    pub operation: &'static str,
    pub id: Option<String>,
    pub input: Value,
}
pub(crate) struct Field {
    pub name: &'static str,
    pub kind: &'static str,
    pub private: bool,
    pub sort: bool,
    pub filter: bool,
}
pub struct Route {
    pub method: &'static str,
    pub path: &'static str,
    pub resource: &'static str,
    pub operation: &'static str,
    pub success: u16,
    pub policy: &'static str,
    pub(crate) fields: &'static [Field],
}
impl Route {
    fn matches(&self, method: &str, path: &str) -> Option<Option<String>> {
        if method != self.method {
            return None;
        }
        let mut parts = path.split('/');
        let mut id = None;
        for expected in self.path.split('/') {
            let value = parts.next()?;
            if expected == ":id" && !value.is_empty() {
                id = Some(value.to_owned());
            } else if expected != value {
                return None;
            }
        }
        if parts.next().is_none() {
            Some(id)
        } else {
            None
        }
    }

    pub(crate) fn project(&self, row: &Value) -> Result<Value, Failure> {
        let mut result = json!({});
        for field in self.fields.iter().filter(|f| !f.private) {
            result[field.name] = row.get(field.name).ok_or_else(Failure::internal)?.clone();
        }
        Ok(result)
    }

    fn execute(&self, call: &Call, query: &str, rows: &mut Rows) -> Result<Value, Failure> {
        if call.operation == "list" {
            return crate::query::list(self, query, rows);
        }
        let create = call.operation == "create";
        let key = if create {
            uuid::Uuid::new_v4().to_string()
        } else {
            call.id.clone().ok_or_else(Failure::invalid)?
        };
        let mut row = if create {
            let mut initial = json!({});
            for field in self.fields {
                initial[field.name] = Value::Null;
            }
            initial["id"] = json!(key);
            initial
        } else {
            rows.get(&key)
                .cloned()
                .ok_or_else(|| Failure::new(404, "Record not found."))?
        };
        match call.operation {
            "delete" => {
                rows.remove(&key);
                return Ok(Value::Null);
            }
            "read" => return Ok(json!({"data":self.project(&row)?})),
            "create" | "update" => {
                for (field, value) in call.input.as_object().ok_or_else(Failure::invalid)? {
                    row[field] = value.clone();
                }
            }
            _ => row = crate::action(call, row)?,
        }
        if row["id"].as_str() != Some(&key) {
            return Err(Failure::internal());
        }
        let next = models::row(self.resource, row)?;
        let result = self.project(&next)?;
        rows.insert(key, next);
        Ok(json!({"data":result}))
    }
}

pub struct Service<R> {
    repository: R,
}
impl<R: Repository> Service<R> {
    pub fn new(repository: R) -> Self {
        Self { repository }
    }
    pub fn dispatch(&mut self, request: Request) -> Reply {
        self.dispatch_while(request, || true)
    }
    pub fn dispatch_while(&mut self, request: Request, active: impl Fn() -> bool) -> Reply {
        self.invoke(request, active).unwrap_or_else(Reply::from)
    }
    fn invoke(&mut self, request: Request, active: impl Fn() -> bool) -> Result<Reply, Failure> {
        let check = || {
            if active() {
                Ok(())
            } else {
                Err(Failure::new(504, "Request cancelled."))
            }
        };
        check()?;
        let (path, query) = request.path.split_once('?').unwrap_or((&request.path, ""));
        let (route, id) = crate::ROUTES
            .iter()
            .find_map(|route| route.matches(&request.method, path).map(|id| (route, id)))
            .ok_or_else(|| Failure::new(404, "Unknown operation."))?;
        let mut call = Call {
            actor: crate::authenticate(&request),
            resource: route.resource,
            operation: route.operation,
            id,
            input: request.body,
        };
        if !crate::allowed(route.policy, &call) {
            return Err(Failure::new(403, "Operation forbidden."));
        }
        if let Some(value) = &call.id {
            call.id = Some(models::normalize_uuid(value).ok_or_else(Failure::invalid)?);
        }
        if !query.is_empty() && call.operation != "list" {
            return Err(Failure::new(400, "Invalid query parameters."));
        }
        if matches!(route.method, "POST" | "PATCH") {
            call.input = models::validate(route.resource, call.operation, call.input)?;
        } else if !call.input.is_null() {
            return Err(Failure::invalid());
        }
        let body = self.repository.transaction(route.resource, |rows| {
            check()?;
            let output = route.execute(&call, query, rows)?;
            check()?;
            Ok(output)
        })?;
        Ok(Reply {
            status: route.success,
            body,
        })
    }
}
`;
