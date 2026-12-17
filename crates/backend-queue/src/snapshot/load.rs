use super::{Book, Error, File, Result, Snapshot, access};
use std::io::Read;

impl Snapshot {
    pub(crate) fn load(&self) -> Result<Option<Book>> {
        self.verify().map_err(|_| Error::Unavailable)?;
        let path = self.path();
        let Some(meta) = access::metadata(&path).map_err(|_| Error::Unavailable)? else {
            if self.lock.metadata().map_err(|_| Error::Unavailable)?.len() > 0 {
                return Err(Error::Unavailable);
            }
            return Ok(None);
        };
        access::verify(&meta).map_err(|_| Error::Unavailable)?;
        let file = File::open(path).map_err(|_| Error::Unavailable)?;
        let limit = 70 * 1024 * 1024;
        let mut bytes = Vec::new();
        file.take(limit + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| Error::Unavailable)?;
        if bytes.len() as u64 > limit {
            return Err(Error::Unavailable);
        }
        serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|_| Error::Unavailable)
    }
}
