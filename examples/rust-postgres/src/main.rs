#![forbid(unsafe_code)]
#[path = "../.srijika/generated/backend/rust-postgres/mod.rs"]
pub mod generated;
mod direct;
mod http;
mod server;
use srijika_operations::Service;
use srijika_storage::{Postgres, Settings};
type App = Service<Postgres, generated::Hooks>;

#[tokio::main]
async fn main() -> Result<(), &'static str> {
    let db = Postgres::from_env(Settings::default())
        .map_err(|_| "Check DATABASE_URL and TLS settings.")?;
    let service = App::new(db, generated::Hooks, generated::RESOURCES)
        .map_err(|_| "Check generated resource declarations.")?;
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    match args.as_slice() {
        [flag] if flag == "--direct" => direct::run(&service).await,
        [flag, port] if flag == "--port" => {
            server::run(service, port.parse().map_err(|_| "Invalid port.")?).await
        }
        _ => Err("Use --port <number> or --direct."),
    }
}
