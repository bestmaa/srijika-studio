use hyper::{HeaderMap, Uri};
mod connect;
use tokio_native_tls::{TlsConnector, native_tls};
mod config;
mod post;
pub(crate) struct Endpoint {
    uri: Uri,
    headers: HeaderMap,
    tls: Option<TlsConnector>,
}
