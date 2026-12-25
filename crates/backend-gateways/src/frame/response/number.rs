// RawValue has already checked the JSON grammar. Keep decimal digits exact.
pub(super) fn integer(raw: &str) -> Option<i64> {
    let (base, exp) = raw.split_once(['e', 'E']).unwrap_or((raw, "0"));
    let power = exp.parse::<i32>().ok()?;
    if raw.len() > 128 || !(-128..=128).contains(&power) {
        return None;
    }
    let (whole, fraction) = base.split_once('.').unwrap_or((base, ""));
    let mut digits = whole.trim_start_matches('-').to_owned() + fraction;
    let shift = power - fraction.len() as i32;
    if digits.bytes().all(|digit| digit == b'0') {
        return Some(0);
    }
    if shift > 0 {
        digits.extend(std::iter::repeat_n('0', shift as usize));
    } else {
        let keep = digits.len().checked_sub((-shift) as usize)?;
        if !digits[keep..].bytes().all(|digit| digit == b'0') {
            return None;
        }
        digits.truncate(keep);
    }
    let value = digits.parse::<i64>().ok()?;
    (value < 1 << 53).then_some(if raw.starts_with('-') { -value } else { value })
}
