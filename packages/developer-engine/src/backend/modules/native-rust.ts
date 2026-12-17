import { settings } from './native-rust/settings.js';
import { inventory } from './native-rust/inventory.js';
import { reporting } from './native-rust/reporting.js';
import { notifications } from './native-rust/notifications.js';
import { files } from './native-rust/file-upload.js';

const guard = String.raw`use srijika_identity::User;
use srijika_storage::{Fault, Param, Result, Transaction};

// Supply the authenticated principal from the host, never from request JSON.
pub(super) async fn owner(tx: &mut dyn Transaction, user: &User) -> Result<()> {
    if !user.owner {
        return Err(Fault::Denied);
    }
    let lock = "SELECT pg_advisory_xact_lock(hashtext('srijika.backend.modules'))";
    tx.execute(lock, &[]).await?;
    let sql = "SELECT id FROM srijika_data.accounts WHERE id=$1 AND owner=1 AND active=1";
    if tx
        .query(sql, &[Param::Uuid(user.id.clone())])
        .await?
        .is_empty()
    {
        return Err(Fault::Denied);
    }
    Ok(())
}

pub(super) fn text(value: &str, limit: usize) -> Result<Param> {
    if value.trim().is_empty()
        || value.chars().count() > limit
        || value.chars().any(char::is_control)
    {
        return Err(Fault::Invalid);
    }
    Ok(Param::Text(value.into()))
}
`;

function guarded(sources: Record<string, string>) {
  return { 'guard.rs': guard, ...sources };
}

export const rustModules: Record<string, Record<string, string>> = {
  settings: guarded(settings),
  inventory: guarded(inventory),
  reporting: guarded(reporting),
  notifications: guarded(notifications),
  'file-upload': guarded(files),
};
