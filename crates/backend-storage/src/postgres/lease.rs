use deadpool_postgres::Client;
use postgres_native_tls::MakeTlsConnector;
use tokio::{
    runtime::Handle,
    time::{Duration, timeout},
};

pub(super) struct Lease {
    pub client: Option<Client>,
    pub tls: MakeTlsConnector,
}
impl Drop for Lease {
    fn drop(&mut self) {
        let Some(client) = self.client.take() else {
            return;
        };
        let token = client.cancel_token();
        // An interrupted transaction must never return a live session to the pool.
        drop(Client::take(client));
        if let Ok(runtime) = Handle::try_current() {
            let tls = self.tls.clone();
            runtime.spawn(async move {
                let _ = timeout(Duration::from_secs(2), token.cancel_query(tls)).await;
            });
        }
    }
}
