use axum::{
    Router,
    extract::{Request, State},
    routing::{MethodFilter, on},
};
use srijika_http::{Boundary, Response, failure};
use srijika_service::ROUTES;

async fn endpoint(State(state): State<Boundary>, req: Request) -> Response {
    state.handle(req).await
}
async fn missing() -> Response {
    failure(404, "Unknown operation.")
}

pub fn router(boundary: Boundary) -> Router {
    let mut app = Router::new();
    for route in ROUTES {
        let path = route.path.replace(":id", "{id}");
        let method = route
            .method
            .parse::<hyper::Method>()
            .expect("managed HTTP method");
        let filter = MethodFilter::try_from(method).expect("managed method filter");
        app = app.route(&path, on(filter, endpoint));
    }
    app.fallback(missing)
        .method_not_allowed_fallback(missing)
        .with_state::<()>(boundary)
}
