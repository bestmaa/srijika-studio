use super::{Error, KEY, Local, Metadata, OK, Provider, Temp};
use srijika_files::DEFAULT_LIMIT;
mod short;

#[test]
fn default_limit_and_idempotent_remove() {
    let tmp = Temp::new();
    let dir = Local::new(&tmp.0).unwrap();
    assert_eq!(dir.metadata(KEY, &OK), Err(Error::MISSING));
    assert_eq!(dir.read(KEY, &mut Vec::new(), &OK), Err(Error::MISSING));
    let store = |mut bytes: &[u8]| dir.create(KEY, &mut bytes, &OK);
    assert_eq!(store(&[]), Err(Error::SIZE));
    assert_eq!(store(&vec![0; 524289]), Err(Error::SIZE));
    tmp.empty();
    let body = vec![42; 524288];
    let expected = Metadata {
        size: DEFAULT_LIMIT,
    };
    assert_eq!(store(&body), Ok(expected));
    assert_eq!(dir.metadata(KEY, &OK), Ok(expected));
    let mut out = Vec::new();
    assert_eq!(dir.read(KEY, &mut out, &OK), Ok(expected));
    assert_eq!(body, out);
    dir.delete(KEY, &OK).unwrap();
    dir.delete(KEY, &OK).unwrap();
    tmp.empty();
}
