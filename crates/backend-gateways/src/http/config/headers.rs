use super::{BTreeMap, Error, HeaderMap, Result};
use hyper::header::{HeaderName, HeaderValue};

pub(super) fn build(host: &str, configured: BTreeMap<String, String>) -> Result<HeaderMap> {
    let mut headers = HeaderMap::new();
    let authority = HeaderValue::from_str(host).map_err(|_| Error::CONFIG)?;
    headers.insert("host", authority);
    headers.insert("content-type", HeaderValue::from_static("application/json"));
    for (key, value) in configured {
        let key = HeaderName::from_bytes(key.as_bytes()).map_err(|_| Error::CONFIG)?;
        if reserved::transport(key.as_str()) {
            return Err(Error::CONFIG);
        }
        if key == "content-type" {
            continue;
        }
        let mut value = HeaderValue::from_str(&value).map_err(|_| Error::CONFIG)?;
        value.set_sensitive(true);
        if headers
            .try_insert(key, value)
            .map_err(|_| Error::CONFIG)?
            .is_some()
        {
            return Err(Error::CONFIG);
        }
    }
    Ok(headers)
}

mod reserved;
