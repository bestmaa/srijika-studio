use super::{Cache, Key, Ticket};
use crate::{Access, Row};

impl Cache {
    /// Run live route, record and field checks before every lookup. Use Unix milliseconds.
    pub fn read<E>(
        &self,
        now_ms: u64,
        authorize: impl FnOnce() -> Result<Access, E>,
        origin: impl FnOnce() -> Result<Row, E>,
    ) -> Result<Row, E> {
        let observed = self.binding().map(|(b, v)| (b, *v));
        let mut access = authorize()?;
        access.fields.sort_unstable();
        access.fields.dedup();
        let ticket = observed.and_then(|(backend, seen)| {
            let key = Key::prepare(seen.space, &access, now_ms)?;
            Some(Ticket { backend, seen, key })
        });
        if let Some(hit) = ticket.as_ref().and_then(|t| t.hit(now_ms)) {
            return Ok(access.project(hit));
        }
        let row = access.project(origin()?);
        if let Some(ticket) = ticket {
            ticket.fill(&row);
        }
        Ok(row)
    }
}
