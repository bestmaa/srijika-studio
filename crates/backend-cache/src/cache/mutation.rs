use super::{Cache, Key, Version};
use crate::Record;

impl Cache {
    /// Run the entire origin transaction, including its commit, before invalidating.
    pub fn change<T, E>(
        &self,
        record: &Record,
        commit: impl FnOnce() -> Result<T, E>,
    ) -> Result<T, E> {
        let output = commit()?;
        self.invalidate(record);
        Ok(output)
    }

    /// Call after an independently confirmed commit. Rotate away from unreachable entries.
    pub fn invalidate(&self, record: &Record) {
        let Some((backend, mut version)) = self.binding() else {
            return;
        };
        let tag = Key::tag(version.space, record);
        if backend.provider.invalidate(&tag).is_ok() {
            version.advance();
        } else {
            *version = Version::fresh();
        }
    }
}
