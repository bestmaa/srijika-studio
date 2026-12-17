use super::{Database, Param, fixture, open};
#[tokio::test]
async fn module_lock_boolean_projection_and_json_roles() {
    let project = fixture();
    let db = open(&project);
    db.transaction(|tx| {
        Box::pin(async move {
            let lock = "SELECT pg_advisory_xact_lock(hashtext('srijika.backend.modules'))";
            tx.execute(lock, &[]).await?;
            let insert =
                "INSERT INTO srijika_data.orders(owner) VALUES(1) RETURNING owner=1 AS owner";
            let result = tx.query(insert, &[]).await?;
            assert_eq!(result[0]["owner"], true);
            let roles = Param::Text(r#"["reader","admin"]"#.into());
            let sql = "SELECT value FROM jsonb_array_elements_text($1::jsonb)";
            let rows = tx.query(sql, &[roles]).await?;
            assert_eq!(rows.len(), 2);
            assert_eq!(rows[0]["value"], "reader");
            Ok(())
        })
    })
    .await
    .unwrap();
}
