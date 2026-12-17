use std::time::Duration;
#[derive(Clone, Copy)]
pub struct Settings {
    pub max_size: usize,
    pub wait: Duration,
    pub timeout: Duration,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            max_size: 8,
            wait: Duration::from_secs(2),
            timeout: Duration::from_secs(10),
        }
    }
}
#[cfg(feature = "postgres")]
impl Settings {
    pub(crate) fn validate(&self) -> crate::Result<()> {
        let valid =
            |d: Duration| (Duration::from_millis(1)..=Duration::from_secs(86400)).contains(&d);
        if !(1..=1024).contains(&self.max_size) || !valid(self.wait) || !valid(self.timeout) {
            return Err(crate::Fault::Configuration);
        }
        Ok(())
    }
}
