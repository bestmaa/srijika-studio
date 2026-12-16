use serde_json::{Value, json};
use std::collections::BTreeMap;
mod links;
mod operation;
#[derive(Default)]
struct Graph {
    nodes: BTreeMap<String, Value>,
    edges: BTreeMap<(String, String, String), Value>,
}
pub(super) fn build(resources: Value) -> Value {
    let mut graph = Graph::default();
    if let Some(resources) = resources.as_object() {
        for (r, spec) in resources {
            graph.node(r, "resource", r);
            if let Some(operations) = spec["operations"].as_object() {
                for (name, details) in operations {
                    graph.operation(r, name, &details["fields"]);
                }
            }
        }
    }
    let nodes: Vec<_> = graph.nodes.into_values().collect();
    let edges: Vec<_> = graph.edges.into_values().collect();
    let mut view = json!({"nodes":nodes,"edges":edges});
    view["revision"] = crate::secret::digest(&view.to_string()).into();
    view
}
