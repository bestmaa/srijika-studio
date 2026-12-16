use crate::{Fault, Result, Settings};
use std::net::IpAddr;
use tokio_postgres::Config;
use tokio_postgres::config::{Host, SslMode};

fn local(host: &Host) -> bool {
    match host {
        Host::Tcp(name) => name.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback()),
        #[cfg(unix)]
        Host::Unix(path) => path.is_absolute(),
    }
}
pub fn config(url: &str, settings: Settings) -> Result<Config> {
    settings.validate()?;
    let mut config = url.parse::<Config>().map_err(|_| Fault::Configuration)?;
    let hosts = config.get_hosts();
    if hosts.is_empty() || config.get_user().is_none() {
        return Err(Fault::Configuration);
    }
    if !hosts.iter().all(local) || !config.get_hostaddrs().iter().all(IpAddr::is_loopback) {
        if config.get_ssl_mode() == SslMode::Disable {
            return Err(Fault::Configuration);
        }
        config.ssl_mode(SslMode::Require);
    }
    config.connect_timeout(settings.wait);
    Ok(config)
}
