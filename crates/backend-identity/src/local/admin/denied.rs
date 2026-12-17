use super::Error;
pub(super) fn denied(graph: bool) -> Error {
    let message = if graph {
        "Access denied."
    } else {
        "Administration access required."
    };
    Error::new(403, message)
}
