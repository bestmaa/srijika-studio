mod account;
mod login;
mod recovery;
mod reset;
mod routes;
mod session;
mod setup;
pub(crate) use routes::handle;

#[cfg(test)]
mod tests;
