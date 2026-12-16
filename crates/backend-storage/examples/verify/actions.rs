use srijika_storage::{Fault, Param, Result, Transaction};

pub async fn increment(tx: &mut dyn Transaction) -> Result<()> {
    let sql = "SELECT id,amount FROM srijika_data.orders FOR UPDATE";
    let rows = tx.query(sql, &[]).await?;
    let id = Param::Uuid(rows[0]["id"].as_str().unwrap().into());
    let amount = i32::try_from(rows[0]["amount"].as_i64().unwrap()).unwrap();
    let sql = "UPDATE srijika_data.orders SET amount=$1 WHERE id=$2";
    assert_eq!(tx.execute(sql, &[Param::Integer(amount + 1), id]).await?, 1);
    Ok(())
}

pub async fn failing(tx: &mut dyn Transaction, fault: Fault) -> Result<()> {
    tx.execute("UPDATE srijika_data.orders SET amount=999", &[])
        .await?;
    let add = "INSERT INTO srijika_data.orders(note) VALUES ($1)";
    let update = "UPDATE srijika_data.orders SET parent=$1";
    let absent = "00000000-0000-4000-8000-000000000000";
    let (sql, value) = match fault {
        Fault::Unique => (add, Param::Text(crate::create::NOTE.into())),
        Fault::ForeignKey => (update, Param::Uuid(absent.into())),
        Fault::Invalid => (update, Param::Uuid("invalid".into())),
        _ => return Err(Fault::Cancelled),
    };
    tx.execute(sql, &[value]).await?;
    Ok(())
}
