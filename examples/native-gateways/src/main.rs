#![forbid(unsafe_code)]
mod config;
#[path = "../.srijika/generated/backend/rust-postgres/mod.rs"]
pub mod generated;
use srijika_operations::Service;
use srijika_storage::Postgres;

#[tokio::main]
async fn main() -> Result<(), &'static str> {
    let request = config::request()?;
    let bindings = generated::Hooks::open(std::path::Path::new("."), config::endpoints())
        .map_err(|_| "Check gateway bindings.")?;
    let db = Postgres::from_env(Default::default()).map_err(|_| "Check DATABASE_URL.")?;
    let api = Service::new(db, bindings.clone(), generated::RESOURCES)
        .map_err(|_| "Invalid resource.")?;
    let reply = api.dispatch(request).await;
    bindings.close().await;
    println!(
        "{}",
        serde_json::to_string(&reply).map_err(|_| "Invalid reply.")?
    );
    Ok(())
}
