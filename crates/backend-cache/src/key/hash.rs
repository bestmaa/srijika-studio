use super::{Record, Uuid};
use crate::Scope;
use sha2::{Digest, Sha256};

fn update(hash: &mut Sha256, value: &str) {
    hash.update((value.len() as u64).to_be_bytes());
    hash.update(value.as_bytes());
}

pub(super) fn record(space: Uuid, item: &Record) -> String {
    let mut hash = Sha256::new();
    hash.update(space.as_bytes());
    for part in [&item.tenant, &item.resource, &item.id] {
        update(&mut hash, part);
    }
    super::digest::hex(hash)
}
pub(super) fn projection(space: Uuid, tag: &str, scope: &Scope, fields: &[String]) -> String {
    let mut hash = Sha256::new();
    hash.update(space.as_bytes());
    for part in [tag, &scope.actor, &scope.route, &scope.policy] {
        update(&mut hash, part);
    }
    hash.update(scope.ttl_ms.to_be_bytes());
    for field in fields {
        update(&mut hash, field);
    }
    super::digest::hex(hash)
}
