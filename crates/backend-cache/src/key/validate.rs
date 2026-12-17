use crate::Scope;

fn valid(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= 1024 && !value.chars().any(char::is_control)
}
pub(super) fn eligible(scope: &Scope, fields: &[String]) -> bool {
    let record = &scope.record;
    let parts = [
        &record.tenant,
        &record.resource,
        &record.id,
        &scope.actor,
        &scope.route,
        &scope.policy,
    ];
    (1..=86_400_000).contains(&scope.ttl_ms)
        && (1..=256).contains(&fields.len())
        && parts.iter().all(|value| valid(value))
        && fields.iter().all(|value| valid(value))
}
