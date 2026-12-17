use super::Request;
impl Request {
    pub fn params(&self) -> impl Iterator<Item = (String, String)> + '_ {
        let query = self.path.split_once('?').map_or("", |(_, query)| query);
        form_urlencoded::parse(query.as_bytes()).into_owned()
    }
}
