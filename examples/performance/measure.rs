use std::time::Instant;

fn main() {
    let mut samples = Vec::new();
    for i in 0..21 {
        let start = Instant::now();
        let mut prices: Vec<_> = (0..500)
            .map(|id| (id * 37 + i) % 1000)
            .filter(|amount| *amount >= 250)
            .collect();
        prices.sort_unstable();
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        assert!(prices[0] >= 250);
        let phase = if i == 0 { "cold" } else { "warm" };
        samples.push(format!(
            r#"{{"operation":"prices.filter","phase":"{phase}","durationMs":{ms}}}"#
        ));
    }
    println!(
        r#"{{"version":1,"target":"rust","samples":[{}]}}"#,
        samples.join(",")
    );
}
