use crate::User;
use crate::auth::{owner, signed, strict};

#[test]
fn account_creation_and_audit_do_not_disclose_session_state() {
    let mut member = User {
        id: "one".into(),
        username: "staff".into(),
        owner: false,
    };
    assert_eq!(signed(None).err().unwrap().status, 401);
    assert_eq!(owner(None).err().unwrap().status, 401);
    assert!(signed(Some(&member)).is_ok());
    let blocked = owner(Some(&member)).err().unwrap();
    assert_eq!(blocked.status, 403);
    assert_eq!(blocked.message, "Owner required.");
    for actor in [None, Some(&member)] {
        let denied = strict(actor).err().unwrap();
        assert_eq!(denied.status, 403);
        assert_eq!(denied.message, "Invalid request.");
    }
    member.owner = true;
    assert!(owner(Some(&member)).is_ok());
    assert!(strict(Some(&member)).is_ok());
}
