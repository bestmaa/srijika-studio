use serde_json::Value;
pub(super) fn validate(body: &[u8]) -> String {
    let value: Value = serde_json::from_slice(body).unwrap();
    assert_eq!(value["gateway"], "shipping");
    assert_eq!(value["version"], 1);
    let id = value["id"].as_str().unwrap();
    assert_eq!(uuid::Uuid::parse_str(id).unwrap().get_version_num(), 4);
    id.to_owned()
}
