use std::path::Path;
pub(super) fn stopped(ready: &Path) -> bool {
    let id = std::fs::read_to_string(ready)
        .unwrap()
        .parse::<i32>()
        .unwrap();
    assert!(id > 0);
    #[cfg(unix)]
    {
        use rustix::process::{Pid, test_kill_process};
        let worker = Pid::from_raw(id).unwrap();
        test_kill_process(worker) == Err(rustix::io::Errno::SRCH)
    }
    #[cfg(not(unix))]
    true
}
