//! The WebAssembly boundary (build prompt §5: no `unsafe` outside it).
//!
//! Plain exports, no bindings generator, so the module is small and the same bytes run on
//! the page, in render workers and in the AudioWorklet. Buffers are allocated here and
//! addressed by pointer from JavaScript; the render path itself never allocates.

use dsp_core::biquad::{Kind, Params};
use modules::test_node::{self, Recipe};

#[no_mangle]
pub extern "C" fn md_engine_version() -> u32 {
    dsp_core::ENGINE_VERSION
}

/// Allocate `len` f32 samples, zeroed. JavaScript owns the pointer until `md_free`.
#[no_mangle]
pub extern "C" fn md_alloc(len: usize) -> *mut f32 {
    let mut v = vec![0f32; len];
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr` and `len` must come from one `md_alloc` call and be freed once.
#[no_mangle]
pub unsafe extern "C" fn md_free(ptr: *mut f32, len: usize) {
    drop(Vec::from_raw_parts(ptr, len, len));
}

fn kind(k: u32) -> Kind {
    match k {
        0 => Kind::LowPass,
        1 => Kind::HighPass,
        2 => Kind::Peaking,
        3 => Kind::LowShelf,
        _ => Kind::HighShelf,
    }
}

/// Render the Phase 1 test node into `out[..len]`.
///
/// # Safety
/// `out` must point to at least `len` f32 samples from `md_alloc`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_render_test_node(
    out: *mut f32,
    len: usize,
    seed: u64,
    rate: u32,
    length: u32,
    filter_kind: u32,
    freq: f64,
    q: f64,
    filter_gain_db: f64,
    gain_db: f64,
) {
    let buf = std::slice::from_raw_parts_mut(out, len);
    let r = Recipe { seed, rate, length, filter: Params { kind: kind(filter_kind), freq, q, gain_db: filter_gain_db }, gain_db };
    test_node::render(&r, buf);
}

/// FNV-1a 64 of `buf[..len]` as little-endian f32 bytes.
///
/// # Safety
/// `buf` must point to at least `len` f32 samples.
#[no_mangle]
pub unsafe extern "C" fn md_hash(buf: *const f32, len: usize) -> u64 {
    dsp_core::hash::fnv1a_f32(std::slice::from_raw_parts(buf, len))
}

/// A sine for the worklet's first-load check: sample `i` of `freq` Hz at `rate`, via libm.
#[no_mangle]
pub extern "C" fn md_sine(i: u32, freq: f64, rate: f64) -> f32 {
    dsp_core::signal::sin(2.0 * core::f64::consts::PI * freq * i as f64 / rate) as f32
}
