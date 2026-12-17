use super::{Database, Fault, Param, fixture, open};
const ID: &str = "dde5373e-c35e-42a2-b345-f13c64fbcfa4";
#[tokio::test]
async fn enforce_foreign_keys_in_the_same_unit_of_work() {
    let project = fixture();
    let db = open(&project);
    db.transaction(|tx| {
        Box::pin(async move {
            tx.execute("INSERT INTO srijika_data.orders DEFAULT VALUES", &[])
                .await?;
            let sql = "INSERT INTO srijika_data.items(parent) VALUES($1) RETURNING parent";
            let rows = tx.query(sql, &[Param::Uuid(ID.to_uppercase())]).await?;
            assert_eq!(rows[0]["parent"], ID);
            Ok(())
        })
    })
    .await
    .unwrap();
    let result = db
        .transaction(|tx| {
            Box::pin(async move { tx.execute("DELETE FROM srijika_data.orders", &[]).await })
        })
        .await;
    assert_eq!(result, Err(Fault::ForeignKey));
}
