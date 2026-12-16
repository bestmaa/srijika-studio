use crate::execute::{Scope, Value, fixture, query};

#[test]
fn pagination_and_query_parameters_are_bounded() {
    let orders = fixture::orders();
    let check = |query: &[(String, String)]| {
        let mut call = fixture::call(&orders, "list", &Value::Null);
        call.query = query;
        query::build(&call, &Scope::default())
    };
    for raw in ["", "-1", "+4", "1.5", "0", "101"] {
        let err = check(&[("limit".into(), raw.into())]).err().unwrap();
        assert_eq!(err.message, "Invalid pagination.");
    }
    let max = 9_007_199_254_740_991_i64;
    let page = check(&[("offset".into(), max.to_string())]).unwrap();
    assert_eq!(page.offset, max);
    let bad = ("offset".into(), (max + 1).to_string());
    assert!(check(std::slice::from_ref(&bad)).is_err());
    let err = check(&[bad.clone(), bad]).err().unwrap();
    assert_eq!(err.message, "Invalid query parameters.");
}
