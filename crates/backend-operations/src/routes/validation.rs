use crate::Resource;
mod columns;
use columns::{identifier, scalar};
pub(super) fn valid(r: &Resource) -> bool {
    identifier(&r.id)
        && columns::valid(r)
        && r.operations.iter().all(|(name, route)| {
            let (method, suffix, status) = match name.as_str() {
                "list" => ("GET", String::new(), 200),
                "read" => ("GET", "/:id".into(), 200),
                "create" => ("POST", String::new(), 201),
                "update" => ("PATCH", "/:id".into(), 200),
                "delete" => ("DELETE", "/:id".into(), 204),
                _ => ("POST", format!("/:id/{name}"), 200),
            };
            let input = route.input.as_ref().is_none_or(|fields| {
                suffix.starts_with("/:id/")
                    && fields.iter().all(|(k, f)| identifier(k) && scalar(f))
            });
            input
                && route.method == method
                && route.path == format!("/api/{}{suffix}", r.id)
                && route.success == status
        })
}
