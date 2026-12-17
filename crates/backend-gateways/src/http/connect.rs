use super::Endpoint;
use crate::{Error, Result};
use tokio::net::TcpStream;
impl Endpoint {
    pub(crate) async fn send(&self, body: Vec<u8>) -> Result<Vec<u8>> {
        let host = self
            .uri
            .host()
            .ok_or(Error::CONFIG)?
            .trim_matches(['[', ']']);
        let port = self
            .uri
            .port_u16()
            .unwrap_or(if self.tls.is_some() { 443 } else { 80 });
        let socket = TcpStream::connect((host, port))
            .await
            .map_err(|_| Error::FAILED)?;
        if let Some(tls) = &self.tls {
            let stream = tls.connect(host, socket).await.map_err(|_| Error::FAILED)?;
            self.post(stream, body).await
        } else {
            self.post(socket, body).await
        }
    }
}
