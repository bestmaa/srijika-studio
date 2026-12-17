use super::contract;
use serde_json::json;
use srijika_gateways::{Binding, Client};
use std::path::Path;
mod invalid;
mod scalar;

#[test]
fn refuses_unmatched_and_untrusted_bindings() {
    let spec = contract("http", 500);
    let bind = |url: &str, manifest: &str| {
        let target = Binding::Http {
            url: url.into(),
            headers: Default::default(),
        };
        let bindings = [("shipping".into(), target)].into();
        Client::new(Path::new("."), manifest, bindings)
    };
    for bad in [
        "file:///local",
        "http://u:p@localhost",
        "http://localhost:99999",
        "//host",
    ] {
        assert!(bind(bad, &spec.to_string()).is_err());
    }
    assert!(Client::new(Path::new("."), &spec.to_string(), Default::default()).is_err());
}
