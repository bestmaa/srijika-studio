use super::Endpoint;
use crate::{Error, Result};
use http_body_util::Full;
use hyper::{Request, body::Bytes, client::conn::http1};
use hyper_util::rt::TokioIo;
use tokio::io::{AsyncRead, AsyncWrite};
mod response;
impl Endpoint {
    pub(super) async fn post<T>(&self, io: T, body: Vec<u8>) -> Result<Vec<u8>>
    where
        T: AsyncRead + AsyncWrite + Unpin,
    {
        let path = self.uri.path_and_query().ok_or(Error::CONFIG)?;
        let mut req = Request::post(path.as_str())
            .body(Full::new(Bytes::from(body)))
            .map_err(|_| Error::CONFIG)?;
        *req.headers_mut() = self.headers.clone();
        let (mut sender, conn) = http1::handshake(TokioIo::new(io))
            .await
            .map_err(|_| Error::FAILED)?;
        let result = response::read(&mut sender, req);
        tokio::pin!(result);
        tokio::select! {
            response = &mut result => response,
            _ = conn => result.await,
        }
    }
}
