// One exported initialization workload, shared by native and browser releases.
#![cfg_attr(target_arch = "wasm32", no_std)]

const WORDS: usize = 16_384;

fn fill(page: &mut [u32]) -> u32 {
    let mut state = 17u32;
    for word in page.iter_mut() {
        for _ in 0..256 {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            state ^= state >> 13;
        }
        *word = state;
    }
    core::hint::black_box(page).iter().fold(0, |a, b| a ^ b)
}

#[cfg(target_arch = "wasm32")]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn initialize() -> u32 {
    let previous = core::arch::wasm32::memory_grow::<0>(1);
    if previous == usize::MAX {
        core::arch::wasm32::unreachable();
    }
    // The newly allocated page is aligned, zero-initialized and exclusively owned here.
    let page = unsafe { core::slice::from_raw_parts_mut((previous * 65_536) as *mut u32, WORDS) };
    fill(page)
}

#[cfg(not(target_arch = "wasm32"))]
fn main() {
    use std::io::Write;
    println!("ready");
    std::io::stdout().flush().unwrap();
    let mut signal = String::new();
    std::io::stdin().read_line(&mut signal).unwrap();
    assert_eq!(signal.trim(), "init");
    let started = std::time::Instant::now();
    let checksum = fill(&mut vec![0; WORDS]);
    println!("{} {}", started.elapsed().as_micros(), checksum);
}
