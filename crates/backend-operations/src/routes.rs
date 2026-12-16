use crate::Resource;
use std::sync::Arc;
mod aliases;
mod endpoint;
mod job;
pub(crate) use aliases::register;
mod selection;
mod validation;
pub(crate) use job::Job;
pub(crate) use selection::select;
#[derive(Clone)]
pub(crate) struct Endpoint {
    pub(crate) resource: Arc<Resource>,
    pub(crate) name: String,
    pub(crate) alias: Option<String>,
}
mod build;
pub(crate) use build::compile;

#[cfg(test)]
mod tests;
