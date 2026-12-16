export const rustHost = String.raw`use srijika_service::{Failure, Memory, Reply, Service};
use std::io::{self, BufRead, Read, Write};

const MAX: u64 = 1024 * 1024;
fn main() -> io::Result<()> {
    let mut service = Service::new(Memory::default());
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let mut frame = Vec::new();
    loop {
        frame.clear();
        let read = input.by_ref().take(MAX + 2).read_until(b'\n', &mut frame)?;
        if read == 0 {
            break;
        }
        let terminated = frame.last() == Some(&b'\n');
        if terminated {
            frame.pop();
        }
        let reply: Reply = if frame.len() as u64 > MAX {
            if !terminated {
                input.skip_until(b'\n')?;
            }
            Failure::new(413, "Request too large.").into()
        } else {
            match serde_json::from_slice(&frame) {
                Ok(request) => service.dispatch(request),
                Err(_) => Failure::invalid().into(),
            }
        };
        serde_json::to_writer(&mut output, &reply)?;
        output.write_all(b"\n")?;
        output.flush()?;
    }
    Ok(())
}
`;

export const rustStore = String.raw`use crate::Failure;
use serde_json::Value;
use std::collections::BTreeMap;
pub type Rows = BTreeMap<String, Value>;

/// Keep an exclusive resource snapshot for one operation. Errors leave storage untouched.
pub trait Repository {
    fn transaction<T>(
        &mut self,
        resource: &str,
        task: impl FnOnce(&mut Rows) -> Result<T, Failure>,
    ) -> Result<T, Failure>;
}

#[derive(Default)]
pub struct Memory(BTreeMap<String, Rows>);
impl Repository for Memory {
    fn transaction<T>(
        &mut self,
        resource: &str,
        task: impl FnOnce(&mut Rows) -> Result<T, Failure>,
    ) -> Result<T, Failure> {
        let rows = self.0.entry(resource.to_owned()).or_default();
        let mut pending = rows.clone();
        let value = task(&mut pending)?;
        *rows = pending;
        Ok(value)
    }
}
`;

export const rustLib = String.raw`mod dispatch;
pub mod models;
mod query;
mod store;
use dispatch::Field;
pub use dispatch::{Call, Failure, Reply, Request, Route, Service};
use serde_json::Value;
pub use store::{Memory, Repository, Rows};
`;
