use std::env::consts::{ARCH, OS};

pub fn platform() -> String {
    let os = match OS {
        "windows" => "win32",
        "macos" => "darwin",
        "illumos" | "solaris" => "sunos",
        other => other,
    };
    let arch = match ARCH {
        "x86_64" => "x64",
        "x86" => "ia32",
        "aarch64" => "arm64",
        "powerpc64" => "ppc64",
        "powerpc" => "ppc",
        "mips" if cfg!(target_endian = "little") => "mipsel",
        other => other,
    };
    format!("{os}-{arch}")
}
