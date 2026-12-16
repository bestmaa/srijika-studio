use super::*;
use std::time::Duration;
#[test]
fn validate_before_opening_a_pool() {
    let url = "postgres://app@127.0.0.1/orders?sslmode=disable";
    let base = Settings::default();
    assert_eq!(config(url, base).unwrap().get_ssl_mode(), SslMode::Disable);
    for bad in [
        Settings {
            max_size: 0,
            ..base
        },
        Settings {
            max_size: 1025,
            ..base
        },
        Settings {
            wait: Duration::ZERO,
            ..base
        },
        Settings {
            timeout: Duration::MAX,
            ..base
        },
    ] {
        assert!(matches!(config(url, bad), Err(Fault::Configuration)));
    }
}
