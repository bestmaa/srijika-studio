use serde::Deserialize;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Json,
    Gateway,
    Queue,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Batch {
    pub kind: Kind,
    pub count: usize,
    pub concurrency: usize,
}
pub fn parse(line: &str) -> Option<Batch> {
    let spec: Batch = serde_json::from_str(line).ok()?;
    let limit = if matches!(spec.kind, Kind::Queue) {
        1024
    } else {
        10000
    };
    ((1..=limit).contains(&spec.count) && (1..=16).contains(&spec.concurrency)).then_some(spec)
}
