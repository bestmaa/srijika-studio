use super::{Error, KEY, Local, OK, Provider, Temp};
use std::sync::Barrier;
use std::thread;
mod collision;
mod partial;

#[test]
fn exactly_one_publication_wins() {
    let tmp = Temp::new();
    let dir = Local::new(&tmp.0).unwrap();
    let start = Barrier::new(2);
    let write = |byte| {
        start.wait();
        dir.create(KEY, &mut &[byte][..], &OK)
    };
    let winner = thread::scope(|scope| {
        let first = scope.spawn(|| write(1));
        match (write(2), first.join().unwrap()) {
            (Err(Error::EXISTS), Ok(_)) => 1,
            (Ok(_), Err(Error::EXISTS)) => 2,
            _ => panic!("Expected one successful upload"),
        }
    });
    let mut stored = Vec::new();
    dir.read(KEY, &mut stored, &OK).unwrap();
    assert_eq!(stored, [winner]);
    dir.delete(KEY, &OK).unwrap();
    tmp.empty();
}
