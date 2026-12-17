use serde::{Deserialize, Serialize};
mod relay;

#[derive(Clone, Serialize, Deserialize, PartialEq)]
pub(super) struct Notice {
    pub order: u32,
    pub recipient: String,
}

#[derive(Default)]
pub(super) struct Orders {
    pub ready: Option<u32>,
    outbox: Option<(Notice, u64)>,
}
impl Orders {
    pub(super) fn mark_ready(&mut self, order: u32, now: u64, commit: bool) {
        let event = Notice {
            order,
            recipient: "kitchen".into(),
        };
        if commit {
            self.ready = Some(order);
            self.outbox = Some((event, now + 120_000));
        }
    }
}
