use sha2::{Digest, Sha256};
use std::fmt::Write;

pub(super) fn hex(hash: Sha256) -> String {
    let mut output = String::with_capacity(64);
    for byte in hash.finalize() {
        write!(output, "{byte:02x}").expect("String formatting is infallible");
    }
    output
}
