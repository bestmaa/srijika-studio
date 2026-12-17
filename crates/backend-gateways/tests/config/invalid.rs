use super::{Binding, Client, Path, contract, json};
#[test]
fn rejects_invalid_contracts() {
    let spec = contract("http", 300);
    for (field, value) in [
        ("operations", json!(["orders.delete"])),
        ("mode", json!("native")),
        ("input", json!({"bad":"float"})),
        ("timeoutMs", json!(30_001)),
        ("concurrency", json!(0)),
    ] {
        let mut variant = spec.clone();
        variant["gateways"]["shipping"][field] = value;
        let target = Binding::Http {
            url: "http://localhost".into(),
            headers: Default::default(),
        };
        let bindings = [("shipping".into(), target)].into();
        assert!(Client::new(Path::new("."), &variant.to_string(), bindings).is_err());
    }
}
