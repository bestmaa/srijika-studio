use srijika_operations::{Error, Result};
mod verifier;
pub(crate) use verifier::{hash, matches};
pub(crate) fn random(bytes: usize) -> Result<String> {
    let mut output = vec![0; bytes];
    openssl::rand::rand_bytes(&mut output).map_err(|_| Error::internal())?;
    Ok(hex::encode(output))
}
pub(crate) fn same(left: &str, right: &str) -> bool {
    left.len() == right.len() && openssl::memcmp::eq(left.as_bytes(), right.as_bytes())
}
pub(crate) fn digest(raw: &str) -> String {
    hex::encode(openssl::sha::sha256(raw.as_bytes()))
}
