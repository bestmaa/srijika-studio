use crate::{actions, create, guards, pending, pool};
use srijika_storage::{Database, Fault, Postgres, Result};

pub async fn run(db: &Postgres, command: &str) -> Result<()> {
    let (fault, swallow) = match command {
        "duplicate" => (Fault::Database, true),
        "commit" => (Fault::Invalid, true),
        "create" => return db.transaction(|tx| Box::pin(create::order(tx))).await,
        "lock" => return db.transaction(|tx| Box::pin(actions::increment(tx))).await,
        "pool" => return pool::reuse(db).await,
        "timeout" => return pending::expire(db).await,
        "unique" => (Fault::Unique, false),
        "foreign" => (Fault::ForeignKey, false),
        "rollback" => (Fault::Cancelled, false),
        "invalid" => (Fault::Invalid, false),
        _ => panic!("Unexpected test step"),
    };
    let outcome = db
        .transaction(|tx| {
            if swallow {
                Box::pin(guards::swallowed(tx, fault))
            } else {
                Box::pin(actions::failing(tx, fault))
            }
        })
        .await;
    assert_eq!(outcome, Err(fault));
    Ok(())
}
