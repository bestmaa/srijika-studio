const main = `#![forbid(unsafe_code)]
mod app;
mod direct;
#[path = "../.srijika/generated/backend/rust-postgres/mod.rs"]
pub mod generated;
mod http;
mod readiness;
mod server;
use app::App;

#[tokio::main]
async fn main() -> Result<(), &'static str> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    match args.as_slice() {
        [flag] if flag == "--direct" => {
            let health = readiness::Readiness::open().await?;
            direct::run(&App::open(health)?).await
        }
        [flag, port] if flag == "--port" => {
            server::run(port.parse().map_err(|_| "Invalid port.")?).await
        }
        _ => Err("Use --port <number> or --direct."),
    }
}
`;

const outcome = `use srijika_operations::Reply;

pub struct Outcome {
    pub reply: Reply,
    pub cookie: Option<String>,
}
impl Outcome {
    pub fn new(reply: Reply) -> Self {
        Self {
            reply,
            cookie: None,
        }
    }
}
`;

const app = `mod outcome;
use crate::{generated, readiness::Readiness};
pub use outcome::Outcome;
use srijika_operations::{Request, Service};
use srijika_storage::Postgres;

pub struct App {
    api: Service<Postgres, generated::Hooks>,
    pub(crate) health: Readiness,
}
impl App {
    pub fn open(health: Readiness) -> Result<Self, &'static str> {
        let api = Service::new(health.db.clone(), generated::Hooks, generated::RESOURCES)
            .and_then(|api| api.with_aliases(generated::ALIASES))
            .map_err(|_| "Check generated resource declarations.")?;
        Ok(Self { api, health })
    }
    pub async fn dispatch(&self, message: Request) -> Outcome {
        Outcome::new(self.api.dispatch(message).await)
    }
}
`;

export function bearerHost(files: Record<string, string>) {
  files['src/main.rs'] = main;
  files['src/app.rs'] = app;
  files['src/app/outcome.rs'] = outcome;
  files['src/server.rs'] = files['src/server.rs']!.replace(
    'port: u16, root: Option<&str>',
    'port: u16',
  )
    .replace('App::open(root, format!("http://{address}"), health)?', 'App::open(health)?')
    .replace('http::Panel::configured(root.is_some())?', 'http::Panel::configured(false)?');
  for (const path of ['src/direct.rs', 'src/http.rs']) {
    files[path] = files[path]!.replace('use srijika_identity::Outcome;\n', '').replace(
      'use crate::App;',
      'use crate::App;\nuse crate::app::Outcome;',
    );
  }
  for (const path of ['src/direct/dispatch.rs', 'src/http/output.rs']) {
    files[path] =
      'use crate::app::Outcome;\n' + files[path]!.replace('use srijika_identity::Outcome;\n', '');
  }
}
