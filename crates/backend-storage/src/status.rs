use crate::Fault;
impl Fault {
    pub fn status(self) -> u16 {
        match self {
            Self::Invalid => 400,
            Self::Unique | Self::ForeignKey | Self::Check => 409,
            Self::Busy | Self::Closed | Self::Unavailable => 503,
            Self::Timeout | Self::Cancelled => 504,
            Self::Database | Self::Configuration | Self::Drift => 500,
            Self::Missing => 404,
            Self::Denied => 403,
        }
    }
}
