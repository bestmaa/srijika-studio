pub struct Session<'a> {
    pub id: &'a str,
    pub tenant: &'a str,
    pub read: bool,
    pub finance: bool,
}
impl Session<'_> {
    pub fn staff(id: &str, finance: bool) -> Session<'_> {
        Session {
            id,
            tenant: "north",
            read: true,
            finance,
        }
    }
}
