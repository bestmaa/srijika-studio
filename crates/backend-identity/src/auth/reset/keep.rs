use crate::auth::account::Account;
use srijika_operations::{Error, Result};
use srijika_storage::{Param::Uuid, Transaction};

pub(super) async fn check(tx: &mut dyn Transaction, target: &Account, flag: bool) -> Result<()> {
    if target.user.owner && target.active && !flag {
        let sql = "SELECT id FROM srijika_data.accounts \
                   WHERE active=1 AND owner=1 AND id<>$1 LIMIT 1 FOR UPDATE";
        let others = tx.query(sql, &[Uuid(target.user.id.clone())]).await?;
        if others.is_empty() {
            return Err(Error::new(409, "Keep an active owner."));
        }
    }
    Ok(())
}
