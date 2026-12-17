mod actions;
mod create;
mod guards;
mod pending;
mod pool;
mod steps;
use srijika_storage::{Database, Fault, Result};
use std::io::{self, BufRead};

#[tokio::main(worker_threads = 2)]
async fn main() -> Result<()> {
    let db = guards::open()?;
    guards::history(&db).await?;
    let stdin = io::stdin().lock();
    let mut lines = stdin.lines().map_while(std::result::Result::ok);
    while let Some(command) = lines.next() {
        if command == "abort" {
            pending::abort(&db, &mut lines).await?;
        } else {
            steps::run(&db, &command).await?;
        }
        let data = pool::rows(&db).await?;
        println!("{}", serde_json::to_string(&data).unwrap());
    }
    db.close();
    assert_eq!(pool::rows(&db).await, Err(Fault::Closed));
    Ok(())
}
