use crate::Resource;
use std::sync::Arc;
mod job;
mod selection;
mod validation;
pub(crate) use job::Job;
pub(crate) use selection::select;
#[derive(Clone)]
pub(crate) struct Endpoint {
    resource: Arc<Resource>,
    name: String,
}
mod build;
pub(crate) use build::compile;

#[cfg(test)]
mod tests;
