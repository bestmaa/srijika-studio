const library = `#![forbid(unsafe_code)]
#[path = "../.srijika/generated/backend/rust-postgres/mod.rs"]
pub mod generated;
mod readiness;
use srijika_operations::Service;
pub use srijika_operations::{Reply, Request};
use srijika_storage::Postgres;

pub struct App(Service<Postgres, generated::Hooks>);

impl App {
    pub async fn open() -> Result<Self, &'static str> {
        let db = readiness::Readiness::open().await?.db;
        let api = Service::new(db, generated::Hooks, generated::RESOURCES)
            .and_then(|api| api.with_aliases(generated::ALIASES))
            .map_err(|_| "Check generated resource declarations.")?;
        Ok(Self(api))
    }
    pub async fn dispatch(&self, request: Request) -> Reply {
        self.0.dispatch(request).await
    }
}
`;

const router = `use crate::{App, Reply, Request};

// Adapt your host's request here. Keep the method, path, query and credentials intact.
pub async fn route(app: &App, request: Request) -> Reply {
    app.dispatch(request).await
}
`;

const example = `use srijika_orders::{App, Request, router};

#[tokio::main]
async fn main() -> Result<(), &'static str> {
    let app = App::open().await?;
    let request = Request {
        method: "GET".into(),
        path: "/api/orders".into(),
        headers: Default::default(),
        body: serde_json::Value::Null,
    };
    let reply = router::route(&app, request).await;
    println!("{}", reply.status);
    Ok(())
}
`;

const frame = `use std::io::{BufRead, Read};

pub fn read(reader: &mut impl BufRead) -> Result<Vec<u8>, &'static str> {
    let mut frame = Vec::new();
    reader
        .by_ref()
        .take(1_048_578)
        .read_until(b'\\n', &mut frame)
        .map_err(|_| "Input failed.")?;
    if frame.len() > 1_048_577 {
        return Err("Frame too large.");
    }
    Ok(frame)
}
`;

const main = `#![forbid(unsafe_code)]
mod frame;
use srijika_orders::App;

#[tokio::main]
async fn main() -> Result<(), &'static str> {
    if std::env::args().skip(1).ne(["--direct"]) {
        return Err("Use --direct.");
    }
    let app = App::open().await?;
    let mut reader = std::io::stdin().lock();
    loop {
        let frame = frame::read(&mut reader)?;
        if frame.is_empty() {
            return Ok(());
        }
        let reply = match serde_json::from_slice(&frame) {
            Ok(request) => app.dispatch(request).await,
            Err(_) => srijika_operations::Error::new(400, "Invalid JSON.").into(),
        };
        let json = serde_json::to_string(&reply).map_err(|_| "Encoding failed.")?;
        println!("{json}");
    }
}
`;

export function rustDirect(custom: boolean): Record<string, string> {
  if (!custom) return { 'src/lib.rs': library, 'src/main.rs': main, 'src/frame.rs': frame };
  return {
    'src/lib.rs': library.replace('mod readiness;', 'mod readiness;\npub mod router;'),
    'src/router.rs': router,
    'src/frame.rs': frame,
    'examples/custom.rs': example,
    'src/main.rs': main.replace(
      'app.dispatch(request)',
      'srijika_orders::router::route(&app, request)',
    ),
  };
}
