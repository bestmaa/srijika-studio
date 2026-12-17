use srijika_operations::Result;
use srijika_storage::{Param::Text, Transaction};
pub(crate) async fn record(
    tx: &mut dyn Transaction,
    actor: &str,
    event: &str,
    subject: &str,
) -> Result<()> {
    let sql = "INSERT INTO srijika_data.activity(actor,event,subject,created,correlation) VALUES($1,$2,$3,$4,$5)";
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let correlation = uuid::Uuid::new_v4().to_string();
    tx.execute(
        sql,
        &[
            Text(actor.into()),
            Text(event.into()),
            Text(subject.into()),
            Text(now),
            Text(correlation),
        ],
    )
    .await?;
    Ok(())
}
