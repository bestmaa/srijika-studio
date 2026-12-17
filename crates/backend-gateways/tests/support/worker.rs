mod finish;
use std::{env, fs, io, process, thread, time::Duration};
fn main() {
    assert!(env::var_os("CARGO_MANIFEST_DIR").is_none());
    assert!(env::var_os("PATH").is_none());
    let mut line = String::new();
    io::stdin().read_line(&mut line).unwrap();
    let id = &line.split_once("\"id\":\"").unwrap().1[..36];
    let grams = line.split_once("\"grams\":").unwrap().1;
    fs::write("started", process::id().to_string()).unwrap();
    fs::rename("started", "ready").unwrap();
    if ["10", "11", "12"].contains(&&grams[..2]) {
        return finish::after_reply(id, grams);
    }
    match grams.as_bytes()[0] {
        b'0' => thread::sleep(Duration::from_secs(30)),
        b'1' => process::exit(1),
        b'2' => println!("bad json"),
        b'3' => println!("{}", "x".repeat(70000)),
        b'4' => println!("{{\"version\":1,\"id\":\"wrong\",\"output\":{{\"cents\":5}}}}"),
        b'5' => println!("{{\"version\":1,\"id\":\"{id}\",\"output\":{{\"cents\":false}}}}"),
        b'6' => {
            println!("{{\"version\":1,\"id\":\"{id}\",\"error\":null,\"output\":{{\"cents\":5}}}}")
        }
        b'7' => println!("{{\"version\":2,\"id\":\"{id}\",\"output\":{{\"cents\":5}}}}"),
        _ => println!("{{\"version\":1,\"id\":\"{id}\",\"output\":{{\"cents\":123}}}}"),
    }
}
