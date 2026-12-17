use srijika_files::{Error, Local, Metadata, Provider};
use std::sync::atomic::AtomicBool;
mod cancellation;
mod create;
mod directory;
mod fixture;
mod limits;
mod stream;
use fixture::Temp;

const KEY: &str = "fedcba98-7654-4321-8fed-cba987654321";
static OK: AtomicBool = AtomicBool::new(false);
#[test]
fn rejects_noncanonical_keys() {
    let tmp = Temp::new();
    let dir = Local::new(&tmp.0).unwrap();
    let upper = KEY.to_uppercase();
    let flat = KEY.replace('-', "1");
    let invalid = ["", ".", "../upload", "--------", &upper, &flat];
    for key in invalid {
        assert_eq!(dir.create(key, &mut &b"ok"[..], &OK), Err(Error::INVALID));
        assert_eq!(dir.read(key, &mut Vec::new(), &OK), Err(Error::INVALID));
        assert_eq!(dir.delete(key, &OK), Err(Error::INVALID));
        assert_eq!(dir.metadata(key, &OK), Err(Error::INVALID));
    }
    tmp.empty();
}
