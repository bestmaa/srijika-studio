mod routes;
use srijika_http::launch;
use tower::ServiceExt;

fn main() -> std::io::Result<()> {
    launch(|boundary| {
        let app = routes::router(boundary);
        move |request| {
            let router = app.clone();
            async move { router.oneshot(request).await.expect("infallible router") }
        }
    })
}
