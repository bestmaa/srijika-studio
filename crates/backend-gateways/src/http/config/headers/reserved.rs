pub(super) fn transport(key: &str) -> bool {
    matches!(
        key,
        "connection"
            | "transfer-encoding"
            | "content-length"
            | "upgrade"
            | "expect"
            | "te"
            | "trailer"
    )
}
