use crate::Request;

#[test]
fn direct_credentials_match_http_spelling() {
    let frame = r#"{"method":"GET","path":"/api/orders","headers":{
        "Authorization":"Bearer invalid","Origin":"https://other.invalid","COOKIE":"theme=dark"
    }}"#;
    let request: Request = serde_json::from_str(frame).unwrap();
    assert_eq!(request.headers["authorization"], "Bearer invalid");
    assert_eq!(request.headers["origin"], "https://other.invalid");
    assert_eq!(request.headers["cookie"], "theme=dark");
}

#[test]
fn rejects_repeated_headers_before_selecting_a_credential() {
    for other in ["authorization", "Authorization"] {
        let frame = r#"{"method":"GET","path":"/api/orders","headers":{
            "authorization":"Bearer first","OTHER":"Bearer second"
        }}"#
        .replace("OTHER", other);
        assert!(serde_json::from_str::<Request>(&frame).is_err());
    }
}
