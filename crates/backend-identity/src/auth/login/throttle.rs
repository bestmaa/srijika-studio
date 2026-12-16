use chrono::{Duration, SecondsFormat, Utc};
use srijika_operations::{Error, Result};
use srijika_storage::{Param::Text, Transaction};

pub(super) async fn check(tx: &mut dyn Transaction, subject: &str) -> Result<()> {
    let since = (Utc::now() - Duration::minutes(5)).to_rfc3339_opts(SecondsFormat::Millis, true);
    let sql = "SELECT id FROM srijika_data.activity \
               WHERE event='auth.denied' AND subject=$1 AND created>$2 LIMIT 8";
    if tx
        .query(sql, &[Text(subject.into()), Text(since)])
        .await?
        .len()
        >= 8
    {
        return Err(Error::new(429, "Try again in five minutes."));
    }
    Ok(())
}
