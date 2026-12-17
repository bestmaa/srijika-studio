use super::{Endpoint, HeaderMap, Uri, native_tls};
use crate::{Error, Result};
use std::collections::BTreeMap;
mod headers;

impl Endpoint {
    pub(crate) fn new(url: &str, configured: BTreeMap<String, String>) -> Result<Self> {
        let uri = url.parse::<Uri>().map_err(|_| Error::CONFIG)?;
        let host = uri.host().ok_or(Error::CONFIG)?;
        let address = uri.authority().ok_or(Error::CONFIG)?.as_str();
        if host.is_empty() || address.contains('@') || (address != host && uri.port_u16().is_none())
        {
            return Err(Error::CONFIG);
        }
        let tls = match uri.scheme_str() {
            Some("https") => Some(
                native_tls::TlsConnector::new()
                    .map_err(|_| Error::CONFIG)?
                    .into(),
            ),
            Some("http") => None,
            _ => return Err(Error::CONFIG),
        };
        let headers = headers::build(address, configured)?;
        Ok(Self { uri, headers, tls })
    }
}
