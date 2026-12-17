use rusqlite::{
    Connection,
    hooks::{AuthAction, AuthContext, Authorization},
};
pub(crate) fn restrict(db: &mut Connection) -> rusqlite::Result<()> {
    db.authorizer(Some(check))
}
fn check(context: AuthContext<'_>) -> Authorization {
    let allowed = match context.action {
        AuthAction::Read { table_name, .. } => {
            table_name.starts_with("srijika_data_")
                || matches!(table_name, "srijika_migrations" | "json_each")
        }
        AuthAction::Insert { table_name }
        | AuthAction::Update { table_name, .. }
        | AuthAction::Delete { table_name } => table_name.starts_with("srijika_data_"),
        AuthAction::Transaction { .. } | AuthAction::Select | AuthAction::Function { .. } => true,
        _ => false,
    };
    if allowed && context.accessor.is_none() {
        Authorization::Allow
    } else {
        Authorization::Deny
    }
}
