use super::{Config, END, Error, Local, Queue, START};
#[test]
fn rejects_invalid_policy_keys_and_payloads() {
    let mut options = Config::default();
    for index in 0..3 {
        match index {
            0 => options.max_attempts = 0,
            1 => options.lease_ms = 0,
            _ => options.concurrency = 0,
        }
        assert!(matches!(
            Local::<String>::memory(options),
            Err(Error::Invalid)
        ));
        options = Config::default();
    }
    let q = Local::memory(options).unwrap();
    for bad in ["", " ", "a\n", &"é".repeat(101)] {
        assert_eq!(
            q.enqueue(bad, String::new(), END, START),
            Err(Error::Invalid)
        );
    }
    let input = "x".repeat(65536);
    assert_eq!(q.enqueue("notice", input, END, START), Err(Error::Invalid));
    assert!(q.claim(START).unwrap().is_none());
}
