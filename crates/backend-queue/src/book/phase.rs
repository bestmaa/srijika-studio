use super::{Deserialize, Serialize, State};

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum Phase {
    Pending { due: u64 },
    Leased { until: u64, token: String },
    Done,
    Exhausted,
    Expired,
}
impl Phase {
    pub(super) fn state(&self) -> State {
        match self {
            Self::Pending { .. } => State::Pending,
            Self::Leased { .. } => State::Leased,
            Self::Done => State::Done,
            Self::Exhausted => State::Exhausted,
            Self::Expired => State::Expired,
        }
    }
    pub(super) fn ready(due: u64, deadline: u64) -> Self {
        if due >= deadline {
            Self::Expired
        } else {
            Self::Pending { due }
        }
    }
}
