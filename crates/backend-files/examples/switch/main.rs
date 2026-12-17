use srijika_files::{Error, Local, Provider, Result};
use std::sync::atomic::AtomicBool;
mod client;
mod memory;
mod operation;
mod scratch;

const PUBLIC_ID: &str = "ce58c430-49c3-40b4-9e71-ec00ac149071";
const OBJECT: &str = "1f621935-1ac4-4990-b047-509af20ef2af";
static RUNNING: AtomicBool = AtomicBool::new(false);

fn main() -> Result<()> {
    let dir = scratch::temporary()?;
    let local = Local::new(&dir)?;
    client::rollback(&local)?;
    operation::upload(&local, &RUNNING, |_| Ok(()))?;
    client::verify(operation::reader(&local))?;
    let remote = memory::Memory::default();
    client::rollback(&remote)?;
    operation::migrate(&local, &remote)?;
    client::verify(operation::reader(&remote))?;
    local.delete(OBJECT, &RUNNING)?;
    std::fs::remove_dir(dir).map_err(|_| Error::FAILED)?;
    println!("File {PUBLIC_ID} remained accessible to its reader across both providers.");
    Ok(())
}

#[test]
fn switch_preserves_api() {
    main().unwrap();
}
