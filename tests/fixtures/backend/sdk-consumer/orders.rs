use srijika_client::*;
const ID: &str = "11111111-2222-3333-4444-555555555555";
fn reply(request: Request) -> Result<Response, String> {
    let row = format!("/api/orders/{ID}");
    let body = request.body.as_deref().unwrap_or_default();
    let (status, data) = match (request.method, request.path.as_str()) {
        ("GET", path) if path == row => (403, r#"{"error":"denied"}"#),
        ("GET", path) if path.starts_with("/api/orders?") => {
            assert!(path.contains("filter.note=A%26B%20%2B%20%C3%85"));
            assert!(path.contains("sort=-note"));
            assert!(path.contains("limit=2"));
            (
                200,
                r#"{"data":[{"note":"ok","type":false}],"page":{"limit":2,"offset":0,"hasMore":false}}"#,
            )
        }
        ("POST", "/api/orders") => {
            assert_eq!(body, br#"{"note":"rust","count":0}"#);
            (201, r#"{"data":{"count":0}}"#)
        }
        ("PATCH", path) if path == row => {
            assert_eq!(body, br#"{"count":null}"#);
            (200, r#"{"data":{"count":null}}"#)
        }
        ("POST", path) if path == format!("{row}/mark-ready") => {
            assert_eq!(body, br#"{"sent":true}"#);
            (200, r#"{"data":{"type":true}}"#)
        }
        ("DELETE", path) if path == row => (204, ""),
        (other, path) => panic!("unexpected request {other} {path}"),
    };
    Ok(Response {
        status,
        body: data.as_bytes().to_vec(),
    })
}
#[test]
fn orders() -> Result<(), Error> {
    let client = Client::new(reply);
    let page = client.orders_list(&OrdersListQuery {
        limit: Some(2),
        filter_note: Some("A&B + Å".into()),
        sort: Some("-note".into()),
        ..Default::default()
    })?;
    assert_eq!(page.page.limit, 2);
    assert_eq!(page.data[0].note.as_deref(), Some("ok"));
    assert_eq!(page.data[0].type_, Some(false));
    assert!(
        matches!(client.orders_read(ID), Err(Error::Api{status:403,message}) if message=="denied")
    );
    let row = client.orders_create(&OrdersCreateInput {
        note: "rust".into(),
        count: Some(Some(0)),
    })?;
    assert_eq!(row.count, Some(0));
    let row = client.orders_update(
        ID,
        &OrdersUpdateInput {
            count: Some(None),
            ..Default::default()
        },
    )?;
    assert_eq!(row.count, None);
    let row = client.orders_mark_ready(ID, &OrdersMarkReadyInput { sent: true })?;
    assert_eq!(row.type_, Some(true));
    client.orders_delete(ID)?;
    assert!(client
        .orders_update(ID, &OrdersUpdateInput::default())
        .is_err());
    assert!(client
        .orders_list(&OrdersListQuery {
            sort: Some("hidden".into()),
            ..Default::default()
        })
        .is_err());
    assert!(client.orders_read("..").is_err());
    Ok(())
}

#[test]
fn successful_response_validation() {
    #[derive(serde::Deserialize)]
    struct Case {
        name: String,
        operation: String,
        body: String,
        #[serde(default)]
        valid: bool,
    }

    let cases: Vec<Case> = serde_json::from_str(include_str!("../responses.json")).unwrap();
    for test in cases {
        let client = Client::new(|_: Request| {
            Ok(Response {
                status: 200,
                body: test.body.as_bytes().to_vec(),
            })
        });
        let result = if test.operation == "list" {
            client.orders_list(&OrdersListQuery::default()).map(|_| ())
        } else {
            client.orders_read(ID).map(|_| ())
        };
        assert_eq!(result.is_ok(), test.valid, "{}: {result:?}", test.name);
    }
}
