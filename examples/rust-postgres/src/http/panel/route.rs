use super::{Bytes, Panel, Request, Response, response};
impl Panel {
    pub(crate) fn serve(&self, request: &Request) -> Option<Response> {
        let path = request.uri().path().strip_prefix(&self.mount)?;
        if !path.is_empty() && !path.starts_with('/') {
            return None;
        }
        let method = request.method().as_str();
        let file = matches!(method, "GET" | "HEAD")
            .then(|| self.asset(path))
            .flatten();
        Some(response::encode(method == "HEAD", file))
    }
    fn asset(&self, path: &str) -> Option<(&str, &Bytes)> {
        let valid = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_');
        let page = |s: &str| !s.is_empty() && s.bytes().all(valid);
        match path {
            "/admin.js" => Some(("text/javascript; charset=utf-8", &self.script)),
            "/graph.js" => Some(("text/javascript; charset=utf-8", &self.panels.as_ref()?.0)),
            "/team.js" => Some(("text/javascript; charset=utf-8", &self.panels.as_ref()?.1)),
            "/admin.css" => Some(("text/css; charset=utf-8", &self.style)),
            "/admin.json" => Some(("application/json", &self.config)),
            "" | "/" => Some(("text/html; charset=utf-8", &self.html)),
            _ if path[1..].split('/').all(page) => Some(("text/html; charset=utf-8", &self.html)),
            _ => None,
        }
    }
}
