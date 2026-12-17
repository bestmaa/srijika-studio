use super::{Database, Param, fixture, open};
#[tokio::test]
async fn parameter_order_types_and_quoted_names() {
    let project = fixture();
    let db = open(&project);
    db.transaction(|tx| Box::pin(async move{
        let insert=r#"INSERT INTO "srijika_data"."orders" (time,owner,flag) VALUES ($3,$2,$1) RETURNING *"#;
        let stamp=Param::Timestamp("2026-01-01T05:30:00.345678+05:30".into());
        let params=[Param::Boolean(false),Param::Integer(1),stamp];
        let rows=tx.query(insert,&params).await?;
        assert_eq!(rows[0]["flag"],false);
        assert_eq!(rows[0]["owner"],1);
        assert_eq!(rows[0]["time"],"2026-01-01T00:00:00.345Z");
        let read="SELECT flag, 'srijika_data.orders; ''$2''' AS sample FROM srijika_data.orders WHERE ($1::text IS NULL OR time=$1) FOR UPDATE";
        let rows=tx.query(read,&[Param::Null]).await?;
        assert_eq!(rows[0]["sample"],"srijika_data.orders; '$2'");
        Ok(())
    })).await.unwrap();
}

mod precision;
