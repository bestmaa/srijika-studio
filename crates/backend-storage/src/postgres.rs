use crate::Settings;
use deadpool_postgres::Pool;
use postgres_native_tls::MakeTlsConnector;
mod access;
mod arguments;
mod client;
mod connect;
mod errors;
mod lease;
mod scope;
mod statements;
#[cfg(test)]
mod tests;
mod transaction;
mod transport;
mod work;

#[derive(Clone)]
pub struct Postgres {
    pool: Pool,
    settings: Settings,
    tls: MakeTlsConnector,
}
