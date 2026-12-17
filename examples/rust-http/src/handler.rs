use hyper::body::{Body, Bytes, Incoming};
use hyper::{Request, Response};

pub trait Handler: Clone + Send + Sync + 'static {
    type Output: Body<Data = Bytes, Error: std::error::Error + Send + Sync> + Send + 'static;
    type Pending: Future<Output = Response<Self::Output>> + Send + 'static;
    fn call(&self, req: Request<Incoming>) -> Self::Pending;
}

impl<F, T, B> Handler for F
where
    F: Fn(Request<Incoming>) -> T + Clone + Send + Sync + 'static,
    T: Future<Output = Response<B>> + Send + 'static,
    B: Body<Data = Bytes> + Send + 'static,
    B::Error: std::error::Error + Send + Sync,
{
    type Output = B;
    type Pending = T;
    fn call(&self, req: Request<Incoming>) -> T {
        self(req)
    }
}
