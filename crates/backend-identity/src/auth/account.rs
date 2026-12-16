use crate::User;
use serde::Deserialize;
use serde_json::Value;
use srijika_operations::{Error, Result};
use srijika_storage::{Param::Text, Row, Transaction};
mod password;
mod username;
pub(super) use password::{change, revoke};
pub(super) use username::normalize;

#[derive(Deserialize)]
pub(super) struct Account {
    #[serde(flatten)]
    pub user: User,
    pub verifier: String,
    pub active: bool,
}

pub(super) fn decode(row: Row) -> Result<Account> {
    serde_json::from_value(Value::Object(row)).map_err(|_| Error::internal())
}

pub(super) async fn find(tx: &mut dyn Transaction, name: &str) -> Result<Option<Account>> {
    let sql = "SELECT id,username,owner=1 AS owner,active=1 AS active,verifier \
               FROM srijika_data.accounts WHERE username=$1 FOR UPDATE";
    tx.query(sql, &[Text(name.into())])
        .await?
        .pop()
        .map(decode)
        .transpose()
}
