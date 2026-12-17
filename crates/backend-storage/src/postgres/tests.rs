use super::transport::config;
use crate::{Fault, Settings};
use tokio_postgres::config::SslMode;
mod settings;
#[test]
fn require_remote_verification() {
    let remote = "postgres://app@db.example.test/orders";
    let settings = Settings::default();
    assert_eq!(
        config(remote, settings).unwrap().get_ssl_mode(),
        SslMode::Require
    );
    for url in [
        "postgres://app@db.example.test/orders?sslmode=disable",
        "postgres://app@127.0.0.1/orders?sslmode=disable&hostaddr=192.0.2.1",
        "postgres://app@127.0.0.1,db.example.test/orders?sslmode=disable",
        "postgres://app@localhost/orders?sslmode=disable",
        "not a server address",
    ] {
        assert!(matches!(config(url, settings), Err(Fault::Configuration)));
    }
}
