use crate::{Error, Result, frame::MAX};
use http_body_util::{BodyExt, Full, Limited};
use hyper::{Request, body::Bytes, client::conn::http1::SendRequest};

pub(super) async fn read(
    sender: &mut SendRequest<Full<Bytes>>,
    request: Request<Full<Bytes>>,
) -> Result<Vec<u8>> {
    let reply = sender
        .send_request(request)
        .await
        .map_err(|_| Error::FAILED)?;
    if !reply.status().is_success() {
        return Err(Error::FAILED);
    }
    let body = Limited::new(reply.into_body(), MAX)
        .collect()
        .await
        .map_err(|_| Error::FAILED)?;
    Ok(body.to_bytes().to_vec())
}
