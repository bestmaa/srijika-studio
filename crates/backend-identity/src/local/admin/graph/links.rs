use super::{Graph, json};
impl Graph {
    pub(super) fn node(&mut self, id: &str, kind: &str, label: &str) {
        self.nodes
            .insert(id.into(), json!({"id":id,"kind":kind,"label":label}));
    }
    pub(super) fn link(&mut self, from: &str, to: &str, reason: &str) {
        self.edges.insert(
            (from.into(), to.into(), reason.into()),
            json!({"from":from,"to":to,"reason":reason}),
        );
    }
}
