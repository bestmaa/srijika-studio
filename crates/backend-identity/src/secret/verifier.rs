use super::{random, same};
use srijika_operations::{Error, Result};
mod derive;
use derive::key;
pub(crate) async fn hash(password: &str) -> Result<String> {
    if !(12..=256).contains(&password.encode_utf16().count()) {
        return Err(Error::new(400, "Use 12 to 256 characters."));
    }
    let salt = random(24)?;
    let encoded = key(password, &salt).await?;
    Ok(format!("{salt}:{encoded}"))
}
pub(crate) async fn matches(password: &str, stored: &str) -> Result<bool> {
    let (salt, expected) = stored.split_once(':').unwrap_or_default();
    let valid =
        salt.len() == 48 && expected.len() == 128 && salt.bytes().all(|b| b.is_ascii_hexdigit());
    let salt = if valid { salt } else { &"0".repeat(48) };
    let actual = key(password, salt).await?;
    Ok(valid && same(&actual, expected))
}
#[cfg(test)]
mod tests;
