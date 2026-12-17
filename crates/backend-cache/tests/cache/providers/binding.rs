use super::{Entry, Flaky, Provider, Unavailable};

impl Provider for Flaky {
    fn read(&self, key: &str, now: u64) -> Result<Option<Entry>, Unavailable> {
        let mut hit = self.0.read(key, now)?;
        match *self.1.lock().unwrap() {
            "read" => return Err(Unavailable),
            "wrong-key" => hit.as_mut().unwrap().key = "other".into(),
            "expired" => hit.as_mut().unwrap().expires_ms = now,
            "malformed" => hit.as_mut().unwrap().body.clear(),
            _ => {}
        }
        Ok(hit)
    }
    fn write(&self, entry: Entry) -> Result<(), Unavailable> {
        if *self.1.lock().unwrap() == "write" {
            return Err(Unavailable);
        }
        super::inspect::entry(&entry);
        self.0.write(entry)
    }
    fn invalidate(&self, tag: &str) -> Result<(), Unavailable> {
        if *self.1.lock().unwrap() == "invalidate" {
            return Err(Unavailable);
        }
        self.0.invalidate(tag)
    }
}
