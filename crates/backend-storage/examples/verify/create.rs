use serde_json::json;
use srijika_storage::{Param, Result, Transaction};

pub const NOTE: &str = "Café 'नमस्ते' $1";
pub async fn order(tx: &mut dyn Transaction) -> Result<()> {
    let values = [
        Param::Uuid("AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA".into()),
        Param::Text(NOTE.into()),
        Param::Integer(i32::MIN),
        Param::Boolean(false),
        Param::Timestamp("2026-01-02T00:15:30.456+05:30".into()),
        Param::Null,
    ];
    let sql = "INSERT INTO srijika_data.orders(id,note,amount,paid,placed,parent)
               VALUES ($1,$2,$3,$4,$5,$6)";
    assert_eq!(tx.execute(sql, &values).await?, 1);
    let doc = json!({"paid":false,"lines":[1,null]});
    let params = [
        Param::BigInt(i64::MAX),
        Param::Json(doc.clone()),
        Param::Bytes(vec![0, 255]),
    ];
    let sql = "SELECT $1::bigint AS n,$2::jsonb AS doc,$3::bytea AS bytes";
    let rows = tx.query(sql, &params).await?;
    assert_eq!(rows[0]["n"], i64::MAX.to_string());
    assert_eq!(rows[0]["doc"], doc);
    assert_eq!(rows[0]["bytes"], json!([0, 255]));
    Ok(())
}
