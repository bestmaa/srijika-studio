use srijika_queue::{Config, Local, Result};
mod feature;
#[cfg(test)]
mod reconnect;
mod workflow;
use feature::Notice;

fn main() -> Result<()> {
    let policy = Config::default();
    let memory = Local::<Notice>::memory(policy)?;
    workflow::place(&memory)?;
    workflow::deliver(&memory)?;

    let temp = tempfile::tempdir().map_err(|_| srijika_queue::Error::Unavailable)?;
    let directory = temp.path().join("orders");
    let queue = Local::<Notice>::open(&directory, policy)?;
    workflow::place(&queue)?;
    drop(queue);
    let resumed = Local::<Notice>::open(&directory, policy)?;
    workflow::deliver(&resumed)?;
    println!("Order 27: one delivery per provider despite two attempts.");
    Ok(())
}

#[test]
fn committed_orders_only() {
    main().unwrap();
}
