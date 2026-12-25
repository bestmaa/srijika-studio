use super::{Client, contract, quote};
use srijika_gateways::Binding;
use std::path::Path;
use tokio::net::TcpListener;
mod checks;
mod request;
mod stalled;
mod wire;

async fn serve(deadline: u32) -> (Client, TcpListener) {
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = server.local_addr().unwrap();
    let target = Binding::Http {
        url: format!("http://{address}/quote?shop=1"),
        headers: [("authorization".into(), "Bearer sample".into())].into(),
    };
    let bindings = [("shipping".into(), target)].into();
    let spec = contract("http", deadline).to_string();
    let client = Client::new(Path::new("."), &spec, bindings).unwrap();
    (client, server)
}
