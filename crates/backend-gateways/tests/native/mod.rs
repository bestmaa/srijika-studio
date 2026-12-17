mod finish;
use super::{Client, contract, quote};
use srijika_gateways::{Binding, platform};
use std::{env::consts::EXE_SUFFIX, path::Path, process::Command};
mod lifecycle;
mod paths;
mod protocol;
fn bind(root: &Path, path: &str, timeout: u32) -> Result<Client, srijika_gateways::Error> {
    let target = Binding::Native([(platform(), path.into())].into());
    let spec = contract("native", timeout).to_string();
    Client::new(root, &spec, [("shipping".into(), target)].into())
}
fn start(timeout: u32) -> (tempfile::TempDir, Client) {
    let root = tempfile::tempdir().unwrap();
    let binary = format!("quote worker{EXE_SUFFIX}");
    let status = Command::new("rustc")
        .args(["--edition=2024", "tests/support/worker.rs", "-o"])
        .arg(root.path().join(&binary))
        .status()
        .unwrap();
    assert!(status.success());
    let client = bind(root.path(), &binary, timeout).unwrap();
    assert!(!root.path().join("ready").exists());
    (root, client)
}
