use http_body_util::{BodyExt, LengthLimitError, Limited};
use hyper::body::{Body, Bytes};
use srijika_service::Failure;
const LIMIT: usize = 1024 * 1024;

pub async fn read<B: Body<Data = Bytes>>(stream: B) -> Result<Bytes, Failure>
where
    B::Error: std::error::Error + Send + Sync + 'static,
{
    let large = || Failure::new(413, "Request too large.");
    // Read through the first oversized frame so a near-limit upload gets the 413
    // before the connection closes. Never collect an unbounded request.
    let bytes = Limited::new(stream, LIMIT)
        .collect()
        .await
        .map_err(|e| {
            if e.is::<LengthLimitError>() {
                large()
            } else {
                Failure::invalid()
            }
        })?
        .to_bytes();
    Ok(bytes)
}
