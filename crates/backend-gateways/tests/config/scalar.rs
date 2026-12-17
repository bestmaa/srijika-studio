use super::{Binding, Client, Path, contract, json};
#[tokio::test]
async fn rejects_invalid_values_and_oversize_frames_before_transport() {
    let mut spec = contract("http", 500);
    spec["gateways"]["shipping"]["input"] = json!({"text":"text","n":"integer","yes":"boolean"});
    let bind = Binding::Http {
        url: "http://127.0.0.1:1".into(),
        headers: Default::default(),
    };
    let bindings = [("shipping".into(), bind)].into();
    let c = Client::new(Path::new("."), &spec.to_string(), bindings).unwrap();
    for v in [
        json!({"n":0,"text":"é".repeat(8193),"yes":true}),
        json!({"n":0,"text":"\n".repeat(16000),"yes":"yes"}),
        json!({"n":0,"text":"\u{0}".repeat(16000),"yes":false}),
        json!({"n":9_007_199_254_740_992_u64,"text":"ok","yes":false}),
        json!({"n":0.1,"text":"ok","yes":false}),
        json!({"n":1,"text":"ok","yes":true,"other":false}),
        json!({"n":1,"yes":true}),
    ] {
        let err = c
            .for_operation("orders.quote")
            .call("shipping", v)
            .await
            .unwrap_err();
        assert_eq!(err.status, 400);
    }
}
