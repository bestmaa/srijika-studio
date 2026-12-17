use super::{Book, Snapshot, access, fs};
use std::io::{self, Write};
use uuid::Uuid;

impl Snapshot {
    pub(crate) fn save(&self, book: &Book) -> io::Result<()> {
        self.verify()?;
        let target = self.path();
        if let Some(meta) = access::metadata(&target)? {
            access::verify(&meta)?;
        }
        let path = self.root.join(format!(".{}.pending", Uuid::new_v4()));
        let mut tmp = access::private().create_new(true).open(&path)?;
        let stored = (|| {
            let data = serde_json::to_vec(book)?;
            tmp.write_all(&data)?;
            tmp.sync_all()?;
            drop(tmp);
            fs::rename(&path, target)?;
            #[cfg(unix)]
            fs::File::open(&self.root)?.sync_all()?;
            self.mark()
        })();
        if stored.is_err() {
            let _ = fs::remove_file(&path);
        }
        stored
    }
}
