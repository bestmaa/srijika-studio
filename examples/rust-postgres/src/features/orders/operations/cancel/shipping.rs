use srijika_operations::{Error, Result};
// Local implementation of the Orders fixture's shipping rule.
pub(super) fn quote(grams: i32) -> Result<i32> {
    if !(0..=100_000).contains(&grams) {
        return Err(Error::new(502, "Gateway worker stopped."));
    }
    Ok(100 + grams / 10)
}
