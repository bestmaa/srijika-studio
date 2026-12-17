use super::Worker;
use crate::{Error, Result, frame::MAX};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

impl Worker {
    pub(crate) async fn send(&mut self, mut body: Vec<u8>) -> Result<Vec<u8>> {
        let mut stdin = self.0.stdin.take().ok_or(Error::FAILED)?;
        body.push(b'\n');
        stdin.write_all(&body).await.map_err(|_| Error::FAILED)?;
        drop(stdin);
        let stdout = self.0.stdout.take().ok_or(Error::FAILED)?;
        let mut reader = BufReader::new(stdout.take((MAX + 2) as u64));
        let mut reply = Vec::new();
        reader
            .read_until(b'\n', &mut reply)
            .await
            .map_err(|_| Error::FAILED)?;
        if reply.pop() != Some(b'\n') || reply.len() > MAX {
            return Err(Error::FAILED);
        }
        let extra = reader.fill_buf().await.map_err(|_| Error::FAILED)?;
        if !extra.is_empty() || !self.0.wait().await.map_err(|_| Error::FAILED)?.success() {
            return Err(Error::FAILED);
        }
        Ok(reply)
    }
}
