use std::{
    io::{self, Write},
    process, thread,
    time::Duration,
};

pub(super) fn after_reply(id: &str, grams: &str) {
    println!("{{\"version\":1,\"id\":\"{id}\",\"output\":{{\"cents\":123}}}}");
    io::stdout().flush().unwrap();
    thread::sleep(Duration::from_millis(40));
    match &grams[..2] {
        "10" => process::exit(1),
        "11" => println!("extra output"),
        "12" => thread::sleep(Duration::from_secs(30)),
        _ => unreachable!(),
    }
}
