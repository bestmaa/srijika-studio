use srijika_cache::{Cache, Memory};
mod orders;
mod scenario;

fn main() {
    let expected = scenario::run(Cache::disabled());
    assert_eq!(scenario::run(Cache::new(Memory::default())), expected);
    #[cfg(feature = "sqlite")]
    {
        let sqlite = srijika_cache::Sqlite::open().expect("SQLite binding");
        assert_eq!(scenario::run(Cache::new(sqlite)), expected);
    }
    println!("Orders access and committed changes verified.");
}

#[test]
fn same_view_for_all_bindings() {
    main()
}
