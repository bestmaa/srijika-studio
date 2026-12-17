use super::{Fault, fixture, open};
use crate::workspace::HASH;
use srijika_storage::verify_history;
#[tokio::test]
async fn readiness_uses_the_local_checksum() {
    let project = fixture();
    let db = open(&project);
    let reviewed = [("000001".into(), HASH.into())];
    verify_history(&db, &reviewed).await.unwrap();
    assert_eq!(verify_history(&db, &[]).await, Err(Fault::Drift));
}
