use crate::User;
use srijika_operations::{Error, Result};

pub(crate) fn signed(user: Option<&User>) -> Result<&User> {
    user.ok_or_else(|| Error::new(401, "Sign in first."))
}

pub(crate) fn owner(user: Option<&User>) -> Result<&User> {
    let actor = signed(user)?;
    if !actor.owner {
        return Err(Error::new(403, "Owner required."));
    }
    Ok(actor)
}

// Managed account creation and audit reads intentionally share a generic response.
pub(crate) fn strict(user: Option<&User>) -> Result<&User> {
    user.filter(|u| u.owner)
        .ok_or_else(|| Error::new(403, "Invalid request."))
}
