use super::super::config::mount;
use serde_json::json;
fn valid(path: &str, label: &str) -> bool {
    let config = json!({"version":1,"mount":path,"brand":label});
    mount(config.to_string().as_bytes()).is_some()
}
#[test]
fn require_canonical_non_reserved_prefix() {
    let invalid = " / admin /Admin /one//two /d%65sk /desk/ /.. /api /api/orders /readyz/live /a.b";
    for path in invalid.split(' ') {
        assert!(!valid(path, "Srijika Studio"), "{path}");
    }
    assert!(valid("/north/shop-2", "सृजिका"));
    assert!(!valid(&format!("/{}", "x".repeat(160)), "Shop"));
    assert!(!valid("/desk", ""));
    assert!(!valid("/desk", " "));
    assert!(!valid("/desk", " \u{feff}\u{3000}"));
    assert!(!valid("/desk", "a\nb"));
    assert!(!valid("/desk", &"é".repeat(121)));
    assert!(valid("/desk", &"é".repeat(120)));
    assert!(mount(br#"[1,"/desk","Shop"]"#).is_none());
    assert!(mount(br#"{"version":1,"mount":"/desk","brand":"Shop","extra":0}"#).is_none());
}
#[test]
fn no_panel_without_managed_accounts() {
    assert!(super::Panel::configured(false).unwrap().is_none());
}
