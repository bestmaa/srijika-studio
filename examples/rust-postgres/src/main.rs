#![forbid(unsafe_code)]
mod app;
mod direct;
#[path = "../.srijika/generated/backend/rust-postgres/mod.rs"]
pub mod generated;
mod http;
mod options;
mod readiness;
mod server;
use app::App;

#[tokio::main]
async fn main() -> Result<(), &'static str> {
    let mut args = std::env::args().skip(1).collect::<Vec<_>>();
    let root = options::managed(&mut args);
    match args.as_slice() {
        [flag] if flag == "--direct" => {
            let health = readiness::Readiness::open().await?;
            direct::run(&App::open(root.as_deref(), String::new(), health)?).await
        }
        [flag, port] if flag == "--port" => {
            server::run(port.parse().map_err(|_| "Invalid port.")?, root.as_deref()).await
        }
        _ => Err(
            "Use --port <number> or --direct, optionally followed by --managed <api-directory>.",
        ),
    }
}
