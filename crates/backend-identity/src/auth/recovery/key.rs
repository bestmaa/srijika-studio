use crate::secret;
use srijika_operations::Result;
use srijika_storage::{
    Param::{Text, Uuid},
    Transaction,
};

fn digest(key: &str, verifier: &str) -> String {
    secret::digest(&format!("{key}:{verifier}"))
}

pub(super) async fn matches(
    tx: &mut dyn Transaction,
    id: &str,
    key: &str,
    verifier: &str,
) -> Result<bool> {
    let sql = "SELECT digest FROM srijika_data.recoverykeys WHERE account=$1 FOR UPDATE";
    let rows = tx.query(sql, &[Uuid(id.into())]).await?;
    let actual = rows.first().and_then(|row| row.get("digest")?.as_str());
    Ok(actual.is_some_and(|stored| secret::same(stored, &digest(key, verifier))))
}

pub(crate) async fn issue(tx: &mut dyn Transaction, id: &str, verifier: &str) -> Result<String> {
    let key = secret::random(32)?;
    let sql = "INSERT INTO srijika_data.recoverykeys(account,digest) VALUES($1,$2) \
               ON CONFLICT(account) DO UPDATE SET digest=EXCLUDED.digest";
    tx.execute(sql, &[Uuid(id.into()), Text(digest(&key, verifier))])
        .await?;
    Ok(key)
}
