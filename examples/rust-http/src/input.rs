use crate::{body, headers, payload};
use hyper::Request;
use hyper::body::{Body, Bytes};
use srijika_service::{Failure, Request as Message};
pub async fn convert<B>(request: Request<B>) -> Result<Message, Failure>
where
    B: Body<Data = Bytes>,
    B::Error: std::error::Error + Send + Sync + 'static,
{
    let (parts, stream) = request.into_parts();
    let method = parts.method.to_string();
    let path = parts
        .uri
        .path_and_query()
        .ok_or_else(Failure::invalid)?
        .as_str()
        .to_owned();
    let headers = headers::collect(&parts.headers)?;
    let bytes = body::read(stream).await?;
    let body = payload::parse(&method, &headers, &bytes)?;
    Ok(Message {
        method,
        path,
        headers,
        body,
    })
}
