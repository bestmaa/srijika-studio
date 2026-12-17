use srijika_http::launch;

fn main() -> std::io::Result<()> {
    launch(|boundary| {
        move |request| {
            let state = boundary.clone();
            async move { state.handle(request).await }
        }
    })
}
