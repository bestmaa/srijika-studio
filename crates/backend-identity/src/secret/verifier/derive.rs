use srijika_operations::{Error, Result};
use tokio::sync::Semaphore;
static SLOTS: Semaphore = Semaphore::const_new(4);
pub(super) async fn key(password: &str, salt: &str) -> Result<String> {
    let permit = SLOTS.acquire().await.map_err(|_| Error::internal())?;
    let pass = password.to_owned();
    let salt = salt.to_owned();
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let mut key = [0; 64];
        // Match the existing verifier, including the hexadecimal salt as UTF-8.
        openssl::pkcs5::scrypt(
            pass.as_bytes(),
            salt.as_bytes(),
            16384,
            8,
            1,
            32 * 1024 * 1024,
            &mut key,
        )
        .map_err(|_| Error::internal())?;
        Ok(hex::encode(key))
    })
    .await
    .map_err(|_| Error::internal())?
}
