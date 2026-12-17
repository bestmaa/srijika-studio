pub fn cancel(
    _call: &crate::Call,
    mut row: crate::models::r_orders::Row,
    input: crate::models::r_orders::Action_cancel,
) -> Result<crate::models::r_orders::Row, crate::Failure> {
    row.f_note = input.f_reason;
    row.f_internal_note = Some("Cancelled by staff".to_owned());
    Ok(row)
}
