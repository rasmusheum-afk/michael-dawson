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

fn kind(k: u32) -> Option<Kind> {
    match k {
        0 => Some(Kind::LowPass),
        1 => Some(Kind::HighPass),
        2 => Some(Kind::Peaking),
        3 => Some(Kind::LowShelf),
        4 => Some(Kind::HighShelf),
        _ => None,
    }
}

/// Returned by renders: 0 rendered, 1 unknown filter kind (nothing written).
pub const MD_OK: i32 = 0;
pub const MD_BAD_FILTER_KIND: i32 = 1;

/// Render the Phase 1 test node into `out[..len]`. Returns `MD_OK`, or `MD_BAD_FILTER_KIND`
/// and changes nothing.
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
) -> i32 {
    let Some(kind) = kind(filter_kind) else { return MD_BAD_FILTER_KIND };
    let buf = std::slice::from_raw_parts_mut(out, len);
    let r = Recipe { seed, rate, length, filter: Params { kind, freq, q, gain_db: filter_gain_db }, gain_db };
    test_node::render(&r, buf);
    MD_OK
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

/// Add one resolved piece of a source channel into `out[..out_len]`, where `out[0]` is timeline
/// sample `out_start`. Positions arrive as f64 holding whole numbers (exact below 2^53).
///
/// # Safety
/// `out` and `src` must point to `out_len` and `src_len` f32 samples from `md_alloc`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_add_piece(
    out: *mut f32,
    out_len: usize,
    out_start: f64,
    src: *const f32,
    src_len: usize,
    source_start: f64,
    start: f64,
    length: f64,
    gain: f32,
    fade_in: f64,
    fade_out: f64,
    root_fade_in: u32,
) {
    if out_len == 0 || src_len == 0 || out.is_null() || src.is_null() {
        return;
    }
    let out = std::slice::from_raw_parts_mut(out, out_len);
    let src = std::slice::from_raw_parts(src, src_len);
    let p = dsp_core::mix::Piece {
        source_start: source_start as i64,
        start: start as i64,
        length: length as i64,
        gain,
        fade_in: fade_in as i64,
        fade_out: fade_out as i64,
        root_fade_in: root_fade_in != 0,
    };
    dsp_core::mix::add_piece(out, out_start as i64, src, &p);
}

/// Add one channel into the mix with its gain and pan: the equal-power law for a mono channel,
/// balance for a stereo one.
///
/// # Safety
/// All four pointers must point to at least `n` f32 samples from `md_alloc`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_add_channel(mix_l: *mut f32, mix_r: *mut f32, l: *const f32, r: *const f32, n: usize, gain: f32, pan: f64, stereo: u32) {
    if n == 0 || mix_l.is_null() || mix_r.is_null() || l.is_null() || r.is_null() {
        return;
    }
    let side = if stereo != 0 { dsp_core::mix::balance_gains(pan) } else { dsp_core::mix::pan_gains(pan) };
    dsp_core::mix::add_channel(
        std::slice::from_raw_parts_mut(mix_l, n),
        std::slice::from_raw_parts_mut(mix_r, n),
        std::slice::from_raw_parts(l, n),
        std::slice::from_raw_parts(r, n),
        gain,
        side,
    );
}

/// Add a channel whose pan follows a lane: `pts` holds `count` (time, pan) pairs, sorted.
///
/// # Safety
/// The buffers must hold `n` f32 each and `pts` `count` × 2 f64.
#[no_mangle]
pub unsafe extern "C" fn md_add_channel_pan_lane(mix_l: *mut f32, mix_r: *mut f32, l: *const f32, r: *const f32, n: usize, gain: f32, from: f64, pts: *const f64, count: usize, stereo: u32) {
    if n == 0 || count == 0 || mix_l.is_null() || mix_r.is_null() || l.is_null() || r.is_null() || pts.is_null() {
        return;
    }
    let Some(len) = count.checked_mul(2) else { return };
    dsp_core::mix::add_channel_pan_lane(
        std::slice::from_raw_parts_mut(mix_l, n),
        std::slice::from_raw_parts_mut(mix_r, n),
        std::slice::from_raw_parts(l, n),
        std::slice::from_raw_parts(r, n),
        gain,
        from,
        std::slice::from_raw_parts(pts, len),
        stereo != 0,
    );
}

// ---- Live chains (draft pp. 44–50): one per Desk strip, kept across playback chunks. ----

use modules::chain::Chain;

/// Create an empty chain at `rate`. JavaScript owns the handle until `md_chain_free`.
#[no_mangle]
pub extern "C" fn md_chain_new(rate: f64) -> *mut Chain {
    Box::into_raw(Box::new(Chain::new(rate)))
}

/// # Safety
/// `c` must come from `md_chain_new` and be freed once.
#[no_mangle]
pub unsafe extern "C" fn md_chain_free(c: *mut Chain) {
    if !c.is_null() {
        drop(Box::from_raw(c));
    }
}

/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_truncate(c: *mut Chain, n: usize) {
    if let Some(c) = c.as_mut() {
        c.truncate(n);
    }
}

/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_reset(c: *mut Chain) {
    if let Some(c) = c.as_mut() {
        c.reset();
    }
}

/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_set_utility(c: *mut Chain, i: usize, gain_db: f64, bypass: u32) {
    if let Some(c) = c.as_mut() {
        c.set_utility(i, gain_db, bypass != 0);
    }
}

/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_set_eq(c: *mut Chain, i: usize, bypass: u32) {
    if let Some(c) = c.as_mut() {
        c.set_eq(i, bypass != 0);
    }
}

/// Set one EQ band. Returns `MD_BAD_FILTER_KIND` and changes nothing for an unknown kind.
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_chain_set_eq_band(c: *mut Chain, i: usize, b: usize, n: usize, filter_kind: u32, freq: f64, q: f64, gain_db: f64, on: u32) -> i32 {
    let Some(k) = kind(filter_kind) else { return MD_BAD_FILTER_KIND };
    if let Some(c) = c.as_mut() {
        c.set_eq_band(i, b, n, k, freq, q, gain_db, on != 0);
    }
    MD_OK
}

/// Where band `b` of the EQ in slot `i` acts (0 stereo, 1 mid, 2 side, 3 left, 4 right) and
/// whether it moves (0 static, 1 louder, 2 quieter), with its threshold and range in dB.
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_set_eq_band_more(c: *mut Chain, i: usize, b: usize, place: u32, dynamic: u32, threshold_db: f64, range_db: f64) {
    use modules::chain::{Dynamic, Place};
    let place = match place {
        1 => Place::Mid,
        2 => Place::Side,
        3 => Place::Left,
        4 => Place::Right,
        _ => Place::Stereo,
    };
    let dynamic = match dynamic {
        1 => Dynamic::Louder,
        2 => Dynamic::Quieter,
        _ => Dynamic::Static,
    };
    // The project refuses anything outside −90..0 dB and ±18 dB; the engine holds the same bounds.
    let (t, r) = if threshold_db.is_finite() && range_db.is_finite() { (threshold_db.clamp(-90.0, 0.0), range_db.clamp(-18.0, 18.0)) } else { (-30.0, 0.0) };
    if let Some(c) = c.as_mut() {
        c.set_eq_band_more(i, b, place, dynamic, t, r);
    }
}

/// How far band `b` of the EQ in slot `i` has moved now, in dB (0 for a static band).
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_eq_moved(c: *const Chain, i: usize, b: usize) -> f64 {
    c.as_ref().map_or(0.0, |c| c.eq_moved(i, b))
}

/// What band `b` of the EQ in slot `i` takes after the Graph EQ artifact: a cut's slope (12, 24
/// or 48; 0 keeps one section at its own Q) and, with `ratio` above 0, the artifact's dynamics.
/// Call it after `md_chain_set_eq_band_more`.
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_chain_set_eq_band_extra(c: *mut Chain, i: usize, b: usize, slope: u32, ratio: f64, knee: f64, attack_ms: f64, release_ms: f64, rms: u32, listen_hz: f64) {
    if let Some(c) = c.as_mut() {
        c.set_eq_band_extra(i, b, slope, ratio, knee, attack_ms, release_ms, rms != 0, listen_hz);
    }
}

/// The level band `b` of the EQ in slot `i` reads now, in dB.
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_eq_level(c: *const Chain, i: usize, b: usize) -> f64 {
    c.as_ref().map_or(-200.0, |c| c.eq_level(i, b))
}

/// The level the Graph EQ artifact's detector reads for one band over a whole signal, once per
/// block of 32 samples at 48 kHz, into `out`; returns how many were written, or 0 for an unknown
/// kind. `r` is null for a mono signal. Place: 0 stereo, 1 mid, 2 side, 3 left, 4 right.
///
/// # Safety
/// `l` (and `r` unless null) must hold `n` samples and `out` `out_len` from `md_alloc`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_eq_band_levels(l: *const f32, r: *const f32, n: usize, rate: f64, place: u32, filter_kind: u32, freq: f64, q: f64, listen_hz: f64, attack_ms: f64, release_ms: f64, rms: u32, out: *mut f32, out_len: usize) -> usize {
    use modules::chain::Place;
    let Some(k) = kind(filter_kind) else { return 0 };
    if l.is_null() || out.is_null() || !(8_000.0..=384_000.0).contains(&rate) || !freq.is_finite() || !q.is_finite() || q <= 0.0 {
        return 0;
    }
    let place = match place {
        1 => Place::Mid,
        2 => Place::Side,
        3 => Place::Left,
        4 => Place::Right,
        _ => Place::Stereo,
    };
    let l = std::slice::from_raw_parts(l, n);
    let r = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    let out = std::slice::from_raw_parts_mut(out, out_len);
    modules::chain::eq_band_levels(l, r, rate, place, k, freq, q, listen_hz, attack_ms, release_ms, rms != 0, out)
}

/// The Graph EQ artifact's stereo readouts (`modules::chain::corr_series`): `out` holds `cap`
/// correlations, then `cap` low-end correlations, then `cap` Side shares. Returns how many
/// windows were written, or 0 for a bad argument. `r` null reads `l` on both sides.
///
/// # Safety
/// `l` (and `r` when not null) must point to `n` floats and `out` to `3 × cap` floats.
#[no_mangle]
pub unsafe extern "C" fn md_corr_series(l: *const f32, r: *const f32, n: usize, rate: f64, out: *mut f32, cap: usize) -> usize {
    if l.is_null() || out.is_null() || !(8_000.0..=384_000.0).contains(&rate) || cap == 0 {
        return 0;
    }
    let l = std::slice::from_raw_parts(l, n);
    let r = if r.is_null() { l } else { std::slice::from_raw_parts(r, n) };
    let out = std::slice::from_raw_parts_mut(out, 3 * cap);
    let (rho, rest) = out.split_at_mut(cap);
    let (low, side) = rest.split_at_mut(cap);
    modules::chain::corr_series(l, r, rate, rho, low, side)
}

/// The Graph EQ artifact's analyser planes (`modules::noise::eq_planes`): `cols × rows` bytes of
/// the Mid at `pm` and of the Side at `ps`, row by row. `r` may be null for one channel (its Side
/// is then silence). Display only. 1 when written, 0 when not.
///
/// # Safety
/// `l` (and `r` when not null) must point to `n` floats, `pm` and `ps` each to `cols × rows` bytes.
/// The planes are written while the input is read: when either plane shares memory with the
/// other or with the input, nothing is written and the answer is 0.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_eq_planes(l: *const f32, r: *const f32, n: usize, rate: f64, cols: usize, rows: usize, fmin: f64, fmax: f64, pm: *mut u8, ps: *mut u8) -> u32 {
    if l.is_null() || pm.is_null() || ps.is_null() || n < 2 || cols == 0 || rows == 0 {
        return 0;
    }
    let Some(len) = cols.checked_mul(rows) else { return 0 };
    let clash = |a: usize, an: u64, b: usize, bn: u64| (a as u64) < b as u64 + bn && (b as u64) < a as u64 + an;
    let (nb, lb) = (n as u64 * 4, len as u64);
    let (pm_a, ps_a) = (pm as usize, ps as usize);
    if clash(pm_a, lb, ps_a, lb) || clash(pm_a, lb, l as usize, nb) || clash(ps_a, lb, l as usize, nb) || (!r.is_null() && (clash(pm_a, lb, r as usize, nb) || clash(ps_a, lb, r as usize, nb))) {
        return 0;
    }
    let l = std::slice::from_raw_parts(l, n);
    let r = if r.is_null() { l } else { std::slice::from_raw_parts(r, n) };
    let pm = std::slice::from_raw_parts_mut(pm, len);
    let ps = std::slice::from_raw_parts_mut(ps, len);
    u32::from(modules::noise::eq_planes(l, r, rate, cols, rows, fmin, fmax, pm, ps))
}

/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_chain_set_comp(c: *mut Chain, i: usize, bypass: u32, attack_ms: f64, release_ms: f64, out_gain_db: f64, window_ms: f64) {
    if let Some(c) = c.as_mut() {
        c.set_comp(i, bypass != 0, attack_ms, release_ms, out_gain_db, window_ms);
    }
}

/// The compressor with its detector: 0 loudness, 1 RMS, 2 peak (owner's notes, 2026-12-09).
/// Returns 1, or 0 for an unknown detector (nothing changes).
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_chain_set_comp_detector(c: *mut Chain, i: usize, bypass: u32, attack_ms: f64, release_ms: f64, out_gain_db: f64, window_ms: f64, detector: u32) -> u32 {
    let Some(d) = modules::chain::Detector::from_code(detector) else { return 0 };
    if let Some(c) = c.as_mut() {
        c.set_comp_detector(i, bypass != 0, attack_ms, release_ms, out_gain_db, window_ms, d);
    }
    1
}

/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_set_comp_node(c: *mut Chain, i: usize, k: usize, n: usize, in_db: f64, out_db: f64) {
    if let Some(c) = c.as_mut() {
        c.set_comp_node(i, k, n, in_db, out_db);
    }
}

/// The last gain change of the compressor in slot `i`, in dB (0 when there is none).
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_comp_gain(c: *const Chain, i: usize) -> f64 {
    match c.as_ref().and_then(|c| c.slots.get(i)) {
        Some(modules::chain::Slot::Comp { comp, .. }) => comp.last_gain,
        Some(modules::chain::Slot::Loom { comp, .. }) => comp.last_gain,
        _ => 0.0,
    }
}

/// The Compressor after the LUFS compressor and gate artifact, from 16 f64: threshold, ratio,
/// knee, knee Q, attack ms, release ms, lookahead ms (whole), gate threshold, range, knee,
/// attack ms, release ms, window ms (whole), mix 0–1, makeup dB, detector (0 loudness, 1 RMS,
/// 2 peak). None when a value is out of the artifact's ranges.
///
/// # Safety
/// `v` must point to 16 f64.
unsafe fn loom_params(v: *const f64) -> Option<modules::loom_comp::Params> {
    if v.is_null() {
        return None;
    }
    let v = std::slice::from_raw_parts(v, 16);
    let whole = |x: f64| x.is_finite() && x >= 0.0 && x == libm::floor(x);
    if !whole(v[6]) || !whole(v[12]) {
        return None;
    }
    let p = modules::loom_comp::Params {
        threshold: v[0],
        ratio: v[1],
        knee: v[2],
        knee_q: v[3],
        attack_ms: v[4],
        release_ms: v[5],
        lookahead_ms: v[6] as usize,
        gate_threshold: v[7],
        gate_range: v[8],
        gate_knee: v[9],
        gate_attack_ms: v[10],
        gate_release_ms: v[11],
        window_ms: v[12] as usize,
        mix: v[13],
        makeup_db: v[14],
        detector: modules::loom_comp::Detector::from_code(v[15])?,
    };
    p.valid().then_some(p)
}

/// Set the LUFS compressor and gate in slot `i` from `params` (see `loom_params`). `early` runs
/// it on time without lookahead (a group bus). Returns 1, or 0 when a value is out of range
/// (nothing changes then).
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`; `params` must point to 16 f64.
#[no_mangle]
pub unsafe extern "C" fn md_chain_set_comp_loom(c: *mut Chain, i: usize, bypass: u32, params: *const f64, early: u32) -> i32 {
    let Some(p) = loom_params(params) else { return 0 };
    if let Some(c) = c.as_mut() {
        c.set_comp_loom(i, p, bypass != 0, early != 0);
    }
    1
}

/// Move a chain's slots into a new order (`Chain::reorder`): `order` holds `n` old slot numbers,
/// −1 for an empty slot.
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`; `order` must point to `n` f64.
#[no_mangle]
pub unsafe extern "C" fn md_chain_reorder(c: *mut Chain, order: *const f64, n: usize) -> i32 {
    if order.is_null() || n > 4_096 {
        return 0;
    }
    let v = std::slice::from_raw_parts(order, n);
    if v.iter().any(|x| !x.is_finite() || *x != libm::floor(*x) || *x < -1.0) {
        return 0;
    }
    let o: Vec<i64> = v.iter().map(|x| *x as i64).collect();
    if let Some(c) = c.as_mut() {
        c.reorder(&o);
    }
    1
}

/// Samples the LUFS compressor is late by, whatever its lookahead (0 when early).
#[no_mangle]
pub extern "C" fn md_loom_latency(rate: f64, early: u32) -> usize {
    if !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    modules::loom_comp::latency(rate, early != 0)
}

/// How many 1 ms bins `n` samples fill at `rate`.
#[no_mangle]
pub extern "C" fn md_loom_bins(n: usize, rate: f64) -> usize {
    if !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    modules::loom_comp::bins(n, rate)
}

/// Each millisecond's energy and count of `l` (and `r`, when not null) for a detector (0
/// loudness, 1 RMS, 2 peak), into `e` and `cnt` (`md_loom_bins(n, rate)` f64 each). Returns 1, or
/// 0 for an unknown detector or rate.
///
/// # Safety
/// `l` (and `r`) must point to `n` f32; `e` and `cnt` to `md_loom_bins(n, rate)` f64.
#[no_mangle]
pub unsafe extern "C" fn md_loom_energy(l: *const f32, r: *const f32, n: usize, rate: f64, detector: u32, e: *mut f64, cnt: *mut f64) -> i32 {
    let Some(det) = modules::loom_comp::Detector::from_code(detector as f64) else { return 0 };
    if l.is_null() || e.is_null() || cnt.is_null() || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    let mut chs: Vec<&[f32]> = vec![std::slice::from_raw_parts(l, n)];
    if !r.is_null() {
        chs.push(std::slice::from_raw_parts(r, n));
    }
    let (ev, cv) = modules::loom_comp::energy(&chs, rate, det);
    let nb = ev.len();
    std::slice::from_raw_parts_mut(e, nb).copy_from_slice(&ev);
    std::slice::from_raw_parts_mut(cnt, nb).copy_from_slice(&cv);
    1
}

/// The window's lanes and figures for the compressor's input (`l`, and `r` when not null) at
/// `params`, from that input's energies `e` and `cnt` (`bins` long, for the detector in
/// `params`). `out` gets, `bins` each: input level, output level, then `bins + 1` gains in dB,
/// then channel 1's lowest and highest sample per millisecond before and after. `stats` gets
/// 8: mean and average deviation in and out, gain-match dB, deepest reduction dB, output peak
/// dBFS, largest |gain|. `auto` matches the loudness (within ±`match_max` dB) instead of the
/// manual makeup. Returns 1, or 0 when a value is out of range.
///
/// # Safety
/// `l` (and `r`) must point to `n` f32; `params` to 16 f64; `e` and `cnt` to `bins` f64; `out` to
/// `7 * bins + 1` f32; `stats` to 8 f64.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_loom_view(l: *const f32, r: *const f32, n: usize, rate: f64, params: *const f64, e: *const f64, cnt: *const f64, bins: usize, auto: u32, match_max: f64, out: *mut f32, stats: *mut f64) -> i32 {
    let Some(p) = loom_params(params) else { return 0 };
    if l.is_null() || e.is_null() || cnt.is_null() || out.is_null() || stats.is_null() || !(8_000.0..=384_000.0).contains(&rate) || bins != modules::loom_comp::bins(n, rate) || !(match_max >= 0.0) {
        return 0;
    }
    let mut chs: Vec<&[f32]> = vec![std::slice::from_raw_parts(l, n)];
    if !r.is_null() {
        chs.push(std::slice::from_raw_parts(r, n));
    }
    let v = modules::loom_comp::view(&chs, rate, &p, std::slice::from_raw_parts(e, bins), std::slice::from_raw_parts(cnt, bins), auto != 0, match_max);
    let o = std::slice::from_raw_parts_mut(out, 7 * bins + 1);
    let mut at = 0;
    for part in [&v.l0, &v.l2, &v.s, &v.in_lo, &v.in_hi, &v.out_lo, &v.out_hi] {
        o[at..at + part.len()].copy_from_slice(part);
        at += part.len();
    }
    std::slice::from_raw_parts_mut(stats, 8).copy_from_slice(&[v.mean, v.mad, v.mean_out, v.mad_out, v.match_db, v.reduction_db, v.peak_db, v.gain_max]);
    1
}

/// Smart-rider's Leveler after the owner's loudness leveler artifact (owner's notes, 2026-12-10):
/// `params` holds Deviation reduced by, Curve point spacing (whole ms), Handle tension,
/// Look-ahead (whole ms) and Loudness window (whole ms). Writes, for `bins =
/// md_loom_bins(n, rate)` milliseconds, the loudness before and after, the gain in dB (one more
/// than `bins`) and the first channel's lowest and highest samples before and after, in that order,
/// into `out` (`7 * bins + 1` f32), and the mean and deviation before and after, the deviation's
/// ratio, the curve's lowest and highest gain, the output's peak in dBFS (−120 for silence) and
/// the passes made into
/// `stats` (9 f64). Returns 1, or 0 for settings out of the artifact's ranges or a rate outside
/// 8 to 384 kHz.
///
/// # Safety
/// `l` (and `r`) must point to `n` f32; `params` to 5 f64; `out` to `7 * bins + 1` f32 and
/// `stats` to 9 f64.
#[no_mangle]
pub unsafe extern "C" fn md_leveler(l: *const f32, r: *const f32, n: usize, rate: f64, params: *const f64, bins: usize, out: *mut f32, stats: *mut f64) -> i32 {
    if l.is_null() || params.is_null() || out.is_null() || stats.is_null() || !(8_000.0..=384_000.0).contains(&rate) || bins != modules::loom_comp::bins(n, rate) {
        return 0;
    }
    let v = std::slice::from_raw_parts(params, 5);
    let whole = |x: f64| x.is_finite() && x >= 0.0 && x == libm::floor(x) && x <= 10_000.0;
    if !v[0].is_finite() || !v[2].is_finite() || !whole(v[1]) || !whole(v[3]) || !whole(v[4]) {
        return 0;
    }
    let p = modules::leveler::Params { deviation: v[0], spacing_ms: v[1] as usize, tension: v[2], lookahead_ms: v[3] as usize, window_ms: v[4] as usize };
    if !p.fits() {
        return 0;
    }
    let mut chs: Vec<&[f32]> = vec![std::slice::from_raw_parts(l, n)];
    if !r.is_null() {
        chs.push(std::slice::from_raw_parts(r, n));
    }
    let x = modules::leveler::level(&chs, rate, &p);
    let o = std::slice::from_raw_parts_mut(out, 7 * bins + 1);
    let mut at = 0;
    for part in [&x.l0, &x.l2, &x.s, &x.in_lo, &x.in_hi, &x.out_lo, &x.out_hi] {
        o[at..at + part.len()].copy_from_slice(part);
        at += part.len();
    }
    std::slice::from_raw_parts_mut(stats, 9).copy_from_slice(&[x.mean, x.mad, x.mean_out, x.mad_out, x.ratio, x.gain_min, x.gain_max, if x.peak > 0.0 { 20.0 * libm::log10(x.peak) } else { -120.0 }, x.passes as f64]);
    1
}

/// What Smart-rider's ride does to its channel, for its window: `l`/`r` before the ride, `ol`/`or`
/// with it (as the mix applies it), measured with a loudness window of `window` milliseconds.
/// Writes to `out` the loudness before and after and the first channel's extremes before and
/// after (`6 * bins` f32), and to `stats` the mean and deviation before and after, their ratio and
/// the peak after in dBFS (−120 for silence). Returns 0 and writes nothing for a bad argument.
///
/// # Safety
/// `l`, `ol` (and `r`, `or`) must point to `n` f32; `out` to `6 * bins` f32 and `stats` to 6 f64.
#[no_mangle]
pub unsafe extern "C" fn md_ride_view(l: *const f32, r: *const f32, ol: *const f32, or: *const f32, n: usize, rate: f64, window: usize, bins: usize, out: *mut f32, stats: *mut f64) -> i32 {
    if l.is_null() || ol.is_null() || out.is_null() || stats.is_null() || r.is_null() != or.is_null() || !(8_000.0..=384_000.0).contains(&rate) || !(1..=10_000).contains(&window) || bins != modules::loom_comp::bins(n, rate) {
        return 0;
    }
    let mut input: Vec<&[f32]> = vec![std::slice::from_raw_parts(l, n)];
    let mut ridden: Vec<&[f32]> = vec![std::slice::from_raw_parts(ol, n)];
    if !r.is_null() {
        input.push(std::slice::from_raw_parts(r, n));
        ridden.push(std::slice::from_raw_parts(or, n));
    }
    let x = modules::leveler::ridden(&input, &ridden, rate, window);
    let o = std::slice::from_raw_parts_mut(out, 6 * bins);
    let mut at = 0;
    for part in [&x.l0, &x.l2, &x.in_lo, &x.in_hi, &x.out_lo, &x.out_hi] {
        o[at..at + part.len()].copy_from_slice(part);
        at += part.len();
    }
    std::slice::from_raw_parts_mut(stats, 6).copy_from_slice(&[x.mean, x.mad, x.mean_out, x.mad_out, x.ratio, if x.peak > 0.0 { 20.0 * libm::log10(x.peak) } else { -120.0 }]);
    1
}

/// Switch auto-gain on or off after slot `i` (owner's notes, 2026-12-10).
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_set_auto_gain(c: *mut Chain, i: usize, on: u32) {
    if let Some(c) = c.as_mut() {
        c.set_auto_gain(i, on != 0);
    }
}

/// The gain for slot `i`'s setting, in dB: the measured value when `fixed` is not 0, otherwise a
/// starting point for the stand-in.
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_set_auto_gain_value(c: *mut Chain, i: usize, db: f64, fixed: u32) {
    if let Some(c) = c.as_mut() {
        c.set_auto_gain_value(i, db, fixed != 0);
    }
}

/// What slot `i`'s auto-gain measured since the chain's last reset, in dB (NaN when off or
/// nothing was heard).
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_auto_gain_measured(c: *const Chain, i: usize) -> f64 {
    c.as_ref().map_or(f64::NAN, |c| c.auto_gain_measured(i))
}

/// The K-weighted power of a whole signal (ΣE), channel powers summed; `r` may be null.
///
/// # Safety
/// `l` (and `r` when not null) must point to `n` f32 samples.
#[no_mangle]
pub unsafe extern "C" fn md_k_energy(l: *const f32, r: *const f32, n: usize, rate: f64) -> f64 {
    if l.is_null() || n == 0 {
        return 0.0;
    }
    let r = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    dsp_core::loudness::k_energy(std::slice::from_raw_parts(l, n), r, rate)
}

/// The gain that holds a result as loud as its source, from their ΣE (`md_k_energy`).
#[no_mangle]
pub extern "C" fn md_match_gain(e_in: f64, e_out: f64) -> f64 {
    dsp_core::loudness::match_gain(e_in, e_out)
}

/// The settings of slot `i` changed: its auto-gain matches again from here.
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_restart_auto_gain(c: *mut Chain, i: usize) {
    if let Some(c) = c.as_mut() {
        c.restart_auto_gain(i);
    }
}

/// The gain auto-gain applies after slot `i` now, in dB (0 when it is off).
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_auto_gain_db(c: *const Chain, i: usize) -> f64 {
    c.as_ref().map_or(0.0, |c| c.auto_gain_db(i))
}

/// Run the chain in place over `l[..n]`, and `r[..n]` when `r` is not null.
///
/// # Safety
/// `c` must be a live handle; `l` (and `r` if not null) must point to `n` f32 samples.
#[no_mangle]
pub unsafe extern "C" fn md_chain_process(c: *mut Chain, l: *mut f32, r: *mut f32, n: usize) {
    let Some(c) = c.as_mut() else { return };
    if n == 0 || l.is_null() {
        return;
    }
    let l = std::slice::from_raw_parts_mut(l, n);
    let r = if r.is_null() { None } else { Some(std::slice::from_raw_parts_mut(r, n)) };
    c.process(l, r);
}

/// Clear one slot's state, because a different module now sits there.
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_reset_slot(c: *mut Chain, i: usize) {
    if let Some(c) = c.as_mut() {
        c.reset_slot(i);
    }
}

// ---- Chorus (rendered path, draft pp. 61–63). ----

/// Samples Chorus adds after its input: 120 ms, plus the Chorus engine's feedback decay (pass
/// feedback 0 when that engine is off).
#[no_mangle]
pub extern "C" fn md_chorus_tail(rate: f64, feedback: f64, delay_ms: f64, depth_ms: f64) -> usize {
    if !(8_000.0..=384_000.0).contains(&rate) || !(-0.9..=0.9).contains(&feedback) || !(3.0..=40.0).contains(&delay_ms) || !(0.0..=10.0).contains(&depth_ms) {
        return 0;
    }
    modules::chorus::tail_for(rate, feedback, delay_ms, depth_ms)
}

/// Chorus (pp. 61–63) over one or two channels starting at timeline sample `t0`. `params`: 33
/// values (power ×4 as 0/1, blend x, blend y, mix; Doubler delay ms, wow, wow rate, flutter, age,
/// pan, seed; Choir voices, detune, scatter, vibrato, vibrato rate, width, seed; Chorus rate Hz,
/// beats per cycle (0 free), depth ms, delay ms, voices, stereo, character, feedback; Leslie speed
/// 0–2, balance, drive, crossover). `beats`: the beat at every 64 samples from `t0` (may be
/// empty when not synced). Outputs are stereo, `n + md_chorus_tail(rate)` long. `report`: 5
/// values (mean delay ms ×4, wet level dB). Returns 1, 0 when a value is out of range, −2 when
/// the input is too long.
///
/// # Safety
/// `l` (and `r` unless null) must point to `n` f32, `params` to 33 f64, `beats` to `n_beats` f64,
/// `out_l` and `out_r` to `n + md_chorus_tail(…)` f32 and `report` to 5 f64.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_chorus_render(l: *const f32, r: *const f32, n: usize, rate: f64, t0: f64, params: *const f64, beats: *const f64, n_beats: usize, out_l: *mut f32, out_r: *mut f32, report: *mut f64) -> i32 {
    use modules::chorus::{render, tail, Choir, Doubler, Leslie, Params, Sweep, MAX_SAMPLES};
    if l.is_null() || params.is_null() || out_l.is_null() || out_r.is_null() || report.is_null() || (n_beats > 0 && beats.is_null()) || !(8_000.0..=384_000.0).contains(&rate) || !(t0 >= 0.0 && t0.fract() == 0.0 && t0 < 9.0e15) {
        return 0;
    }
    let v = std::slice::from_raw_parts(params, 33);
    let whole = |x: f64, lo: f64, hi: f64| x.fract() == 0.0 && (lo..=hi).contains(&x);
    let within = |x: f64, lo: f64, hi: f64| (lo..=hi).contains(&x);
    let ok = (0..4).all(|i| whole(v[i], 0.0, 1.0))
        && within(v[4], 0.0, 1.0) && within(v[5], 0.0, 1.0) && within(v[6], 0.0, 1.0)
        && within(v[7], -20.0, 60.0) && within(v[8], 0.0, 40.0) && within(v[9], 0.1, 4.0) && within(v[10], 0.0, 10.0) && within(v[11], 0.0, 1.0) && within(v[12], -1.0, 1.0) && whole(v[13], 0.0, 4.0e9)
        && whole(v[14], 2.0, 32.0) && within(v[15], 0.0, 40.0) && within(v[16], 0.0, 60.0) && within(v[17], 0.0, 40.0) && within(v[18], 3.0, 8.0) && within(v[19], 0.0, 1.0) && whole(v[20], 0.0, 4.0e9)
        && within(v[21], 0.05, 10.0) && within(v[22], 0.0, 64.0) && within(v[23], 0.0, 10.0) && within(v[24], 3.0, 40.0) && whole(v[25], 1.0, 4.0) && within(v[26], 0.0, 1.0) && within(v[27], 0.0, 1.0) && within(v[28], -0.9, 0.9)
        && whole(v[29], 0.0, 2.0) && within(v[30], -1.0, 1.0) && within(v[31], 0.0, 1.0) && within(v[32], 200.0, 3_000.0);
    if !ok {
        return 0;
    }
    if n > MAX_SAMPLES {
        return -2;
    }
    let p = Params {
        power: [v[0] != 0.0, v[1] != 0.0, v[2] != 0.0, v[3] != 0.0],
        blend_x: v[4],
        blend_y: v[5],
        mix: v[6],
        doubler: Doubler { delay_ms: v[7], wow: v[8], wow_rate: v[9], flutter: v[10], age: v[11], pan: v[12], seed: v[13] as u64 },
        choir: Choir { voices: v[14] as u32, detune: v[15], scatter: v[16], vib: v[17], vib_rate: v[18], width: v[19], seed: v[20] as u64 },
        sweep: Sweep { rate_hz: v[21], sync_beats: v[22], depth_ms: v[23], delay_ms: v[24], voices: v[25] as u32, stereo: v[26], character: v[27], feedback: v[28] },
        leslie: Leslie { speed: v[29] as u32, balance: v[30], drive: v[31], crossover: v[32] },
    };
    let li = std::slice::from_raw_parts(l, n);
    let ri = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    let bt: &[f64] = if n_beats > 0 { std::slice::from_raw_parts(beats, n_beats) } else { &[] };
    if bt.iter().any(|b| !b.is_finite()) || (p.sweep.sync_beats > 0.0 && p.power[2] && bt.len() < (n + tail(&p, rate)) / modules::chorus::BEAT_HOP + 1) {
        return 0;
    }
    let (ol, or, rep) = render(li, ri, rate, t0 as u64, &p, bt);
    let m = n + tail(&p, rate);
    std::slice::from_raw_parts_mut(out_l, m).copy_from_slice(&ol);
    std::slice::from_raw_parts_mut(out_r, m).copy_from_slice(&or);
    let o = std::slice::from_raw_parts_mut(report, 5);
    o[..4].copy_from_slice(&rep.mean_ms);
    o[4] = rep.wet_db;
    1
}

// ---- Chorus after the owner's Quad Chorus artifact (rendered path). ----

/// Values in a Chorus params array (see `chorus_quad_params`).
const CHORUS_Q_PARAMS: usize = 90;

/// The Chorus after the Quad Chorus artifact, read from `params` (90 values: power ×4, mute ×4,
/// solo ×4, feed ×4 as 0/1; trim dB ×4; blend x, y; the territory's 6 nodes × 4 shares; Centre,
/// Separate (0/1), Mono-safe, low cut Hz, high cut Hz, width, mix; Doubler natural (0/1), delay
/// ms, wow ¢, wow rate Hz, flutter ¢, age, scatter ms, slew ms, pan, seed; Choir voices, detune
/// ¢, timing ms, vibrato ¢, vibrato rate Hz, formant st, width, air dB, seed; Chorus rate Hz,
/// beats per cycle (0 free, else 1/8 to 64), depth ms, delay ms, voices, stereo, colour,
/// feedback; Leslie
/// inertia, balance, drive, crossover Hz, left mic x, y, right mic x, y; the buffer's first
/// sample within the host's span and the span's length, samples) and `shape` (the speed lane's
/// count then (u, speed 0–2) pairs; then each level lane's count and (u, dB) pairs). None when
/// any value is out of range.
unsafe fn chorus_quad_params(params: *const f64, shape: *const f64, n_shape: usize) -> Option<modules::chorus_quad::Params> {
    use modules::chorus_quad::{Choir, Doubler, Leslie, Neg, Node, Params, Seg, Sweep, MAX_LANE_NODES, MAX_SEGS, MAX_VOICES, NODES};
    if params.is_null() || shape.is_null() || n_shape == 0 {
        return None;
    }
    let v = std::slice::from_raw_parts(params, CHORUS_Q_PARAMS);
    let sh = std::slice::from_raw_parts(shape, n_shape);
    let whole = |x: f64, lo: f64, hi: f64| x.fract() == 0.0 && (lo..=hi).contains(&x);
    let within = |x: f64, lo: f64, hi: f64| (lo..=hi).contains(&x);
    let flag = |x: f64| x == 0.0 || x == 1.0;
    if !(0..16).all(|i| flag(v[i])) || !(16..20).all(|i| within(v[i], -24.0, 6.0)) || !within(v[20], 0.0, 1.0) || !within(v[21], 0.0, 1.0) {
        return None;
    }
    let mut freq = [[0.0; 4]; NODES];
    for (j, node) in freq.iter_mut().enumerate() {
        let mut sum = 0.0;
        for (k, x) in node.iter_mut().enumerate() {
            *x = v[22 + j * 4 + k];
            if !within(*x, 0.0, 1.0) {
                return None;
            }
            sum += *x;
        }
        if (sum - 1.0).abs() > 1e-6 {
            return None;
        }
    }
    let ok = flag(v[46]) && flag(v[47]) && within(v[48], 0.0, 1.0) && within(v[49], 20.0, 1000.0) && within(v[50], 2000.0, 20_000.0) && within(v[51], 0.0, 2.0) && within(v[52], 0.0, 1.0)
        && flag(v[53]) && within(v[54], -40.0, 90.0) && within(v[55], 0.0, 40.0) && within(v[56], 0.1, 2.0) && within(v[57], 0.0, 12.0) && within(v[58], 0.0, 1.0) && within(v[59], 0.0, 60.0) && within(v[60], 50.0, 600.0) && within(v[61], -1.0, 1.0) && whole(v[62], 0.0, 4.0e9)
        && whole(v[63], 2.0, MAX_VOICES as f64) && within(v[64], 0.0, 40.0) && within(v[65], 0.0, 60.0) && within(v[66], 0.0, 40.0) && within(v[67], 3.0, 8.0) && within(v[68], 0.0, 6.0) && within(v[69], 0.0, 1.0) && within(v[70], 0.0, 6.0) && whole(v[71], 0.0, 4.0e9)
        && within(v[72], 0.05, 8.0) && (v[73] == 0.0 || within(v[73], 0.125, 64.0)) && within(v[74], 0.2, 8.0) && within(v[75], 3.0, 30.0) && whole(v[76], 1.0, 4.0) && within(v[77], 0.0, 1.0) && within(v[78], 0.0, 1.0) && within(v[79], -0.6, 0.6)
        && within(v[80], 0.3, 3.0) && within(v[81], -1.0, 1.0) && within(v[82], 0.0, 1.0) && within(v[83], 400.0, 1200.0) && within(v[84], -1.3, 1.3) && within(v[85], 0.35, 1.2) && within(v[86], -1.3, 1.3) && within(v[87], 0.35, 1.2)
        && whole(v[88], 0.0, 4.0e15) && whole(v[89], 1.0, 4.0e15);
    if !ok {
        return None;
    }
    // The speed lane, then the four level lanes.
    let mut at = 0usize;
    let mut take = |k: usize| -> Option<&[f64]> {
        let s = sh.get(at..at + k)?;
        at += k;
        Some(s)
    };
    let ns = take(1)?[0];
    if !whole(ns, 1.0, MAX_SEGS as f64) {
        return None;
    }
    let raw = take(2 * ns as usize)?;
    let mut segs = Vec::with_capacity(ns as usize);
    for k in 0..ns as usize {
        let (u, sp) = (raw[2 * k], raw[2 * k + 1]);
        if !whole(sp, 0.0, 2.0) || !(0.0..1.0).contains(&u) || (k == 0 && u != 0.0) || (k > 0 && u <= segs.last().map_or(0.0, |s: &Seg| s.u)) {
            return None;
        }
        segs.push(Seg { u, v: sp as u32 });
    }
    let mut lanes: [Vec<Node>; 4] = Default::default();
    for lane in lanes.iter_mut() {
        let nn = take(1)?[0];
        if !whole(nn, 2.0, MAX_LANE_NODES as f64) {
            return None;
        }
        let raw = take(2 * nn as usize)?;
        for k in 0..nn as usize {
            let (u, db) = (raw[2 * k], raw[2 * k + 1]);
            let last = nn as usize - 1;
            if !within(db, -24.0, 6.0) || !within(u, 0.0, 1.0) || (k == 0 && u != 0.0) || (k == last && u != 1.0) || (k > 0 && u < lane[k - 1].u) {
                return None;
            }
            lane.push(Node { u, db });
        }
    }
    if at != sh.len() {
        return None;
    }
    let b = |i: usize| v[i] == 1.0;
    Some(Params {
        pow: [b(0), b(1), b(2), b(3)],
        mute: [b(4), b(5), b(6), b(7)],
        solo: [b(8), b(9), b(10), b(11)],
        feed: [false, b(13), b(14), b(15)],
        trim: [v[16], v[17], v[18], v[19]],
        bal: (v[20], v[21]),
        freq,
        neg: Neg { centre: b(46), separate: b(47), mono_safe: v[48], hp: v[49], lp: v[50], width: v[51], mix: v[52] },
        dbl: Doubler { natural: b(53), delay: v[54], wow: v[55], rate: v[56], flutter: v[57], age: v[58], scatter: v[59], slew: v[60], pan: v[61], seed: v[62] as u64 },
        cho: Choir { voices: v[63] as u32, detune: v[64], scatter: v[65], vib: v[66], vib_rate: v[67], formant: v[68], width: v[69], air: v[70], seed: v[71] as u64 },
        chr: Sweep { rate: v[72], sync_beats: v[73], depth: v[74], delay: v[75], voices: v[76] as u32, stereo: v[77], colour: v[78], feedback: v[79] },
        les: Leslie { inertia: v[80], balance: v[81], drive: v[82], crossover: v[83], mics: [(v[84], v[85]), (v[86], v[87])] },
        segs,
        lanes,
        span_from: v[88] as u64,
        span_len: v[89] as u64,
    })
}

/// Samples the Chorus after the Quad Chorus artifact adds after its input at these settings
/// (see `chorus_quad_params`); 0 when they do not read.
///
/// # Safety
/// `params` must point to 90 f64 and `shape` to `n_shape` f64.
#[no_mangle]
pub unsafe extern "C" fn md_chorus_quad_tail(rate: f64, params: *const f64, shape: *const f64, n_shape: usize) -> usize {
    if !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    chorus_quad_params(params, shape, n_shape).map_or(0, |p| modules::chorus_quad::tail(&p, rate))
}

/// Entries of a Chorus trace over `n` samples at `per_second` (200, 50 or 100).
#[no_mangle]
pub extern "C" fn md_chorus_quad_trace_len(n: usize, rate: f64, per_second: f64) -> usize {
    if !(8_000.0..=384_000.0).contains(&rate) || !(per_second > 0.0 && per_second <= 1000.0) {
        return 0;
    }
    modules::chorus_quad::trace_len(n, rate, per_second)
}

/// Floats `md_chorus_quad_negotiate` writes.
pub const CHORUS_Q_NEGOTIATE: usize = 20 + 3 * 4;

/// What the window draws from the settings alone: Separate's offsets, the delay-overlap matrix
/// and the Chorus module's voices. Writes 4 offsets (ms), 16 overlaps (0 to 1, row by row), then
/// for each of the Chorus's voices (up to 4, zeros after) its cycles a second (a beat when
/// synced), its left side's phase at timeline sample 0 (beat 0 when synced; radians) and its
/// centre delay (ms, Separate's offset in), as the render sweeps them (the render holds every
/// read at 1.2 ms or more). Returns 1, or 0 when the settings do not read.
///
/// # Safety
/// `params` must point to 90 f64, `shape` to `n_shape` f64 and `out` to `CHORUS_Q_NEGOTIATE` f64.
#[no_mangle]
pub unsafe extern "C" fn md_chorus_quad_negotiate(params: *const f64, shape: *const f64, n_shape: usize, out: *mut f64) -> i32 {
    let Some(p) = chorus_quad_params(params, shape, n_shape) else { return 0 };
    if out.is_null() {
        return 0;
    }
    let o = std::slice::from_raw_parts_mut(out, CHORUS_Q_NEGOTIATE);
    o.fill(0.0);
    let off = modules::chorus_quad::sep_offsets(&p);
    o[..4].copy_from_slice(&off);
    let m = modules::chorus_quad::collision(&p);
    for a in 0..4 {
        o[4 + a * 4..8 + a * 4].copy_from_slice(&m[a]);
    }
    let s = modules::chorus_quad::separated_sweep(&p, &off);
    for (k, (f, ph, centre)) in modules::chorus_quad::chorus_voices(&s).into_iter().take(4).enumerate() {
        o[20 + 3 * k] = f;
        o[21 + 3 * k] = ph;
        o[22 + 3 * k] = centre;
    }
    1
}

/// Floats of a Chorus render's report (`md_chorus_quad_render`).
pub const CHORUS_Q_REPORT: usize = 17 + 5 * modules::chorus_quad::MAX_VOICES as usize;

/// The Chorus after the Quad Chorus artifact over one or two channels (`n` samples) starting at
/// timeline sample `t0`. `total` must be `n + md_chorus_quad_tail(…)`; the outputs are stereo,
/// `total` long, and `wet_l`, `wet_r` (both or neither) receive what the Chorus adds. `beats`:
/// the tempo map's beat at every 64 samples from `t0` (may be empty when not synced).
/// `report`: mean delay ms ×4, Separate ms ×4, wet level dB, the mono fold-down after and before
/// Mono-safe (lows, mids, highs, overall dB, each), then per Choir voice (up to 24) pan, level,
/// formant bin, rank and base delay ms. `traces`: the clip's waveform and the four stems' (1200
/// columns each), the Doubler's delay and pitch (each `md_chorus_quad_trace_len(n, rate, 200)`),
/// the Choir voices' cents (voices × the length at 50), the Leslie's horn and drum angles and
/// speeds (each the length at 100). Returns 1, 0 when an input does not read, −2 past five
/// minutes at 48 kHz.
///
/// # Safety
/// `l` (and `r` unless null) must point to `n` f32; `params` to 90 f64; `shape` to `n_shape` f64;
/// `beats` to `n_beats` f64; `out_l`, `out_r` (and `wet_l`, `wet_r` unless null) to `total` f32;
/// `report` to `CHORUS_Q_REPORT` f64; `traces` to `n_traces` f32.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_chorus_quad_render(l: *const f32, r: *const f32, n: usize, rate: f64, t0: f64, params: *const f64, shape: *const f64, n_shape: usize, beats: *const f64, n_beats: usize, out_l: *mut f32, out_r: *mut f32, wet_l: *mut f32, wet_r: *mut f32, total: usize, report: *mut f64, traces: *mut f32, n_traces: usize) -> i32 {
    use modules::chorus_quad::{render, tail, trace_len, BEAT_HOP, CHO_TRACE_HZ, COLS, DBL_TRACE_HZ, LES_TRACE_HZ, MAX_SAMPLES, MAX_VOICES};
    if l.is_null() || out_l.is_null() || out_r.is_null() || report.is_null() || traces.is_null() || wet_l.is_null() != wet_r.is_null() || (n_beats > 0 && beats.is_null()) || !(8_000.0..=384_000.0).contains(&rate) || !(t0 >= 0.0 && t0.fract() == 0.0 && t0 < 9.0e15) {
        return 0;
    }
    let Some(p) = chorus_quad_params(params, shape, n_shape) else { return 0 };
    if n > MAX_SAMPLES {
        return -2;
    }
    if total != n + tail(&p, rate) {
        return 0;
    }
    let voices = p.cho.voices.clamp(2, MAX_VOICES) as usize;
    let (l2, l5, l1) = (trace_len(n, rate, DBL_TRACE_HZ), trace_len(n, rate, CHO_TRACE_HZ), trace_len(n, rate, LES_TRACE_HZ));
    if n_traces != 5 * COLS + 2 * l2 + voices * l5 + 4 * l1 {
        return 0;
    }
    // Nothing is written over what is read, or over another output.
    let mut outs = vec![(out_l as *const f32, total), (out_r as *const f32, total), (traces as *const f32, n_traces), (report as *const f32, 2 * CHORUS_Q_REPORT)];
    if !wet_l.is_null() {
        outs.push((wet_l as *const f32, total));
        outs.push((wet_r as *const f32, total));
    }
    let ins = [(l, n), (if r.is_null() { l } else { r }, n)];
    for (i, &o) in outs.iter().enumerate() {
        if ins.iter().any(|&x| overlaps(o, x)) || outs[i + 1..].iter().any(|&x| overlaps(o, x)) {
            return 0;
        }
    }
    let bt: &[f64] = if n_beats > 0 { std::slice::from_raw_parts(beats, n_beats) } else { &[] };
    if bt.iter().any(|b| !b.is_finite()) || (p.chr.sync_beats > 0.0 && p.pow[2] && bt.len() < total / BEAT_HOP + 1) {
        return 0;
    }
    let li = std::slice::from_raw_parts(l, n);
    let ri = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    let (ol, or, wet, rep) = render(li, ri, rate, t0 as u64, &p, bt, !wet_l.is_null());
    std::slice::from_raw_parts_mut(out_l, total).copy_from_slice(&ol);
    std::slice::from_raw_parts_mut(out_r, total).copy_from_slice(&or);
    if let Some((wl, wr)) = wet {
        std::slice::from_raw_parts_mut(wet_l, total).copy_from_slice(&wl);
        std::slice::from_raw_parts_mut(wet_r, total).copy_from_slice(&wr);
    }
    let o = std::slice::from_raw_parts_mut(report, CHORUS_Q_REPORT);
    o.fill(0.0);
    o[..4].copy_from_slice(&rep.mean_ms);
    o[4..8].copy_from_slice(&rep.sep);
    o[8] = rep.wet_db;
    o[9..13].copy_from_slice(&rep.mono);
    o[13..17].copy_from_slice(&rep.mono_pre);
    for (k, v) in rep.traces.voices.iter().enumerate().take(MAX_VOICES as usize) {
        o[17 + 5 * k..22 + 5 * k].copy_from_slice(v);
    }
    let t = std::slice::from_raw_parts_mut(traces, n_traces);
    t.fill(0.0);
    let mut at = 0;
    let mut put = |src: &[f32], len: usize| {
        let k = src.len().min(len);
        t[at..at + k].copy_from_slice(&src[..k]);
        at += len;
    };
    put(&rep.peaks_in, COLS);
    for e in 0..4 {
        put(&rep.peaks[e], COLS);
    }
    let tr = &rep.traces;
    put(&tr.dly, l2);
    put(&tr.pit, l2);
    for k in 0..voices {
        put(tr.cents.get(k).map_or(&[][..], |c| &c[..]), l5);
    }
    put(&tr.ang_h, l1);
    put(&tr.ang_d, l1);
    put(&tr.rps_h, l1);
    put(&tr.rps_d, l1);
    1
}

// ---- Saturation (live path, draft pp. 50–52). ----

/// Saturation's 9 settings (amount 0–100, color −100–100, balance −1–1, mix 0–1, output dB
/// −12–12, hardness 0–1, quality 0–3, auto-gain 0/1, calibration dBFS −24–0), or None.
unsafe fn sat_params(v: *const f64) -> Option<modules::saturation::Params> {
    if v.is_null() {
        return None;
    }
    let v = std::slice::from_raw_parts(v, 9);
    let ok = (0.0..=100.0).contains(&v[0]) && (-100.0..=100.0).contains(&v[1]) && (-1.0..=1.0).contains(&v[2]) && (0.0..=1.0).contains(&v[3]) && (-12.0..=12.0).contains(&v[4]) && (0.0..=1.0).contains(&v[5]) && (v[6] == 0.0 || v[6] == 1.0 || v[6] == 2.0 || v[6] == 3.0) && (v[7] == 0.0 || v[7] == 1.0) && (-24.0..=0.0).contains(&v[8]);
    ok.then(|| modules::saturation::Params { amount: v[0], color: v[1], balance: v[2], mix: v[3], out_db: v[4], hardness: v[5], quality: v[6] as u32, auto_gain: v[7] != 0.0, calibration_db: v[8] })
}

/// Set the Saturation in slot `i` from `params` (see `sat_params`). Returns 1, or 0 when a value
/// is out of range (nothing changes then).
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`; `params` must point to 9 f64.
#[no_mangle]
pub unsafe extern "C" fn md_chain_set_sat(c: *mut Chain, i: usize, bypass: u32, params: *const f64) -> i32 {
    let Some(p) = sat_params(params) else { return 0 };
    if let Some(c) = c.as_mut() {
        c.set_sat(i, p, bypass != 0);
    }
    1
}

/// Samples the chain's output is late by (Saturation's oversampling filters).
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_latency(c: *const Chain) -> usize {
    c.as_ref().map_or(0, |c| c.latency())
}

/// Samples Saturation is late by at quality 0–3.
#[no_mangle]
pub extern "C" fn md_sat_latency(quality: u32) -> usize {
    if quality > 3 { 0 } else { modules::saturation::latency(quality) }
}

/// What Saturation's settings resolve to, for its window: `out` gets 6 values (drive, offset,
/// gain at rest, auto-gain, distortion as a ratio, even share), then harmonics 1 to 16 of the
/// −12 dBFS reference sine at the output (amplitudes), then `points` values of the static curve,
/// input −1 to 1 to output. Returns 1, or 0 when a value is out of range.
///
/// # Safety
/// `params` must point to 9 f64 and `out` to `22 + points` f64.
#[no_mangle]
pub unsafe extern "C" fn md_sat_view(params: *const f64, rate: f64, points: usize, out: *mut f64) -> i32 {
    use modules::saturation::{analyse, resolve, shape};
    let Some(p) = sat_params(params) else { return 0 };
    if out.is_null() || !(8_000.0..=384_000.0).contains(&rate) || !(2..=4096).contains(&points) {
        return 0;
    }
    let r = resolve(&p, rate);
    let o = std::slice::from_raw_parts_mut(out, 22 + points);
    let comp = if p.auto_gain { r.comp } else { 1.0 };
    let trim = libm::pow(10.0, p.out_db / 20.0);
    o[..6].copy_from_slice(&[r.d, r.b, r.g0, comp, r.thd, r.even]);
    let (hs, _, _) = analyse(r.d, r.b, p.hardness);
    for j in 1..=16 {
        o[5 + j] = hs[j] * comp * trim * p.mix;
    }
    let cal = modules::saturation::A0 / libm::pow(10.0, p.calibration_db / 20.0);
    let off = shape(r.d * r.b, p.hardness);
    for k in 0..points {
        let x = -1.0 + 2.0 * k as f64 / (points - 1) as f64;
        let wet = (shape(r.d * (x * cal + r.b), p.hardness) - off) / cal * comp;
        o[22 + k] = trim * ((1.0 - p.mix) * x + p.mix * wet);
    }
    1
}

// ---- Reverb, the Hall engine (rendered path, draft pp. 63–67). ----

fn hall(decay_s: f64, density: f64, predelay_ms: f64, mix: f64, seed: u64) -> modules::reverb::Hall {
    modules::reverb::Hall { decay_s, density, predelay_ms, mix, seed }
}

/// Samples the tail adds after the input.
#[no_mangle]
pub extern "C" fn md_reverb_tail(decay_s: f64, predelay_ms: f64, rate: f64) -> f64 {
    modules::reverb::tail_len(&hall(decay_s, 0.0, predelay_ms, 1.0, 0), rate) as f64
}

/// Render the Hall over `in_l[..n_in]` (and `in_r` unless null) into `out_l[..n_out]` (and
/// `out_r` unless null). Returns `MD_OK`, or 2 when `n_out` is not the input plus the tail
/// (nothing written).
///
/// # Safety
/// The pointers must point to that many f32 samples from `md_alloc`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_reverb_render(
    in_l: *const f32,
    in_r: *const f32,
    n_in: usize,
    out_l: *mut f32,
    out_r: *mut f32,
    n_out: usize,
    rate: f64,
    decay_s: f64,
    density: f64,
    predelay_ms: f64,
    mix: f64,
    seed: u64,
) -> i32 {
    if in_l.is_null() || out_l.is_null() || n_in == 0 {
        return 2;
    }
    let h = hall(decay_s, density, predelay_ms, mix, seed);
    let il = std::slice::from_raw_parts(in_l, n_in);
    let ir = if in_r.is_null() { None } else { Some(std::slice::from_raw_parts(in_r, n_in)) };
    let ol = std::slice::from_raw_parts_mut(out_l, n_out);
    let or = if out_r.is_null() { None } else { Some(std::slice::from_raw_parts_mut(out_r, n_out)) };
    if modules::reverb::render(&h, rate, il, ir, ol, or) { MD_OK } else { 2 }
}

// ---- Saturation's loudness match on a rendered clip (chat pp. 24–25). ----

/// Make `out` as loud as `in` (n samples each; the right channels null for mono, both or
/// neither; `out` separate from `in`): every short-term window, or the whole clip when `whole`
/// is 1. Returns `MD_OK`, or 2 when the pointers do not fit.
///
/// # Safety
/// The pointers must point to `n` f32 samples from `md_alloc`.
#[no_mangle]
pub unsafe extern "C" fn md_loud_match(in_l: *const f32, in_r: *const f32, out_l: *mut f32, out_r: *mut f32, n: usize, rate: f64, whole: i32) -> i32 {
    if in_l.is_null() || out_l.is_null() || in_r.is_null() != out_r.is_null() || !(8_000.0..=384_000.0).contains(&rate) || core::ptr::eq(in_l, out_l) || (!in_r.is_null() && core::ptr::eq(in_r, out_r)) {
        return 2;
    }
    let il = std::slice::from_raw_parts(in_l, n);
    let ol = std::slice::from_raw_parts_mut(out_l, n);
    if in_r.is_null() {
        modules::loudmatch::match_loudness(&[il], &mut [ol], rate, whole == 1);
    } else {
        let ir = std::slice::from_raw_parts(in_r, n);
        let or = std::slice::from_raw_parts_mut(out_r, n);
        modules::loudmatch::match_loudness(&[il, ir], &mut [ol, or], rate, whole == 1);
    }
    MD_OK
}

/// The loudness line's block, 100 ms at `rate` in whole samples, or 0 for a rate no project has.
#[no_mangle]
pub extern "C" fn md_loudness_block(rate: f64) -> usize {
    if (8_000.0..=384_000.0).contains(&rate) { modules::loudmatch::block_len(rate) } else { 0 }
}

/// The Saturator demo's loudness line (its `loud`): short-term loudness (3 s windows) per 100 ms
/// block and the gated integrated loudness of one or two channels (`r` null for one), BS.1770
/// with the channels' powers summed. Writes up to `cap` blocks to `st` in LUFS (−200 for
/// silence) and the integrated loudness to `int` (−200 when there is none), and returns how many
/// blocks there are; 0 when the pointers do not fit or overlap. Analysis for the window, never
/// the render path.
///
/// # Safety
/// `l` and `r` must point to `n` f32 samples, `st` to `cap` f32 samples and `int` to one f64,
/// all from `md_alloc` and `md_alloc_f64`.
#[no_mangle]
pub unsafe extern "C" fn md_loudness_series(l: *const f32, r: *const f32, n: usize, rate: f64, st: *mut f32, cap: usize, int: *mut f64) -> usize {
    if l.is_null() || st.is_null() || int.is_null() || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    // What is written must not overlap what is read, or the measure reads its own output. Byte
    // counts that would not fit in the address space are refused, never wrapped.
    let (Some(sb), Some(nb)) = (cap.checked_mul(4), n.checked_mul(4)) else {
        return 0;
    };
    let span = |p: usize, bytes: usize| (p, p.saturating_add(bytes));
    let over = |a: (usize, usize), b: (usize, usize)| a.0 < b.1 && b.0 < a.1;
    let w = [span(st as usize, sb), span(int as usize, 8)];
    let mut rd = vec![span(l as usize, nb)];
    if !r.is_null() {
        rd.push(span(r as usize, nb));
    }
    if over(w[0], w[1]) || w.iter().any(|a| rd.iter().any(|b| over(*a, *b))) {
        return 0;
    }
    let a = std::slice::from_raw_parts(l, n);
    let m = if r.is_null() { modules::loudmatch::measure(&[a], rate) } else { modules::loudmatch::measure(&[a, std::slice::from_raw_parts(r, n)], rate) };
    let out = std::slice::from_raw_parts_mut(st, cap);
    for (o, v) in out.iter_mut().zip(m.st.iter()) {
        *o = if v.is_finite() { *v as f32 } else { -200.0 };
    }
    *int = if m.int.is_finite() { m.int } else { -200.0 };
    m.st.len()
}

// ---- Reverb, the four engines (rendered path, chat pp. 55–63). ----

/// Make the blended response from `modules::quad::PARAMS` numbers (order in
/// `modules::quad::from_params`). Null when the numbers do not read; free with `md_quad_free`.
///
/// # Safety
/// `params` must point to `n` f64 values.
#[no_mangle]
pub unsafe extern "C" fn md_quad_prepare(params: *const f64, n: usize, seed: u64, rate: f64) -> *mut modules::quad::Prepared {
    // A project's rates, 8 to 384 kHz: the responses are sized from the rate, and one that is not
    // finite would ask for more memory than there is.
    if params.is_null() || !(8_000.0..=384_000.0).contains(&rate) {
        return core::ptr::null_mut();
    }
    match modules::quad::from_params(std::slice::from_raw_parts(params, n), seed) {
        Some(q) => Box::into_raw(Box::new(modules::quad::prepare(&q, rate))),
        None => core::ptr::null_mut(),
    }
}

/// Samples the prepared reverb adds after its input.
///
/// # Safety
/// `h` must come from `md_quad_prepare` and not be freed.
#[no_mangle]
pub unsafe extern "C" fn md_quad_tail(h: *const modules::quad::Prepared) -> f64 {
    if h.is_null() { 0.0 } else { (*h).tail as f64 }
}

/// Render through the prepared reverb, as `md_reverb_render`. Returns `MD_OK`, or 2 when the
/// lengths do not fit (nothing written).
///
/// # Safety
/// `h` from `md_quad_prepare`; the pointers to that many f32 samples from `md_alloc`.
#[no_mangle]
pub unsafe extern "C" fn md_quad_render(
    h: *const modules::quad::Prepared,
    in_l: *const f32,
    in_r: *const f32,
    n_in: usize,
    out_l: *mut f32,
    out_r: *mut f32,
    n_out: usize,
) -> i32 {
    if h.is_null() || in_l.is_null() || out_l.is_null() || n_in == 0 {
        return 2;
    }
    let il = std::slice::from_raw_parts(in_l, n_in);
    let ir = if in_r.is_null() { None } else { Some(std::slice::from_raw_parts(in_r, n_in)) };
    let ol = std::slice::from_raw_parts_mut(out_l, n_out);
    let or = if out_r.is_null() { None } else { Some(std::slice::from_raw_parts_mut(out_r, n_out)) };
    if modules::quad::render_prepared(&*h, il, ir, ol, or) { MD_OK } else { 2 }
}

/// # Safety
/// `h` from `md_quad_prepare`, freed once.
#[no_mangle]
pub unsafe extern "C" fn md_quad_free(h: *mut modules::quad::Prepared) {
    if !h.is_null() {
        drop(Box::from_raw(h));
    }
}

// ---- Reverb after the owner's Quad Reverb artifact (owner's notes, 2026-12-10). ----

/// One engine's response, kept with what it was made from, so that a blend takes only the
/// engine, rate and settings it was made for.
pub struct ReverbQuadIr {
    ir: modules::reverb_quad::Ir,
    e: usize,
    rate: f64,
    key: Vec<f64>,
}

/// The numbers engine `e`'s response depends on: its own section and the two macros.
fn reverb_quad_key(v: &[f64], e: usize) -> Vec<f64> {
    use modules::reverb_quad::{HALL_AT, MACROS_AT, PLATE_AT, ROOM_AT, SPACE_AT};
    let at = [ROOM_AT, HALL_AT, PLATE_AT, SPACE_AT][e].clone();
    let mut k = v[at].to_vec();
    k.extend_from_slice(&v[MACROS_AT]);
    k
}

/// Read `modules::reverb_quad::PARAMS` numbers (order in `modules::reverb_quad::from_params`).
unsafe fn reverb_quad_params<'a>(params: *const f64, n: usize) -> Option<(&'a [f64], modules::reverb_quad::Params)> {
    if params.is_null() || n != modules::reverb_quad::PARAMS {
        return None;
    }
    let v = std::slice::from_raw_parts(params, n);
    modules::reverb_quad::from_params(v).map(|p| (v, p))
}

/// Make engine `e`'s response (0 Room, 1 Hall, 2 Plate, 3 Space) from the settings. A Space
/// made from a file takes the file's two sides, `file_n` samples each at the rate (only the
/// first 12 s are used); otherwise they may be null. Null when anything does not read; free
/// with `md_reverb_quad_ir_free`.
///
/// # Safety
/// `params` to `n` f64; `file_l` and `file_r` null or to `file_n` f32 each.
#[no_mangle]
pub unsafe extern "C" fn md_reverb_quad_ir(e: u32, params: *const f64, n: usize, rate: f64, file_l: *const f32, file_r: *const f32, file_n: usize) -> *mut ReverbQuadIr {
    // A project's rates, 8 to 384 kHz: the responses are sized from the rate.
    if e > 3 || !(8_000.0..=384_000.0).contains(&rate) || file_l.is_null() != file_r.is_null() {
        return core::ptr::null_mut();
    }
    let Some((v, p)) = reverb_quad_params(params, n) else { return core::ptr::null_mut() };
    let file = if file_l.is_null() || file_n == 0 { None } else { Some((std::slice::from_raw_parts(file_l, file_n), std::slice::from_raw_parts(file_r, file_n))) };
    let e = e as usize;
    match modules::reverb_quad::engine_ir(&p, e, rate, file) {
        Some(ir) => Box::into_raw(Box::new(ReverbQuadIr { ir, e, rate, key: reverb_quad_key(v, e) })),
        None => core::ptr::null_mut(),
    }
}

/// # Safety
/// `h` from `md_reverb_quad_ir`, freed once.
#[no_mangle]
pub unsafe extern "C" fn md_reverb_quad_ir_free(h: *mut ReverbQuadIr) {
    if !h.is_null() {
        drop(Box::from_raw(h));
    }
}

/// Negotiate the four engines' responses and blend them (`modules::reverb_quad::prepare`). Each
/// response must be its engine's, at `rate`, made from these settings. Null when anything does
/// not read or does not belong; free with `md_reverb_quad_free`.
///
/// # Safety
/// The four handles from `md_reverb_quad_ir`, not freed; `params` to `n` f64.
#[no_mangle]
pub unsafe extern "C" fn md_reverb_quad_prepare(room: *const ReverbQuadIr, hall: *const ReverbQuadIr, plate: *const ReverbQuadIr, space: *const ReverbQuadIr, params: *const f64, n: usize, rate: f64) -> *mut modules::reverb_quad::Prepared {
    let Some((v, p)) = reverb_quad_params(params, n) else { return core::ptr::null_mut() };
    let hs = [room, hall, plate, space];
    for (e, &h) in hs.iter().enumerate() {
        if h.is_null() {
            return core::ptr::null_mut();
        }
        let made: &ReverbQuadIr = &*h;
        if made.e != e || made.rate != rate || made.key != reverb_quad_key(v, e) {
            return core::ptr::null_mut();
        }
    }
    let irs = [&(*room).ir, &(*hall).ir, &(*plate).ir, &(*space).ir];
    Box::into_raw(Box::new(modules::reverb_quad::prepare(&p, irs, rate, &v[..modules::reverb_quad::IR_PARAMS])))
}

/// The settings, read, when their response is `h`'s.
unsafe fn reverb_quad_for(h: *const modules::reverb_quad::Prepared, params: *const f64, n: usize) -> Option<modules::reverb_quad::Params> {
    let (v, p) = reverb_quad_params(params, n)?;
    if h.is_null() {
        return None;
    }
    let made: &modules::reverb_quad::Prepared = &*h;
    if made.key[..] != v[..modules::reverb_quad::IR_PARAMS] {
        return None;
    }
    Some(p)
}

/// Write the prepared blend's report (`modules::reverb_quad::report`, `REPORT` numbers): the
/// engines' agreement and the Impulse view's curves. Returns `MD_OK`, or 1 for a null handle.
///
/// # Safety
/// `h` from `md_reverb_quad_prepare`, not freed; `out` to `REPORT` f64.
#[no_mangle]
pub unsafe extern "C" fn md_reverb_quad_report(h: *const modules::reverb_quad::Prepared, out: *mut f64) -> i32 {
    if h.is_null() || out.is_null() {
        return 1;
    }
    std::slice::from_raw_parts_mut(out, modules::reverb_quad::REPORT).copy_from_slice(&modules::reverb_quad::report(&*h));
    MD_OK
}

/// Samples the reverb adds after its input at these settings; −1 when they do not read or are
/// not the ones `h` was made from.
///
/// # Safety
/// `h` from `md_reverb_quad_prepare`, not freed; `params` to `n` f64.
#[no_mangle]
pub unsafe extern "C" fn md_reverb_quad_tail(h: *const modules::reverb_quad::Prepared, params: *const f64, n: usize) -> f64 {
    match reverb_quad_for(h, params, n) {
        Some(p) => modules::reverb_quad::tail(&*h, &p.neg) as f64,
        None => -1.0,
    }
}

/// Render a stereo input through the prepared reverb at these settings: the outputs are the
/// input plus `md_reverb_quad_tail` long; `wet_l` and `wet_r`, both or neither, take the reverb
/// alone at its level in the mix. Returns `MD_OK`; 1 when the settings do not read or are not
/// `h`'s; 2 when the lengths do not fit or an output overlaps an input or another output
/// (nothing written).
///
/// # Safety
/// `h` from `md_reverb_quad_prepare`, not freed; `params` to `n` f64; the inputs to `n_in` f32
/// and the outputs to `n_out` f32, from `md_alloc`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_reverb_quad_render(h: *const modules::reverb_quad::Prepared, params: *const f64, n: usize, in_l: *const f32, in_r: *const f32, n_in: usize, out_l: *mut f32, out_r: *mut f32, n_out: usize, wet_l: *mut f32, wet_r: *mut f32) -> i32 {
    let Some(p) = reverb_quad_for(h, params, n) else { return 1 };
    if in_l.is_null() || in_r.is_null() || out_l.is_null() || out_r.is_null() || wet_l.is_null() != wet_r.is_null() || n_in == 0 {
        return 2;
    }
    let mut outs = vec![(out_l as *const f32, n_out), (out_r as *const f32, n_out)];
    if !wet_l.is_null() {
        outs.push((wet_l as *const f32, n_out));
        outs.push((wet_r as *const f32, n_out));
    }
    let ins = [(in_l, n_in), (in_r, n_in)];
    for (i, &o) in outs.iter().enumerate() {
        if ins.iter().any(|&x| overlaps(o, x)) || outs[i + 1..].iter().any(|&x| overlaps(o, x)) {
            return 2;
        }
    }
    let il = std::slice::from_raw_parts(in_l, n_in);
    let ir = std::slice::from_raw_parts(in_r, n_in);
    let ol = std::slice::from_raw_parts_mut(out_l, n_out);
    let or = std::slice::from_raw_parts_mut(out_r, n_out);
    let wet = if wet_l.is_null() { None } else { Some((std::slice::from_raw_parts_mut(wet_l, n_out), std::slice::from_raw_parts_mut(wet_r, n_out))) };
    match modules::reverb_quad::render(&*h, &p.neg, il, ir, ol, or, wet) {
        Ok(()) => MD_OK,
        Err(modules::reverb_quad::Refused::Lengths) => 2,
        Err(modules::reverb_quad::Refused::Memory) => 3,
    }
}

/// The Reverb window's stage over `span` samples at `rate`: how many columns
/// (`modules::reverb_quad::stage_grid`), 0 for a rate the engine does not take.
#[no_mangle]
pub extern "C" fn md_reverb_quad_stage_cols(span: usize, rate: f64) -> usize {
    if !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    modules::reverb_quad::stage_grid(span, rate).0
}

/// The samples from one of the stage's columns to the next, 0 for a rate the engine does not take.
#[no_mangle]
pub extern "C" fn md_reverb_quad_stage_step(span: usize, rate: f64) -> usize {
    if !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    modules::reverb_quad::stage_grid(span, rate).1
}

/// The Reverb window's stage (`modules::reverb_quad::stage`, display only): the input's band
/// powers and each engine's reverb, column by column over `span` samples, `5 × cols ×
/// STAGE_BANDS` f32 into `out` (cols from `md_reverb_quad_stage_cols` at `h`'s rate). Returns
/// `MD_OK`; 1 for a null handle; 2 when the lengths do not fit or `out` overlaps an input
/// (nothing written).
///
/// # Safety
/// `h` from `md_reverb_quad_prepare`, not freed; the inputs to `n_in` f32 and `out` to `n_out`
/// f32, from `md_alloc`.
#[no_mangle]
pub unsafe extern "C" fn md_reverb_quad_stage(h: *const modules::reverb_quad::Prepared, in_l: *const f32, in_r: *const f32, n_in: usize, span: usize, out: *mut f32, n_out: usize) -> i32 {
    if h.is_null() {
        return 1;
    }
    if in_l.is_null() || in_r.is_null() || out.is_null() || n_in == 0 || span == 0 {
        return 2;
    }
    let pr: &modules::reverb_quad::Prepared = &*h;
    let (cols, _) = modules::reverb_quad::stage_grid(span, pr.fs);
    if n_out != 5 * cols * modules::reverb_quad::STAGE_BANDS {
        return 2;
    }
    if overlaps((out as *const f32, n_out), (in_l, n_in)) || overlaps((out as *const f32, n_out), (in_r, n_in)) {
        return 2;
    }
    let il = std::slice::from_raw_parts(in_l, n_in);
    let ir = std::slice::from_raw_parts(in_r, n_in);
    let o = std::slice::from_raw_parts_mut(out, n_out);
    if modules::reverb_quad::stage(pr, il, ir, span, o) {
        MD_OK
    } else {
        2
    }
}

/// The Space view's picture of its captured response (`modules::reverb_quad::space_peaks`):
/// `SPACE_PEAKS` f64 into `out`; returns its length in seconds, or −1 when the space, the rate or
/// the file does not read. A library space is 0 to 4; a file (5) takes its two sides, `file_n`
/// samples each at the rate.
///
/// # Safety
/// `out` to `SPACE_PEAKS` f64; `file_l` and `file_r` null or to `file_n` f32 each.
#[no_mangle]
pub unsafe extern "C" fn md_reverb_quad_space_peaks(lib: u32, rate: f64, file_l: *const f32, file_r: *const f32, file_n: usize, out: *mut f64) -> f64 {
    if out.is_null() || !(8_000.0..=384_000.0).contains(&rate) || file_l.is_null() != file_r.is_null() {
        return -1.0;
    }
    // The picture is written while the file is read: they must not share memory.
    let o_span = (out as *const f32, 2 * modules::reverb_quad::SPACE_PEAKS);
    if !file_l.is_null() && file_n > 0 && (overlaps(o_span, (file_l, file_n)) || overlaps(o_span, (file_r, file_n))) {
        return -1.0;
    }
    let file = if file_l.is_null() || file_n == 0 { None } else { Some((std::slice::from_raw_parts(file_l, file_n), std::slice::from_raw_parts(file_r, file_n))) };
    let o = std::slice::from_raw_parts_mut(out, modules::reverb_quad::SPACE_PEAKS);
    match modules::reverb_quad::space_peaks(lib as usize, rate, file, o) {
        Some(s) => s,
        None => -1.0,
    }
}

/// # Safety
/// `h` from `md_reverb_quad_prepare`, freed once.
#[no_mangle]
pub unsafe extern "C" fn md_reverb_quad_free(h: *mut modules::reverb_quad::Prepared) {
    if !h.is_null() {
        drop(Box::from_raw(h));
    }
}

/// dB to a gain multiplier in the engine's own maths (engine rule 4); −80 dB and below is off.
#[no_mangle]
pub extern "C" fn md_db_to_gain(db: f64) -> f64 {
    if db <= -80.0 { 0.0 } else { libm::pow(10.0, db / 20.0) }
}

/// Allocate `len` f64 values, zeroed (lane points). Free once with `md_free_f64`.
#[no_mangle]
pub extern "C" fn md_alloc_f64(len: usize) -> *mut f64 {
    let mut v = vec![0f64; len];
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr` and `len` must come from one `md_alloc_f64` call and be freed once.
#[no_mangle]
pub unsafe extern "C" fn md_free_f64(ptr: *mut f64, len: usize) {
    drop(Vec::from_raw_parts(ptr, len, len));
}

/// Apply a fader lane to `l[..n]` (and `r` unless null), where sample 0 is timeline sample
/// `from`. `pts` holds `count` pairs (time in samples, dB), sorted by time: straight lines in dB
/// between points, flat beyond the ends; −80 dB and below is off.
///
/// # Safety
/// `l` (and `r`) must point to `n` f32 samples; `pts` to `2 × count` f64 values.
#[no_mangle]
pub unsafe extern "C" fn md_gain_lane(l: *mut f32, r: *mut f32, n: usize, from: f64, pts: *const f64, count: usize) {
    if l.is_null() || pts.is_null() || count == 0 || n == 0 {
        return;
    }
    let l = std::slice::from_raw_parts_mut(l, n);
    let mut r = if r.is_null() { None } else { Some(std::slice::from_raw_parts_mut(r, n)) };
    let p = std::slice::from_raw_parts(pts, count * 2);
    let mut k = 0usize; // the first point at or after the sample
    for i in 0..n {
        let t = from + i as f64;
        while k < count && p[k * 2] < t {
            k += 1;
        }
        let db = if k == 0 {
            p[1]
        } else if k == count {
            p[count * 2 - 1]
        } else {
            let (a, da, b, dbb) = (p[k * 2 - 2], p[k * 2 - 1], p[k * 2], p[k * 2 + 1]);
            if b > a { da + (dbb - da) * (t - a) / (b - a) } else { dbb }
        };
        let g = md_db_to_gain(db);
        l[i] = (l[i] as f64 * g) as f32;
        if let Some(rr) = r.as_deref_mut() {
            rr[i] = (rr[i] as f64 * g) as f32;
        }
    }
}

// ---- Export (draft p. 3): PCM with dither, loudness and true peak for the range. ----

/// Allocate `len` bytes, zeroed. Free once with `md_free_bytes`.
#[no_mangle]
pub extern "C" fn md_alloc_bytes(len: usize) -> *mut u8 {
    let mut v = vec![0u8; len];
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr` and `len` must come from one `md_alloc_bytes` call and be freed once.
#[no_mangle]
pub unsafe extern "C" fn md_free_bytes(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, len, len));
}

/// Interleaved little-endian PCM of `bits` (16 or 24), dithered with `seed`. Returns `MD_OK`,
/// or 2 when the sizes or the bit depth do not fit (nothing written).
///
/// # Safety
/// `l` and `r` must point to `n` f32 samples, `out` to `n × 2 × bits / 8` bytes.
#[no_mangle]
pub unsafe extern "C" fn md_pcm(l: *const f32, r: *const f32, n: usize, bits: u32, seed: u64, out: *mut u8, out_len: usize) -> i32 {
    // A null right channel writes one channel (a mono file).
    if l.is_null() || out.is_null() || n == 0 {
        return 2;
    }
    let ok = dsp_core::pcm::write_pcm(
        std::slice::from_raw_parts(l, n),
        if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) },
        bits,
        seed,
        std::slice::from_raw_parts_mut(out, out_len),
    );
    if ok { MD_OK } else { 2 }
}

/// Gated integrated loudness of a stereo range, in LUFS (−200 when silent or too short).
///
/// # Safety
/// `l` and `r` must point to `n` f32 samples.
#[no_mangle]
pub unsafe extern "C" fn md_integrated_loudness(l: *const f32, r: *const f32, n: usize, rate: f64) -> f64 {
    if l.is_null() || n == 0 {
        return -200.0;
    }
    // A null right channel measures one channel (a mono unit, p. 34).
    let r = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    let mut scratch = vec![0f64; dsp_core::loudness::blocks(n, rate)];
    dsp_core::loudness::integrated(std::slice::from_raw_parts(l, n), r, rate, &mut scratch)
}

/// True peak of one channel in dBTP (−200 when silent).
///
/// # Safety
/// `ch` must point to `n` f32 samples.
#[no_mangle]
pub unsafe extern "C" fn md_true_peak(ch: *const f32, n: usize) -> f64 {
    if ch.is_null() || n == 0 {
        return -200.0;
    }
    dsp_core::loudness::true_peak(std::slice::from_raw_parts(ch, n))
}

/// Sample peak of the mono sum in dBFS (Normalize peak, p. 34); `r` may be null for one channel.
///
/// # Safety
/// `l` (and `r` when not null) must point to `n` f32 samples.
#[no_mangle]
pub unsafe extern "C" fn md_mono_peak(l: *const f32, r: *const f32, n: usize) -> f64 {
    if l.is_null() || n == 0 {
        return -200.0;
    }
    let r = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    dsp_core::loudness::mono_peak(std::slice::from_raw_parts(l, n), r)
}

/// The punch-in trigger over a mono sum: writes start and end into `out[0..2]` and returns 1,
/// or returns 0 when nothing came in louder than the threshold.
///
/// # Safety
/// `mono` must point to `n` f32 samples, `out` to two f64 values.
#[no_mangle]
pub unsafe extern "C" fn md_punch_window(l: *const f32, r: *const f32, n: usize, rate: f64, pre_end: f64, out: *mut f64) -> u32 {
    if l.is_null() || out.is_null() || n == 0 {
        return 0;
    }
    let right = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    match dsp_core::punch::punch_window(std::slice::from_raw_parts(l, n), right, rate, pre_end as usize) {
        Some((s, e)) => {
            *out = s as f64;
            *out.add(1) = e as f64;
            1
        }
        None => 0,
    }
}

/// Onsets of `n` samples (mono sum of `l` and optional `r`), written as (at, rise) pairs into
/// `out` up to `cap` pairs. Returns how many there are (which may exceed `cap`).
///
/// # Safety
/// `l` (and `r` when not null) must point to `n` f32 samples, `out` to `2 × cap` f64 values.
#[no_mangle]
pub unsafe extern "C" fn md_onsets(l: *const f32, r: *const f32, n: usize, rate: f64, min_rise_db: f64, out: *mut f64, cap: usize) -> usize {
    if l.is_null() || n == 0 {
        return 0;
    }
    let right = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    let found = dsp_core::onsets::onsets(std::slice::from_raw_parts(l, n), right, rate, min_rise_db);
    if !out.is_null() {
        for (k, o) in found.iter().take(cap).enumerate() {
            *out.add(2 * k) = o.at as f64;
            *out.add(2 * k + 1) = o.rise;
        }
    }
    found.len()
}

/// The gaps between notes (Quantize), as (start, end) pairs into `out` up to `cap` pairs.
/// Returns how many there are.
///
/// # Safety
/// As for `md_onsets`.
#[no_mangle]
pub unsafe extern "C" fn md_gaps(l: *const f32, r: *const f32, n: usize, rate: f64, out: *mut f64, cap: usize) -> usize {
    if l.is_null() || n == 0 {
        return 0;
    }
    let right = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    let found = dsp_core::onsets::gaps(std::slice::from_raw_parts(l, n), right, rate);
    if !out.is_null() {
        for (k, g) in found.iter().take(cap).enumerate() {
            *out.add(2 * k) = g.0 as f64;
            *out.add(2 * k + 1) = g.1 as f64;
        }
    }
    found.len()
}

/// Where the sound of `n` samples ends (Quantize).
///
/// # Safety
/// `l` (and `r` when not null) must point to `n` f32 samples.
#[no_mangle]
pub unsafe extern "C" fn md_audible_end(l: *const f32, r: *const f32, n: usize, rate: f64) -> f64 {
    if l.is_null() || n == 0 {
        return 0.0;
    }
    let right = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    dsp_core::onsets::audible_end(std::slice::from_raw_parts(l, n), right, rate) as f64
}

/// Follow the music (pp. 24–25) on `n` samples (mono sum of `l` and optional `r`), starting at
/// `bpm0`, with the grid's current beats (`hint_n` f64 sample times, or none) as a hint. Writes
/// into `out` (up to `cap` f64 values): swing, the counts of beats, confidences and doubts,
/// then the beats, the confidences and the doubtful indices, then the count of per-beat swings and
/// the swings (one per beat, read over the intervals around it). Returns how many values that is
/// (which may exceed `cap`, in which case nothing past `cap` is written), or 0 when the
/// channel has no hit to follow.
///
/// # Safety
/// `l` (and `r` when not null) must point to `n` f32 samples, `hint` (when not null) to `hint_n`
/// f64 values, `out` to `cap` f64 values.
#[no_mangle]
pub unsafe extern "C" fn md_follow(l: *const f32, r: *const f32, n: usize, rate: f64, bpm0: f64, hint: *const f64, hint_n: usize, out: *mut f64, cap: usize) -> usize {
    if l.is_null() || n == 0 {
        return 0;
    }
    let right = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    let hint = if hint.is_null() || hint_n == 0 { None } else { Some(std::slice::from_raw_parts(hint, hint_n)) };
    let Some(f) = dsp_core::follow::follow(std::slice::from_raw_parts(l, n), right, rate, bpm0, hint) else {
        return 0;
    };
    let mut v: Vec<f64> = Vec::with_capacity(5 + f.beats.len() + f.conf.len() + f.doubt.len() + f.swings.len());
    v.push(f.swing);
    v.push(f.beats.len() as f64);
    v.push(f.conf.len() as f64);
    v.push(f.doubt.len() as f64);
    v.extend(f.beats.iter().map(|&b| b as f64));
    v.extend(f.conf.iter().copied());
    v.extend(f.doubt.iter().map(|&d| d as f64));
    // Then the swing beat by beat, after its count.
    v.push(f.swings.len() as f64);
    v.extend(f.swings.iter().copied());
    if !out.is_null() {
        for (k, x) in v.iter().take(cap).enumerate() {
            *out.add(k) = *x;
        }
    }
    v.len()
}

/// Add the metronome click (p. 24) to both sides of a stereo mix of `n` samples, starting at
/// `at` (relative to the buffers; it may be negative when the burst began in an earlier block).
///
/// # Safety
/// `l` and `r` must point to `n` f32 samples from `md_alloc`.
#[no_mangle]
pub unsafe extern "C" fn md_add_click(l: *mut f32, r: *mut f32, n: usize, at: f64, accent: u32, rate: f64) {
    if n == 0 || l.is_null() || r.is_null() {
        return;
    }
    dsp_core::mix::add_click(std::slice::from_raw_parts_mut(l, n), Some(std::slice::from_raw_parts_mut(r, n)), at as i64, accent != 0, rate);
}

/// Sync's refinement (p. 27, step 5): compare the band's and the part's rhythm over the same
/// `n` samples, each on its mono sum (a null right channel means mono), and find the best lag
/// within `range` samples of `around`. Writes the shift (in samples, the part later when
/// positive), the score and the competing score into `out`. Returns 1, or 0 when there was
/// nothing to compare.
///
/// # Safety
/// `band_l`, `part_l` (and `band_r`, `part_r` when not null) must point to `n` f32 samples,
/// `out` to three f64 values.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_sync_refine(band_l: *const f32, band_r: *const f32, part_l: *const f32, part_r: *const f32, n: usize, rate: f64, around: f64, range: f64, out: *mut f64) -> u32 {
    if band_l.is_null() || part_l.is_null() || out.is_null() || n == 0 {
        return 0;
    }
    let side = |p: *const f32| if p.is_null() { None } else { Some(std::slice::from_raw_parts(p, n)) };
    match dsp_core::sync::refine((std::slice::from_raw_parts(band_l, n), side(band_r)), (std::slice::from_raw_parts(part_l, n), side(part_r)), rate, around, range) {
        Some(r) => {
            *out = r.shift;
            *out.add(1) = r.score;
            *out.add(2) = r.second;
            1
        }
        None => 0,
    }
}

/// # Safety
/// `l` must point to `n` f32 samples and `r`, when not null, too.
unsafe fn audio<'a>(l: *const f32, r: *const f32, n: usize) -> dsp_core::mxf::Audio<'a> {
    dsp_core::mxf::Audio { l: std::slice::from_raw_parts(l, n), r: if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) } }
}

/// Magic crossfade analysis (pp. 28–29): the chords of the first take around `a_centre` and the
/// second around `b_centre` (source samples), matched. Writes shared (0 or 1), cents, reference,
/// the counts of each side's partials, then each side's (frequency, magnitude) pairs into `out`
/// (up to `cap` values). Returns how many values that is.
///
/// # Safety
/// `a_l`/`b_l` (and `a_r`/`b_r` when not null) must point to `a_n`/`b_n` f32 samples, `out` to
/// `cap` f64 values.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_mxf_analyze(a_l: *const f32, a_r: *const f32, a_n: usize, a_centre: f64, b_l: *const f32, b_r: *const f32, b_n: usize, b_centre: f64, rate: f64, out: *mut f64, cap: usize) -> usize {
    if a_l.is_null() || b_l.is_null() || out.is_null() || a_n == 0 || b_n == 0 || !(rate > 0.0) {
        return 0;
    }
    let a = audio(a_l, a_r, a_n);
    let b = audio(b_l, b_r, b_n);
    let m = dsp_core::mxf::match_chords(dsp_core::mxf::chord(&a, a_centre as i64, rate), dsp_core::mxf::chord(&b, b_centre as i64, rate));
    let mut v = vec![if m.shared { 1.0 } else { 0.0 }, m.cents, m.reference, m.a.len() as f64, m.b.len() as f64];
    for p in m.a.iter().chain(m.b.iter()) {
        v.push(p.f);
        v.push(p.mag);
    }
    for (k, x) in v.iter().take(cap).enumerate() {
        *out.add(k) = *x;
    }
    v.len()
}

/// Magic crossfade render (p. 29): `n` samples into `out_l` (and `out_r` when not null). Steps
/// are bits: 1 pitch, 2 phase, 4 blend. Writes the second take's slide (whole samples) and the
/// coherence into `res`. Returns 1, or 0 when nothing was rendered.
///
/// # Safety
/// The inputs as for `md_mxf_analyze`; `out_l` (and `out_r`) must point to `n` f32 samples,
/// `res` to nine f64 values: shift, coherence, l0, l1, detune used, residual cents, phase error
/// in degrees, hit the cap (1 or 0) and locked (1 or 0; 0 when a note starts everywhere the lock
/// region could go and nothing was rendered).
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_mxf_render(a_l: *const f32, a_r: *const f32, a_n: usize, a_at: f64, b_l: *const f32, b_r: *const f32, b_n: usize, b_at: f64, detune: f64, cap: f64, steps: u32, join: f64, reference: f64, rate: f64, gain_a: f64, gain_b: f64, out_l: *mut f32, out_r: *mut f32, n: usize, res: *mut f64) -> u32 {
    if a_l.is_null() || b_l.is_null() || out_l.is_null() || res.is_null() || a_n == 0 || b_n == 0 || n < 2 || !detune.is_finite() || !(cap >= 0.0) || !(rate > 0.0) || !reference.is_finite() {
        return 0;
    }
    let a = audio(a_l, a_r, a_n);
    let b = audio(b_l, b_r, b_n);
    let steps = dsp_core::mxf::Steps { pitch: steps & 1 != 0, phase: steps & 2 != 0, blend: steps & 4 != 0 };
    let l = std::slice::from_raw_parts_mut(out_l, n);
    let r = if out_r.is_null() { None } else { Some(std::slice::from_raw_parts_mut(out_r, n)) };
    let got = match r {
        Some(r) => dsp_core::mxf::render(&a, a_at as i64, &b, b_at as i64, detune, cap as i64, steps, join as usize, reference, rate, (gain_a, gain_b), &mut [l, r]),
        None => dsp_core::mxf::render(&a, a_at as i64, &b, b_at as i64, detune, cap as i64, steps, join as usize, reference, rate, (gain_a, gain_b), &mut [l]),
    };
    let v = [got.shift as f64, got.coherence, got.l0 as f64, got.l1 as f64, got.detune, got.residual_cents, got.phase_deg, if got.hit_cap { 1.0 } else { 0.0 }, if got.locked { 1.0 } else { 0.0 }];
    for (i, x) in v.iter().enumerate() {
        *res.add(i) = *x;
    }
    1
}

/// Noise editor render (pp. 40–42; after the owner's Spectrogram Noise Editor artifact): `n`
/// samples of `in_l` (and `in_r` when not null) into the outputs. `areas` holds `count` areas of
/// five values: kind (1 noise sample, 0 treat area), from and to (samples of the input), low and
/// high (Hz). Writes six values to `stats`: the noise inside the samples after versus before (dB;
/// NaN when there is nothing to measure), cover, frames, the overall level change (dB), modelled
/// (1 or 0) and the peak of what was taken out. With `rows` above 0, the model as `rows` display
/// rows from `fmin` to `fmax` into `row_val` (dB), `row_meas` and `row_cover` (1 or 0); zeros when
/// nothing was learnt. Returns 1; 0 when the arguments are not usable or what is written shares
/// memory with anything else it reads or writes (nothing is written); −3 when the render's memory
/// cannot be had (the outputs may then hold part of the input and the rows zeros or part of a
/// model, and are thrown away; the stats are not written).
///
/// # Safety
/// The inputs and outputs must point to `n` f32 samples each (the right ones may be null, both
/// or neither), `areas` to `5 × count` f64 values, `stats` to six, and with `rows` above 0
/// `row_val` to `rows` f32 values and `row_meas` and `row_cover` to `rows` bytes each.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_noise_render(in_l: *const f32, in_r: *const f32, n: usize, rate: f64, areas: *const f64, count: usize, reduction: f64, sensitivity: f64, smoothing: f64, linked: u32, extend: f64, edge_ms: f64, edge_st: f64, out_l: *mut f32, out_r: *mut f32, stats: *mut f64, rows: usize, fmin: f64, fmax: f64, row_val: *mut f32, row_meas: *mut u8, row_cover: *mut u8) -> i32 {
    // `count` is not capped (a recipe that rendered before still renders); only a count whose
    // areas could not fit in memory at all is refused.
    if in_l.is_null() || out_l.is_null() || stats.is_null() || n == 0 || !(rate > 0.0) || (count > 0 && areas.is_null()) || in_r.is_null() != out_r.is_null() || count.checked_mul(10).is_none() {
        return 0;
    }
    if rows > 0 && (row_val.is_null() || row_meas.is_null() || row_cover.is_null() || rows > 4096 || !(fmin > 0.0) || !(fmax > fmin) || !fmax.is_finite()) {
        return 0;
    }
    let ok = |v: f64| v.is_finite();
    if ![reduction, sensitivity, smoothing, extend, edge_ms, edge_st].iter().all(|&v| ok(v)) || smoothing <= 0.0 {
        return 0;
    }
    // What is written must share memory with nothing else it reads or writes (an unused one is
    // null and empty, which meets nothing).
    let none = (std::ptr::null::<f32>(), 0);
    let (rv, rm, rc) = if rows > 0 { ((row_val as *const f32, rows), (row_meas as *const f32, rows.div_ceil(4)), (row_cover as *const f32, rows.div_ceil(4))) } else { (none, none, none) };
    let outs = [(out_l as *const f32, n), (stats as *const f32, 12), if out_r.is_null() { none } else { (out_r as *const f32, n) }, rv, rm, rc];
    let ins = [(in_l, n), (in_r, if in_r.is_null() { 0 } else { n }), (areas as *const f32, count * 10)];
    for (i, &o) in outs.iter().enumerate() {
        if ins.iter().any(|&x| overlaps(o, x)) || outs[i + 1..].iter().any(|&x| overlaps(o, x)) {
            return 0;
        }
    }
    let raw = if count > 0 { std::slice::from_raw_parts(areas, count * 5) } else { &[] };
    let mut list: Vec<modules::noise::Area> = Vec::new();
    if list.try_reserve_exact(count).is_err() {
        return -3;
    }
    list.extend(raw.chunks(5).filter(|a| a.iter().all(|v| v.is_finite()) && a[3] > 0.0 && a[4] > a[3]).map(|a| modules::noise::Area { noise: a[0] != 0.0, from: a[1], to: a[2], low: a[3], high: a[4] }));
    let p = modules::noise::Params { reduction_db: reduction, sensitivity_db: sensitivity, smoothing_ms: smoothing, linked: linked != 0, extend, edge_ms, edge_st };
    let l = std::slice::from_raw_parts(in_l, n);
    let r = if in_r.is_null() { None } else { Some(std::slice::from_raw_parts(in_r, n)) };
    let ol = std::slice::from_raw_parts_mut(out_l, n);
    let or = if out_r.is_null() { None } else { Some(std::slice::from_raw_parts_mut(out_r, n)) };
    let model = if rows > 0 {
        let val = std::slice::from_raw_parts_mut(row_val, rows);
        let meas = std::slice::from_raw_parts_mut(row_meas, rows);
        let cover = std::slice::from_raw_parts_mut(row_cover, rows);
        val.fill(0.0);
        meas.fill(0);
        cover.fill(0);
        Some(modules::noise::ModelRows { fmin, fmax, val, meas, cover })
    } else {
        None
    };
    let Some(st) = modules::noise::render(l, r, rate, &list, &p, ol, or, model) else {
        return -3;
    };
    let s = std::slice::from_raw_parts_mut(stats, 6);
    s.copy_from_slice(&[st.noise_db, st.cover, st.frames, st.level_db, if st.modelled { 1.0 } else { 0.0 }, st.removed_peak]);
    1
}

/// The Noise editor's three pictures of a render (the artifact's): the input `x`, the output `y`
/// and what was taken out (`x − y`), each `cols × rows` bytes, row 0 the lowest on a log axis
/// from `fmin` to `fmax`, −120..0 dB re a full-scale sine as 0..255. The right channels may be
/// null (mono: both null). Returns 1; 0 when the arguments are not usable or a picture shares
/// memory with anything else (nothing is written); −3 when the memory cannot be had.
///
/// # Safety
/// The channels must point to `n` f32 samples each and the pictures to `cols × rows` bytes each.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_noise_pictures(xl: *const f32, xr: *const f32, yl: *const f32, yr: *const f32, n: usize, rate: f64, cols: usize, rows: usize, fmin: f64, fmax: f64, px: *mut u8, py: *mut u8, pr: *mut u8) -> i32 {
    if xl.is_null() || yl.is_null() || xr.is_null() != yr.is_null() || px.is_null() || py.is_null() || pr.is_null() || n < 2 || cols == 0 || rows == 0 || cols > 8192 || rows > 4096 || !(rate > 0.0) || !(fmin > 0.0) || !(fmax > fmin) || !fmax.is_finite() {
        return 0;
    }
    let len = cols * rows;
    let outs = [(px as *const f32, len.div_ceil(4)), (py as *const f32, len.div_ceil(4)), (pr as *const f32, len.div_ceil(4))];
    let ins = [(xl, n), (xr, if xr.is_null() { 0 } else { n }), (yl, n), (yr, if yr.is_null() { 0 } else { n })];
    for (i, &o) in outs.iter().enumerate() {
        if ins.iter().any(|&x| overlaps(o, x)) || outs[i + 1..].iter().any(|&x| overlaps(o, x)) {
            return 0;
        }
    }
    let a = std::slice::from_raw_parts(xl, n);
    let b = if xr.is_null() { a } else { std::slice::from_raw_parts(xr, n) };
    let c = std::slice::from_raw_parts(yl, n);
    let d = if yr.is_null() { c } else { std::slice::from_raw_parts(yr, n) };
    let (px, py, pr) = (std::slice::from_raw_parts_mut(px, len), std::slice::from_raw_parts_mut(py, len), std::slice::from_raw_parts_mut(pr, len));
    if modules::noise::pictures((a, b), (c, d), rate, cols, rows, fmin, fmax, px, py, pr) {
        1
    } else {
        -3
    }
}

/// The Noise editor's display spectrogram: `cols × rows` bytes into `out`, row 0 the lowest.
/// Returns 1; 0 when the arguments are not usable (nothing is written); −3 when its memory cannot
/// be had (`out` may hold part of a picture and is thrown away).
///
/// # Safety
/// `in_l` (and `in_r` when not null) must point to `n` f32 samples, `out` to `cols × rows` bytes.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_noise_spectrogram(in_l: *const f32, in_r: *const f32, n: usize, rate: f64, cols: usize, rows: usize, fmin: f64, fmax: f64, out: *mut u8) -> i32 {
    if in_l.is_null() || out.is_null() || n < 2 || cols == 0 || rows == 0 || cols.checked_mul(rows).is_none() || !(rate > 0.0) || !(fmin > 0.0) || !(fmax > fmin) {
        return 0;
    }
    let l = std::slice::from_raw_parts(in_l, n);
    let r = if in_r.is_null() { None } else { Some(std::slice::from_raw_parts(in_r, n)) };
    if modules::noise::spectrogram(l, r, rate, cols, rows, fmin, fmax, std::slice::from_raw_parts_mut(out, cols * rows)) {
        1
    } else {
        -3
    }
}

/// Smart-rider's analysis (pp. 67–69) over a mono sum of `in_l` (and `in_r`). `params` holds eight
/// values: on and sensitivity (0 to 1) for transients, non-tonal and tonal, in that order, then
/// relative (1: sibilants and breaths reported against the singing) and tails (1: phrase tails
/// reported), owner's list of 2026-12-20. Writes up to `cap` events of six values each to `out`:
/// kind (0 pop, 1 click, 2 sibilant, 3 breath, 4 phrase, 5 tail), lead, start, end, tail
/// (samples) and depth (dB at unit strength). Returns how many
/// events were found, which may be more than `cap` (then call again with room for all).
///
/// # Safety
/// `in_l` (and `in_r` when not null) must point to `n` f32 samples, `params` to eight f64 values
/// and `out` to `6 × cap` f64 values.
#[no_mangle]
pub unsafe extern "C" fn md_rider_analyse(in_l: *const f32, in_r: *const f32, n: usize, rate: f64, params: *const f64, out: *mut f64, cap: usize) -> usize {
    if in_l.is_null() || params.is_null() || n == 0 || !(rate > 0.0) || (cap > 0 && out.is_null()) {
        return 0;
    }
    let p = std::slice::from_raw_parts(params, 8);
    if !p.iter().all(|v| v.is_finite()) {
        return 0;
    }
    let d = |i: usize| modules::rider::Detector { on: p[i] != 0.0, sensitivity: p[i + 1] };
    let params = modules::rider::Params { transients: d(0), nontonal: d(2), tonal: d(4), relative: p[6] != 0.0, tails: p[7] != 0.0 };
    let l = std::slice::from_raw_parts(in_l, n);
    let r = if in_r.is_null() { None } else { Some(std::slice::from_raw_parts(in_r, n)) };
    let ev = modules::rider::analyse(l, r, rate, &params);
    if cap > 0 {
        let o = std::slice::from_raw_parts_mut(out, cap * 6);
        for (i, e) in ev.iter().take(cap).enumerate() {
            o[i * 6..i * 6 + 6].copy_from_slice(&[e.kind as u8 as f64, e.lead, e.start, e.end, e.tail, e.depth_db]);
        }
    }
    ev.len()
}

/// PAN+'s binaural render after the owner's artifact (pp. 71–72): one input (`in_r` null, a mono
/// channel) or two (a stereo channel's sides, two virtual speakers) of `n` samples along a path of
/// `count` points (four values each: sample, azimuth, height in degrees, distance in metres) into
/// the two ears, `out_n` samples each (the input's length plus `md_binaural_reach`). `params` holds
/// the 13 settings of `binaural::Params` and Doppler (0 or 1). Returns `MD_OK`, or why it did not run: 2 the buffers
/// (missing, empty, or an output overlapping an input or the other output), 3 the path (no points,
/// or a value that is not a number), 4 the settings, 5 the rate (8 to 384 kHz).
///
/// # Safety
/// `in_l` (and `in_r` unless null) must point to `n` f32 samples, `out_l` and `out_r` to `out_n`,
/// `params` to 14 f64 values and `path` to `4 × count`.
#[no_mangle]
pub unsafe extern "C" fn md_binaural_render(in_l: *const f32, in_r: *const f32, n: usize, rate: f64, params: *const f64, path: *const f64, count: usize, out_l: *mut f32, out_r: *mut f32, out_n: usize) -> i32 {
    if in_l.is_null() || out_l.is_null() || out_r.is_null() || n == 0 || out_n == 0 {
        return 2;
    }
    let outs = [(out_l as *const f32, out_n), (out_r as *const f32, out_n)];
    let ins = [(in_l, n), (if in_r.is_null() { in_l } else { in_r }, n)];
    if overlaps(outs[0], outs[1]) || outs.iter().any(|&o| ins.iter().any(|&i| overlaps(o, i))) {
        return 2;
    }
    let Some(pts) = read_path(path, count) else { return 3 };
    if params.is_null() {
        return 4;
    }
    let Some(p) = modules::binaural::Params::from_values(std::slice::from_raw_parts(params, 14)) else { return 4 };
    if !(8_000.0..=384_000.0).contains(&rate) {
        return 5;
    }
    let l = std::slice::from_raw_parts(in_l, n);
    with_renderer(rate, |r| {
        let (ol, or) = (std::slice::from_raw_parts_mut(out_l, out_n), std::slice::from_raw_parts_mut(out_r, out_n));
        if in_r.is_null() {
            r.render(&[l], &p, &pts, ol, or);
        } else {
            r.render(&[l, std::slice::from_raw_parts(in_r, n)], &p, &pts, ol, or);
        }
    });
    MD_OK
}

/// Whether two runs of f32 samples share any memory.
fn overlaps(a: (*const f32, usize), b: (*const f32, usize)) -> bool {
    let (a0, b0) = (a.0 as usize as u64, b.0 as usize as u64);
    a0 < b0 + b.1 as u64 * 4 && b0 < a0 + a.1 as u64 * 4
}

/// How many samples a binaural render runs past its input (the room's tail) at `rate` with the 13
/// settings at `params`. 0 when they are not usable.
///
/// # Safety
/// `params` must point to 13 f64 values.
#[no_mangle]
pub unsafe extern "C" fn md_binaural_reach(rate: f64, params: *const f64) -> u32 {
    if params.is_null() || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    let Some(p) = modules::binaural::Params::from_values(std::slice::from_raw_parts(params, 14)) else { return 0 };
    with_renderer(rate, |r| r.reach(&p) as u32)
}

/// What PAN+'s window reads for a place (the artifact's `shapeMeta`), into `out` (98 f64): the
/// interaural delay in µs, the front/back difference in dB, then the ears' level difference and
/// their mean in dB at the 48 frequencies of `md_binaural_meta_freq`. Returns 1, or 0 when the
/// arguments are not usable.
///
/// # Safety
/// `params` must point to 13 f64 values and `out` to 98.
#[no_mangle]
pub unsafe extern "C" fn md_binaural_meta(rate: f64, params: *const f64, az: f64, el: f64, dist: f64, out: *mut f64) -> u32 {
    if params.is_null() || out.is_null() || !(8_000.0..=384_000.0).contains(&rate) || !az.is_finite() || !el.is_finite() || !dist.is_finite() {
        return 0;
    }
    let Some(p) = modules::binaural::Params::from_values(std::slice::from_raw_parts(params, 14)) else { return 0 };
    let m = with_renderer(rate, |r| r.meta(&p, modules::binaural::Place { az, el, dist }));
    let o = std::slice::from_raw_parts_mut(out, 98);
    o[0] = m.itd_us;
    o[1] = m.fbc;
    o[2..50].copy_from_slice(&m.ild);
    o[50..98].copy_from_slice(&m.col);
    1
}

/// The `i`-th of the 48 frequencies `md_binaural_meta` reads (100 Hz to 16 kHz, even in pitch).
#[no_mangle]
pub extern "C" fn md_binaural_meta_freq(i: u32) -> f64 {
    modules::binaural::meta_freq(i.min(47) as usize)
}

/// The interaural cross-correlation of two ears (the artifact's `iacc`), 1 for silence.
///
/// # Safety
/// `l` and `r` must point to `n` f32 samples each.
#[no_mangle]
pub unsafe extern "C" fn md_iacc(l: *const f32, r: *const f32, n: usize, rate: f64) -> f64 {
    if l.is_null() || r.is_null() || n == 0 || !(8_000.0..=384_000.0).contains(&rate) {
        return 1.0;
    }
    modules::binaural::iacc(std::slice::from_raw_parts(l, n), std::slice::from_raw_parts(r, n), rate)
}

/// The head sets are read once per rate and kept. The renderer is taken out while it works, so a
/// call made meanwhile builds its own instead of finding it in use.
fn with_renderer<T>(rate: f64, f: impl FnOnce(&modules::binaural::Renderer) -> T) -> T {
    let r = match RENDERER.with(|cell| cell.borrow_mut().take()) {
        Some((bits, r)) if bits == rate.to_bits() => r,
        _ => modules::binaural::Renderer::new(rate),
    };
    let out = f(&r);
    RENDERER.with(|cell| *cell.borrow_mut() = Some((rate.to_bits(), r)));
    out
}

thread_local! {
    static RENDERER: std::cell::RefCell<Option<(u64, modules::binaural::Renderer)>> = const { std::cell::RefCell::new(None) };
}

/// A path of `count` points, four numbers each (at, az, el, dist), all finite.
unsafe fn read_path(path: *const f64, count: usize) -> Option<Vec<modules::binaural::Point>> {
    if path.is_null() || count == 0 {
        return None;
    }
    let raw = std::slice::from_raw_parts(path, count.checked_mul(4)?);
    if !raw.iter().all(|v| v.is_finite()) {
        return None;
    }
    Some(raw.chunks(4).map(|p| modules::binaural::Point { at: p[0], place: modules::binaural::Place { az: p[1], el: p[2], dist: p[3] } }).collect())
}

/// Create the binaural stand-in's state for one channel. JavaScript owns the handle until
/// `md_standin_free`.
#[no_mangle]
pub extern "C" fn md_standin_new(rate: f64) -> *mut modules::binaural::Standin {
    Box::into_raw(Box::new(modules::binaural::Standin::new(rate)))
}

/// # Safety
/// `s` must come from `md_standin_new` and be freed once.
#[no_mangle]
pub unsafe extern "C" fn md_standin_free(s: *mut modules::binaural::Standin) {
    if !s.is_null() {
        drop(Box::from_raw(s));
    }
}

/// # Safety
/// `s` must come from `md_standin_new`.
#[no_mangle]
pub unsafe extern "C" fn md_standin_reset(s: *mut modules::binaural::Standin) {
    if let Some(s) = s.as_mut() {
        s.reset();
    }
}

/// Add the mono `x` (starting at project sample `from`) into the mix through the stand-in, with
/// the place read from `path` (`count` × 4 f64: time, azimuth, height, distance).
///
/// # Safety
/// The buffers must hold `n` f32 each, `path` `count` × 4 f64, and `s` come from `md_standin_new`.
#[no_mangle]
pub unsafe extern "C" fn md_standin_add(s: *mut modules::binaural::Standin, mix_l: *mut f32, mix_r: *mut f32, x: *const f32, n: usize, gain: f32, from: f64, path: *const f64, count: usize) {
    let Some(s) = s.as_mut() else { return };
    if n == 0 || mix_l.is_null() || mix_r.is_null() || x.is_null() || !from.is_finite() || !gain.is_finite() {
        return;
    }
    // A path that cannot be read plays from ahead, as an empty one does (`place_at`).
    let pts = if count == 0 { Vec::new() } else { read_path(path, count).unwrap_or_default() };
    s.add(std::slice::from_raw_parts(x, n), std::slice::from_raw_parts_mut(mix_l, n), std::slice::from_raw_parts_mut(mix_r, n), gain as f64, &pts, from);
}

/// Pass a channel from one binaural rendering to another while it plays (the stand-in to its
/// render, or one render to the next): `old` (starting at project sample `from`) becomes `new` on
/// a raised-cosine curve over the switch time from project sample `at`.
///
/// # Safety
/// `old` and `new` must point to `n` f32 samples each, and must not overlap.
#[no_mangle]
pub unsafe extern "C" fn md_switch_fade(old: *mut f32, new: *const f32, n: usize, from: f64, at: f64, rate: f64) {
    if old.is_null() || new.is_null() || n == 0 || !from.is_finite() || !at.is_finite() || !rate.is_finite() || rate <= 0.0 {
        return;
    }
    modules::binaural::switch_fade(std::slice::from_raw_parts_mut(old, n), std::slice::from_raw_parts(new, n), from, at, md_switch_len(rate));
}

/// How far a switch that began at project sample `at` has gone at sample `t` (0 to 1 over the
/// switch time at `rate`), on the curve `md_switch_fade` uses.
#[no_mangle]
pub extern "C" fn md_switch_weight(t: f64, at: f64, rate: f64) -> f64 {
    if !t.is_finite() || !at.is_finite() {
        return 1.0;
    }
    modules::binaural::switch_weight(t, at, md_switch_len(rate))
}

/// How many samples a binaural switch takes at `rate` (20 ms).
#[no_mangle]
pub extern "C" fn md_switch_len(rate: f64) -> f64 {
    if !rate.is_finite() || rate <= 0.0 {
        return 1.0;
    }
    libm::fmax(libm::round(modules::binaural::SWITCH_MS * rate / 1000.0), 1.0)
}

/// Fold a stereo pair to mono in place: both sides become their mean (the Mono format).
///
/// # Safety
/// `l` and `r` must point to `n` f32 samples each.
#[no_mangle]
pub unsafe extern "C" fn md_mono_fold(l: *mut f32, r: *mut f32, n: usize) {
    if l.is_null() || r.is_null() {
        return;
    }
    let l = std::slice::from_raw_parts_mut(l, n);
    let r = std::slice::from_raw_parts_mut(r, n);
    for i in 0..n {
        let m = ((l[i] as f64 + r[i] as f64) * 0.5) as f32;
        l[i] = m;
        r[i] = m;
    }
}

// ---- PAN+'s panner after the owner's PAN+ artifact (docs/spec/modules/pan-plus.md). ----

use dsp_core::panner;

/// Add one channel into a bounce through PAN+'s panner: in Stereo the artifact's pan laws for a
/// mono channel, mid/side and the side gains for a stereo one; in Mono (`mono_bounce`) a mono
/// channel's level and a stereo channel's fold with Keep level. `settings` holds pan, law, mid/side,
/// left gain (dB), right gain (dB), fold and Keep level's lift; `pts` holds `count` (time,
/// position) pairs of a pan lane, or none; `lane_fold` ties the fold to the lane (NaN: it stays).
///
/// # Safety
/// The four buffers must hold `n` f32 each (`l` and `r` may be one buffer; the mix's sides must be
/// two others), `settings` 7 f64 and `pts` `count` × 2 f64.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_panner_add(mix_l: *mut f32, mix_r: *mut f32, l: *const f32, r: *const f32, n: usize, gain: f64, stereo: u32, mono_bounce: u32, settings: *const f64, from: f64, pts: *const f64, count: usize, lane_fold: f64) {
    if n == 0 || mix_l.is_null() || mix_r.is_null() || l.is_null() || r.is_null() || settings.is_null() {
        return;
    }
    // The bounce's two sides are apart, and neither is a channel side it reads (those two may be one).
    let outs = [(mix_l as *const f32, n), (mix_r as *const f32, n)];
    if overlaps(outs[0], outs[1]) || outs.iter().any(|&o| overlaps(o, (l, n)) || overlaps(o, (r, n))) {
        return;
    }
    let s = std::slice::from_raw_parts(settings, 7);
    let p = panner::Panner { pan: s[0], law: s[1], ms: s[2], gl_db: s[3], gr_db: s[4], fold: s[5], keep: s[6] };
    let pts: &[f64] = if count == 0 || pts.is_null() {
        &[]
    } else {
        let Some(len) = count.checked_mul(2) else { return };
        std::slice::from_raw_parts(pts, len)
    };
    let bounce = if mono_bounce != 0 { panner::Bounce::Mono } else { panner::Bounce::Stereo };
    panner::add(
        std::slice::from_raw_parts_mut(mix_l, n),
        std::slice::from_raw_parts_mut(mix_r, n),
        std::slice::from_raw_parts(l, n),
        std::slice::from_raw_parts(r, n),
        gain,
        stereo != 0,
        bounce,
        &p,
        from,
        pts,
        lane_fold,
    );
}

/// The Stereo bounce's width in place: its side scaled by `w`.
///
/// # Safety
/// `l` and `r` must be two buffers of `n` f32.
#[no_mangle]
pub unsafe extern "C" fn md_width(l: *mut f32, r: *mut f32, n: usize, w: f64) {
    if n == 0 || l.is_null() || r.is_null() || l == r {
        return;
    }
    panner::width(std::slice::from_raw_parts_mut(l, n), std::slice::from_raw_parts_mut(r, n), w);
}

/// What a stereo channel's fold keeps and loses over a stretch: writes the sides' weighed energy
/// and the fold's energy to `out[0]` and `out[1]`, to be summed over the song.
///
/// # Safety
/// `l` and `r` must hold `n` f32 each and `out` 2 f64.
#[no_mangle]
pub unsafe extern "C" fn md_fold_energy(l: *const f32, r: *const f32, n: usize, fold: f64, out: *mut f64) {
    if out.is_null() {
        return;
    }
    let out = std::slice::from_raw_parts_mut(out, 2);
    let (e_t, e_a) = if n == 0 || l.is_null() || r.is_null() { (0.0, 0.0) } else { panner::fold_energy(std::slice::from_raw_parts(l, n), std::slice::from_raw_parts(r, n), fold) };
    out[0] = e_t;
    out[1] = e_a;
}

/// Keep level's lift from a song's fold energies: 1 to 2.
#[no_mangle]
pub extern "C" fn md_keep_gain(e_t: f64, e_a: f64) -> f64 {
    panner::keep_gain(e_t, e_a)
}

/// The binaural angle a pan lane's value gives under Link: `mode` 1 linked, 2 offset from where
/// the channel rests (`rest_az`, `rest_pan`); `range` the pan range in degrees.
#[no_mangle]
pub extern "C" fn md_panplus_az(p: f64, mode: u32, range: f64, rest_az: f64, rest_pan: f64) -> f64 {
    panner::lane_az(p, mode, range, rest_az, rest_pan)
}

/// The pan a binaural angle gives under Link, the way back from `md_panplus_az`.
#[no_mangle]
pub extern "C" fn md_panplus_pan(az: f64, mode: u32, range: f64, rest_az: f64, rest_pan: f64) -> f64 {
    panner::az_pan(az, mode, range, rest_az, rest_pan)
}

/// The Binaural format's weights for a channel: writes the fold's, the stereo's and the render's
/// to `out[0..3]` (a mono channel from its Binaural amount `t`, a stereo one from its blend).
///
/// # Safety
/// `out` must hold 3 f64.
#[no_mangle]
pub unsafe extern "C" fn md_bin_weights(stereo: u32, t: f64, m: f64, s: f64, b: f64, out: *mut f64) {
    if out.is_null() {
        return;
    }
    let (wm, wp, wb) = panner::bin_weights(stereo != 0, t, m, s, b);
    let out = std::slice::from_raw_parts_mut(out, 3);
    out[0] = wm;
    out[1] = wp;
    out[2] = wb;
}

// ---- Send compensation (draft pp. 69–71). ----

/// Solve a channel's send compensation from its dry contribution and its sends' return. Writes
/// seven values to `out`: the three EQ gains (dB), the fader offset (dB), the residual (LU), the
/// tonal residual (dB) and 1 when Limited. `mode`: 0 off, 1 tone, 2 tone and level. Returns 0 when
/// the inputs cannot be read.
///
/// # Safety
/// The four inputs must point to `n` f32 each and `out` to 7 f64.
#[no_mangle]
pub unsafe extern "C" fn md_send_comp_solve(dl: *const f32, dr: *const f32, rl: *const f32, rr: *const f32, n: usize, rate: f64, mode: u32, strength: f64, out: *mut f64) -> u32 {
    if dl.is_null() || dr.is_null() || rl.is_null() || rr.is_null() || out.is_null() || !(8_000.0..=384_000.0).contains(&rate) || !strength.is_finite() {
        return 0;
    }
    use modules::sendcomp::{solve, Mode};
    let m = match mode {
        1 => Mode::Tone,
        2 => Mode::ToneLevel,
        _ => Mode::Off,
    };
    let s = solve(
        std::slice::from_raw_parts(dl, n),
        std::slice::from_raw_parts(dr, n),
        std::slice::from_raw_parts(rl, n),
        std::slice::from_raw_parts(rr, n),
        rate,
        m,
        strength,
    );
    let o = std::slice::from_raw_parts_mut(out, 7);
    o[0] = s.gains_db[0];
    o[1] = s.gains_db[1];
    o[2] = s.gains_db[2];
    o[3] = s.offset_db;
    o[4] = s.residual_lu;
    o[5] = s.tone_residual_db;
    o[6] = if s.limited { 1.0 } else { 0.0 };
    1
}

/// The compensation EQ layer's response in dB at `f` Hz, for readouts.
#[no_mangle]
pub extern "C" fn md_send_comp_layer_db(g0: f64, g1: f64, g2: f64, f: f64, rate: f64) -> f64 {
    if !(g0.is_finite() && g1.is_finite() && g2.is_finite() && f > 0.0 && f < rate / 2.0 && (8_000.0..=384_000.0).contains(&rate)) {
        return 0.0;
    }
    modules::sendcomp::layer_db(&[g0, g1, g2], f, rate)
}

/// The Maximizer over a whole stereo mix, in place (pp. 75–76). `params` holds 15 values: lift
/// on, lift dB, lift point, floor, squeeze on, squeeze dB, squeeze point, ratio, limit on, push,
/// ceiling, softness, lookahead ms, timing (0 tight, 1 natural, 2 slow), unused. `out` receives
/// 7: loudness in and out, true peak in and out, limiter reduction max and mean, passes.
/// Returns 0 when the rate or a value is out of range and 2 when the mix is longer than the
/// Maximizer takes (nothing is changed then).
///
/// # Safety
/// `l` and `r` must point to `n` f32 samples, `params` to 15 f64 and `out` to 7 f64.
#[no_mangle]
pub unsafe extern "C" fn md_maximizer_render(l: *mut f32, r: *mut f32, n: usize, rate: f64, params: *const f64, out: *mut f64) -> u32 {
    if l.is_null() || r.is_null() || params.is_null() || out.is_null() || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    let v = std::slice::from_raw_parts(params, 15);
    if v.iter().any(|x| !x.is_finite()) {
        return 0;
    }
    let p = modules::maximizer::Params {
        lift_on: v[0] != 0.0,
        lift_db: v[1],
        lift_at_db: v[2],
        floor_db: v[3],
        squeeze_on: v[4] != 0.0,
        squeeze_db: v[5],
        squeeze_at_db: v[6],
        ratio: v[7],
        limit_on: v[8] != 0.0,
        push_db: v[9],
        ceiling_db: v[10],
        softness: v[11],
        lookahead_ms: v[12],
        timing: match v[13] as i32 {
            0 => modules::maximizer::Timing::Tight,
            2 => modules::maximizer::Timing::Slow,
            _ => modules::maximizer::Timing::Natural,
        },
    };
    if !(0.0..=12.0).contains(&p.lift_db) || !(0.0..=12.0).contains(&p.squeeze_db) || !(1.0..=10.0).contains(&p.ratio) || !(0.0..=24.0).contains(&p.push_db) || !(-12.0..=0.0).contains(&p.ceiling_db) || !(0.0..=1.0).contains(&p.softness) || !(0.5..=10.0).contains(&p.lookahead_ms) {
        return 0;
    }
    if n as f64 > modules::maximizer::MAX_SECONDS * rate {
        return 2;
    }
    let rep = modules::maximizer::render(std::slice::from_raw_parts_mut(l, n), std::slice::from_raw_parts_mut(r, n), rate, &p);
    let o = std::slice::from_raw_parts_mut(out, 7);
    o[0] = rep.in_lufs;
    o[1] = rep.out_lufs;
    o[2] = rep.in_tp;
    o[3] = rep.out_tp;
    o[4] = rep.limit_max_db;
    o[5] = rep.limit_avg_db;
    o[6] = rep.passes as f64;
    1
}

/// The values the Maximizer after the artifact reports besides its curves (`md_max_render`).
pub const MAX_SCALARS: usize = 16;

/// Frames and segments the Maximizer after the artifact reports for `n` samples at `rate`: a
/// loop's (`looped` 1), or those that cover a song. `out` receives both. Returns 0 when the rate
/// is not usable.
///
/// # Safety
/// `out` must point to 2 f64.
#[no_mangle]
pub unsafe extern "C" fn md_max_dims(n: usize, rate: f64, looped: u32, out: *mut f64) -> u32 {
    if out.is_null() || looped > 1 || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    let (f, s) = modules::maximizer_lufs::dims(n, rate, looped != 0);
    let o = std::slice::from_raw_parts_mut(out, 2);
    o[0] = f as f64;
    o[1] = s as f64;
    1
}

/// The Maximizer after the owner's Maximizer artifact over a whole mix, in place: `mono` 1 is the
/// mono bounce (only `l` is read; `r` receives the same), `looped` 1 renders `n` samples as a
/// loop, as the artifact renders its own. `params` holds 14 values: feel (0 tight, 1 natural,
/// 2 slow), Lift on, amount, threshold, floor, Squeeze on, amount, threshold, Limit on, mode
/// (0 Push, 1 Target), push, target, ceiling, softness. `frames` and `segs` are `md_max_dims`'s.
/// `curves` receives, in order, the input's level per frame for Tight, Natural and Slow, the
/// output's level and the limiter's reduction per frame (5 × `frames`), then the input's sample
/// peak, the output's power, the peak into the limiter and the output's true peak per segment
/// (4 × `segs`). `out` receives 16 values (push, reached, loudness, range, true peak and highest
/// segment peak in, loudness, range and true peak out, limiter reduction most and mean, hop,
/// segment, frames, segments, limiter on), then the input's power per segment (`segs`).
/// Returns 1 rendered; 0 when a value is out of range, a loop is under 0.4 s or the buffers
/// share memory; 2 when the mix is longer than the Maximizer takes; −3 when the memory cannot be
/// had; −4 when a sample it reads is not a number (nothing is changed then).
///
/// # Safety
/// `l` and `r` must point to `n` f32 samples, `params` to 14 f64, `curves` to 5 × `frames` +
/// 4 × `segs` f32 and `out` to 16 + `segs` f64.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_max_render(l: *mut f32, r: *mut f32, n: usize, rate: f64, mono: u32, looped: u32, params: *const f64, frames: usize, segs: usize, curves: *mut f32, out: *mut f64) -> i32 {
    use modules::maximizer_lufs::{dims, render, sizes, Feel, Limit, Lift, Mode, Params, Squeeze, MAX_SECONDS};
    if l.is_null() || r.is_null() || params.is_null() || curves.is_null() || out.is_null() || mono > 1 || looped > 1 || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    if (frames, segs) != dims(n, rate, looped != 0) || (looped != 0 && n < 4 * sizes(rate).seg) {
        return 0;
    }
    let (Some(fc), Some(sc)) = (frames.checked_mul(5), segs.checked_mul(4)) else { return 0 };
    let Some(cells) = fc.checked_add(sc) else { return 0 };
    let runs = [(l as *const f32, n), (r as *const f32, n), (curves as *const f32, cells), (out as *const f32, 2 * (MAX_SCALARS + segs)), (params as *const f32, 28)];
    for i in 0..runs.len() {
        for j in i + 1..runs.len() {
            // In mono `l` and `r` may be one buffer.
            if (mono == 1 && i == 0 && j == 1 && l == r) || runs[i].1 == 0 || runs[j].1 == 0 {
                continue;
            }
            if overlaps(runs[i], runs[j]) {
                return 0;
            }
        }
    }
    let v = std::slice::from_raw_parts(params, 14);
    if v.iter().any(|x| !x.is_finite()) {
        return 0;
    }
    let flag = |x: f64| x == 0.0 || x == 1.0;
    let within = |x: f64, lo: f64, hi: f64| (lo..=hi).contains(&x);
    if ![0.0, 1.0, 2.0].contains(&v[0]) || !flag(v[1]) || !flag(v[5]) || !flag(v[8]) || !flag(v[9]) {
        return 0;
    }
    // The artifact's ranges (its LIMITS, amounts and softness 0 to 1).
    if !within(v[2], 0.0, 1.0) || !within(v[3], -60.0, -14.0) || !within(v[4], -72.0, -26.0) || !within(v[6], 0.0, 1.0) || !within(v[7], -40.0, -4.0) || !within(v[10], -12.0, 24.0) || !within(v[11], -30.0, -4.0) || !within(v[12], -6.0, -0.1) || !within(v[13], 0.0, 1.0) {
        return 0;
    }
    if n as f64 > MAX_SECONDS * rate {
        return 2;
    }
    // A sample that is not a number has no loudness or peak: refused, and nothing is changed.
    if !std::slice::from_raw_parts(l, n).iter().all(|x| x.is_finite()) || (mono == 0 && !std::slice::from_raw_parts(r, n).iter().all(|x| x.is_finite())) {
        return -4;
    }
    let p = Params {
        feel: match v[0] as u32 { 0 => Feel::Tight, 2 => Feel::Slow, _ => Feel::Natural },
        lift: Lift { on: v[1] != 0.0, amt: v[2], thr: v[3], floor: v[4] },
        sq: Squeeze { on: v[5] != 0.0, amt: v[6], thr: v[7] },
        lim: Limit { on: v[8] != 0.0, mode: if v[9] != 0.0 { Mode::Target } else { Mode::Push }, push: v[10], target: v[11], ceil: v[12], soft: v[13] },
    };
    let ls = std::slice::from_raw_parts_mut(l, n);
    let rep = if mono != 0 {
        let Some(rep) = render(ls, None, rate, &p, looped != 0) else { return -3 };
        if r != l {
            std::slice::from_raw_parts_mut(r, n).copy_from_slice(std::slice::from_raw_parts(l, n));
        }
        rep
    } else {
        let Some(rep) = render(ls, Some(std::slice::from_raw_parts_mut(r, n)), rate, &p, looped != 0) else { return -3 };
        rep
    };
    let c = std::slice::from_raw_parts_mut(curves, cells);
    let (f, s) = (frames, segs);
    for (k, lev) in rep.lev_in.iter().enumerate() {
        c[k * f..(k + 1) * f].copy_from_slice(lev);
    }
    c[3 * f..4 * f].copy_from_slice(&rep.out_lev);
    c[4 * f..5 * f].copy_from_slice(&rep.glim);
    let at = 5 * f;
    c[at..at + s].copy_from_slice(&rep.pk_in);
    c[at + s..at + 2 * s].copy_from_slice(&rep.seg_out);
    if rep.pk_lim.len() == s {
        c[at + 2 * s..at + 3 * s].copy_from_slice(&rep.pk_lim);
    } else {
        c[at + 2 * s..at + 3 * s].fill(f32::NEG_INFINITY);
    }
    c[at + 3 * s..at + 4 * s].copy_from_slice(&rep.pk_out);
    let sz = sizes(rate);
    let o = std::slice::from_raw_parts_mut(out, MAX_SCALARS + s);
    o[..MAX_SCALARS].copy_from_slice(&[rep.push, if rep.reached { 1.0 } else { 0.0 }, rep.integ_in, rep.lra_in, rep.tp_in, rep.pk_max_in, rep.integ_out, rep.lra_out, rep.tp_out, rep.lim_max, rep.lim_avg, sz.hop as f64, sz.seg as f64, f as f64, s as f64, if p.lim.on { 1.0 } else { 0.0 }]);
    o[MAX_SCALARS..].copy_from_slice(&rep.seg_in);
    1
}

/// The Master EQ over a whole stereo mix, in place (pp. 73–75). `bands` holds `count` × 9
/// values per band: kind (as `kind`), frequency, Q, gain dB, on, path (0 both, 1 mid, 2 side),
/// dynamic (0 static, 1 louder, 2 quieter), threshold dB, range dB. `out` receives 5 + 8:
/// loudness in and out, side relative to mid before and after, true peak after, then each
/// band's active percentage. Returns 1 rendered, 0 when a value is out of range, 2 when the mix
/// is longer than the Master EQ takes (nothing is changed then).
///
/// # Safety
/// `l` and `r` must point to `n` f32 samples, `bands` to `count` × 9 f64 and `out` to 13 f64.
#[no_mangle]
pub unsafe extern "C" fn md_master_eq_render(l: *mut f32, r: *mut f32, n: usize, rate: f64, bands: *const f64, count: usize, out: *mut f64) -> u32 {
    use modules::master_eq::{Band, Dynamic, Path, MAX_BANDS, MAX_SECONDS};
    if l.is_null() || r.is_null() || out.is_null() || (count > 0 && bands.is_null()) || count > MAX_BANDS || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    let v = if count == 0 { &[][..] } else { std::slice::from_raw_parts(bands, count * 9) };
    if v.iter().any(|x| !x.is_finite()) {
        return 0;
    }
    let mut list = [Band { kind: Kind::Peaking, freq: 1_000.0, q: 1.0, gain_db: 0.0, on: false, path: Path::Both, dynamic: Dynamic::Static, threshold_db: 0.0, range_db: 0.0 }; MAX_BANDS];
    for k in 0..count {
        let b = &v[k * 9..k * 9 + 9];
        let whole = |x: f64, hi: f64| x.fract() == 0.0 && (0.0..=hi).contains(&x);
        if !whole(b[0], 4.0) || !whole(b[4], 1.0) || !whole(b[5], 2.0) || !whole(b[6], 2.0) {
            return 0;
        }
        let Some(kd) = kind(b[0] as u32) else { return 0 };
        if !(10.0..=0.45 * rate).contains(&b[1]) || !(0.1..=18.0).contains(&b[2]) || !(-18.0..=18.0).contains(&b[3]) || !(-90.0..=0.0).contains(&b[7]) || !(-18.0..=18.0).contains(&b[8]) {
            return 0;
        }
        list[k] = Band {
            kind: kd,
            freq: b[1],
            q: b[2],
            gain_db: b[3],
            on: b[4] != 0.0,
            path: match b[5] as i32 { 1 => Path::Mid, 2 => Path::Side, _ => Path::Both },
            dynamic: match b[6] as i32 { 1 => Dynamic::Louder, 2 => Dynamic::Quieter, _ => Dynamic::Static },
            threshold_db: b[7],
            range_db: b[8],
        };
    }
    if n as f64 > MAX_SECONDS * rate {
        return 2;
    }
    let rep = modules::master_eq::render(std::slice::from_raw_parts_mut(l, n), std::slice::from_raw_parts_mut(r, n), rate, &list[..count]);
    let o = std::slice::from_raw_parts_mut(out, 13);
    o[0] = rep.in_lufs;
    o[1] = rep.out_lufs;
    o[2] = rep.side_in_db;
    o[3] = rep.side_out_db;
    o[4] = rep.out_tp;
    o[5..13].copy_from_slice(&rep.active);
    1
}

/// How many analysis frames the Master EQ after its artifact makes of `n` samples at `rate`: a
/// loop's (`looped` 1), or a track's with at most `max_frames` (0: every 100 ms). 0 when the
/// rate is out of range or the signal too short.
#[no_mangle]
pub extern "C" fn md_meq_frames(n: usize, rate: f64, looped: u32, max_frames: usize) -> usize {
    use modules::master_eq_linear::{frames_of, Frames};
    if !(8_000.0..=384_000.0).contains(&rate) || n == 0 {
        return 0;
    }
    frames_of(n, rate, if looped != 0 { Frames::Loop } else { Frames::Track { max_frames } }).0
}

/// The Master EQ after the owner's Master EQ artifact, over a whole mix in place: `l` and `r`
/// (the same mono signal in both when `mono` is 1; then only `l` is read and both are written).
/// `nodes` holds `count` × 11 values per band: kind (0 bell, 1 low shelf, 2 high shelf, 3 low
/// cut, 4 high cut), frequency, gain dB, Q, slope (12, 24 or 48), path (0 both, 1 mid, 2 side),
/// on, dynamic, quieter, threshold dB, range dB, inside the project's ranges (at most 8 bands;
/// 20 Hz to 20 kHz or the Nyquist frequency, gain and range ±18 dB, Q 0.2 to 18, threshold −100
/// to 0 dB). `ms` 1 is Mid/Side; `amount` 0 to 2; `matched` 1 matches the output's loudness to the
/// input's (within ±12 dB); `out_db` ±12 after it. `looped` 1 renders the mix as the artifact's
/// loop (wrapping); 0 as a song. The input's analysis goes to `ana_m` and, in stereo, `ana_s`:
/// `frames` × 58 levels each, `frames` as `md_meq_frames` gives it. `out` receives 16: loudness
/// in and of the EQ's render, the match gain, the render's sample peak (before Match and Output),
/// the true peak after (dBTP), frames, hop and the first frame's centre, then each band's share
/// of the song past its threshold (8, 0 for a static band). Returns 1; 0 when the arguments are
/// not usable or the buffers share memory (nothing is written); −3 when the render's memory
/// cannot be had (the mix is unchanged).
///
/// # Safety
/// `l` and `r` must point to `n` f32 samples, `nodes` to `count` × 11 f64, `ana_m` (and `ana_s`
/// unless mono) to `frames` × 58 f32, and `out` to 16 f64.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_meq_render(l: *mut f32, r: *mut f32, n: usize, rate: f64, mono: u32, ms: u32, amount: f64, matched: u32, out_db: f64, nodes: *const f64, count: usize, looped: u32, ana_m: *mut f32, ana_s: *mut f32, frames: usize, out: *mut f64) -> i32 {
    use modules::master_eq::Path;
    use modules::master_eq_linear::{frames_of, render, Frames, Kind, Node, Params, MAX_NODES, NB};
    if l.is_null() || r.is_null() || out.is_null() || (count > 0 && nodes.is_null()) || count > MAX_NODES || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    if !(0.0..=2.0).contains(&amount) || !(-12.0..=12.0).contains(&out_db) || mono > 1 || ms > 1 || matched > 1 || looped > 1 {
        return 0;
    }
    let want = if n == 0 { 0 } else { frames_of(n, rate, if looped != 0 { Frames::Loop } else { Frames::Track { max_frames: 0 } }).0 };
    let Some(cells) = frames.checked_mul(NB) else { return 0 };
    if frames != want || (frames > 0 && (ana_m.is_null() || (mono == 0 && ana_s.is_null()))) {
        return 0;
    }
    let none = (std::ptr::null::<f32>(), 0);
    let runs = [(l as *const f32, n), (r as *const f32, n), (out as *const f32, 2 * (8 + MAX_NODES)), if frames > 0 { (ana_m as *const f32, cells) } else { none }, if frames > 0 && mono == 0 { (ana_s as *const f32, cells) } else { none }];
    for i in 0..runs.len() {
        for j in i + 1..runs.len() {
            // In mono `l` and `r` may be one buffer: only `l` is read.
            if (mono == 1 && i == 0 && j == 1 && l == r) || runs[i].1 == 0 || runs[j].1 == 0 {
                continue;
            }
            if overlaps(runs[i], runs[j]) {
                return 0;
            }
        }
    }
    let v = if count == 0 { &[][..] } else { std::slice::from_raw_parts(nodes, count * 11) };
    if v.iter().any(|x| !x.is_finite()) {
        return 0;
    }
    let mut list = [Node { kind: Kind::Bell, f: 1_000.0, g: 0.0, q: 1.0, slope: 24.0, path: Path::Both, on: false, dynamic: false, quieter: false, thr: -30.0, range: 0.0 }; MAX_NODES];
    for k in 0..count {
        let b = &v[k * 11..k * 11 + 11];
        let whole = |x: f64, hi: f64| x.fract() == 0.0 && (0.0..=hi).contains(&x);
        if !whole(b[0], 4.0) || !whole(b[5], 2.0) || !whole(b[6], 1.0) || !whole(b[7], 1.0) || !whole(b[8], 1.0) || ![12.0, 24.0, 48.0].contains(&b[4]) {
            return 0;
        }
        // The project's ranges: past them the curve can leave 32 bits.
        if !(20.0..=(0.5 * rate).min(20_000.0)).contains(&b[1]) || !(-18.0..=18.0).contains(&b[2]) || !(0.2..=18.0).contains(&b[3]) || !(-100.0..=0.0).contains(&b[9]) || !(-18.0..=18.0).contains(&b[10]) {
            return 0;
        }
        list[k] = Node {
            kind: match b[0] as u32 { 1 => Kind::LowShelf, 2 => Kind::HighShelf, 3 => Kind::LowCut, 4 => Kind::HighCut, _ => Kind::Bell },
            f: b[1],
            g: b[2],
            q: b[3],
            slope: b[4],
            path: match b[5] as u32 { 1 => Path::Mid, 2 => Path::Side, _ => Path::Both },
            on: b[6] != 0.0,
            dynamic: b[7] != 0.0,
            quieter: b[8] != 0.0,
            thr: b[9],
            range: b[10],
        };
    }
    let p = Params { ms: ms != 0, amount, matched: matched != 0, out_db, nodes: &list[..count] };
    let ls = std::slice::from_raw_parts_mut(l, n);
    let rep = if mono != 0 {
        let Some(rep) = render(ls, None, rate, &p, looped != 0) else { return -3 };
        if r != l {
            std::slice::from_raw_parts_mut(r, n).copy_from_slice(std::slice::from_raw_parts(l, n));
        }
        rep
    } else {
        let Some(rep) = render(ls, Some(std::slice::from_raw_parts_mut(r, n)), rate, &p, looped != 0) else { return -3 };
        rep
    };
    let a = &rep.analysis;
    if frames > 0 {
        std::slice::from_raw_parts_mut(ana_m, cells).copy_from_slice(&a.m[..cells]);
        if let (Some(s), false) = (a.s.as_ref(), ana_s.is_null()) {
            std::slice::from_raw_parts_mut(ana_s, cells).copy_from_slice(&s[..cells]);
        }
    }
    let o = std::slice::from_raw_parts_mut(out, 8 + MAX_NODES);
    o[..8].copy_from_slice(&[rep.in_lufs, rep.out_lufs, rep.match_db, rep.out_peak, rep.out_tp, a.nf as f64, a.hop as f64, a.c0 as f64]);
    o[8..].copy_from_slice(&rep.active);
    1
}

/// The Master EQ artifact's analysis of a signal (its reference tracks): `l` and, when not null,
/// `r` (then Mid and Side), `n` samples at `rate`, as a loop (`looped` 1) or a track of at most
/// `max_frames` frames. `out_m` (and `out_s` with `r`) receive `frames` × 58 levels, `frames` as
/// `md_meq_frames` gives it; `out` receives frames, hop and the first frame's centre. Returns 1;
/// 0 when the arguments are not usable or the buffers share memory; −3 when the memory cannot be
/// had (nothing is written).
///
/// # Safety
/// `l` (and `r` unless null) must point to `n` f32 samples, `out_m` (and `out_s` with `r`) to
/// `frames` × 58 f32, `out` to 3 f64.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_meq_analyse(l: *const f32, r: *const f32, n: usize, rate: f64, looped: u32, max_frames: usize, out_m: *mut f32, out_s: *mut f32, frames: usize, out: *mut f64) -> i32 {
    use modules::master_eq_linear::{analyse, frames_of, Frames, NB};
    if l.is_null() || out.is_null() || n == 0 || !(8_000.0..=384_000.0).contains(&rate) || looped > 1 {
        return 0;
    }
    let how = if looped != 0 { Frames::Loop } else { Frames::Track { max_frames } };
    let Some(cells) = frames.checked_mul(NB) else { return 0 };
    if frames != frames_of(n, rate, how).0 || (frames > 0 && (out_m.is_null() || (!r.is_null() && out_s.is_null()))) {
        return 0;
    }
    let none = (std::ptr::null::<f32>(), 0);
    let runs = [(l, n), (out as *const f32, 6), if r.is_null() { none } else { (r, n) }, if frames > 0 { (out_m as *const f32, cells) } else { none }, if frames > 0 && !r.is_null() { (out_s as *const f32, cells) } else { none }];
    for i in 0..runs.len() {
        for j in i + 1..runs.len() {
            // The inputs may share memory (a mono file read as both sides); the outputs may not.
            if (i == 0 && j == 2) || runs[i].1 == 0 || runs[j].1 == 0 {
                continue;
            }
            if overlaps(runs[i], runs[j]) {
                return 0;
            }
        }
    }
    let ls = std::slice::from_raw_parts(l, n);
    let rs = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    let Some(a) = analyse(ls, rs, rate, how) else { return -3 };
    if frames > 0 {
        std::slice::from_raw_parts_mut(out_m, cells).copy_from_slice(&a.m[..cells]);
        if let Some(s) = a.s.as_ref() {
            std::slice::from_raw_parts_mut(out_s, cells).copy_from_slice(&s[..cells]);
        }
    }
    std::slice::from_raw_parts_mut(out, 3).copy_from_slice(&[a.nf as f64, a.hop as f64, a.c0 as f64]);
    1
}

/// How Master Metrics after the owner's artifact cuts a song of `n` samples at `rate` (pp. 76–78):
/// `out` receives 8: samples per segment, segments, the spectrum window, its hop, frames, bins
/// per frame, frames per block and blocks. Returns 1; 0 when the rate is out of range or there
/// are no samples; 2 when the song is longer than Metrics reads.
///
/// # Safety
/// `out` must point to 8 f64.
#[no_mangle]
pub unsafe extern "C" fn md_metrics_dims(n: usize, rate: f64, out: *mut f64) -> u32 {
    if out.is_null() || n == 0 || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    if n as f64 > modules::metrics_song::MAX_SECONDS * rate {
        return 2;
    }
    let d = modules::metrics_song::dims(n, rate);
    std::slice::from_raw_parts_mut(out, 8).copy_from_slice(&[d.seg as f64, d.nseg as f64, d.sn as f64, d.hop as f64, d.nfr as f64, d.nb as f64, d.group as f64, d.nblk as f64]);
    1
}

/// Master Metrics after the owner's artifact over a song, read-only (pp. 76–78): `l` and `r`
/// (`n` samples each; the same memory for a mono bounce) and the vocal feed `vl` and `vr` (both
/// null for the draft's estimate). Writes its rows per segment (14 × segments f64) to `seg`, each
/// band's rows (8 × 5 × segments f64) to `bands`, each frame's third-octave energies (frames × 31
/// f32) to `band_e`, each block's power per bin (blocks × bins f32) to `spec`, and 4 f64 to `out`:
/// clipped samples, DC left, DC right and 1 when the vocal is the estimate. The sizes are
/// `md_metrics_dims`'. Returns 1; 0 when the arguments are not usable or an output shares memory
/// with anything; 2 when the song is longer than Metrics reads; −3 when the memory cannot be had
/// (nothing is written).
///
/// # Safety
/// `l`, `r` (and `vl`, `vr` unless null) must point to `n` f32 samples and the outputs to the
/// sizes above.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_metrics_song(l: *const f32, r: *const f32, vl: *const f32, vr: *const f32, n: usize, rate: f64, seg: *mut f64, bands: *mut f64, band_e: *mut f32, spec: *mut f32, out: *mut f64) -> i32 {
    use modules::metrics_song::{analyse, dims, BAND_ROWS, MAX_SECONDS, NBAND, SEG_ROWS, T3};
    if l.is_null() || r.is_null() || vl.is_null() != vr.is_null() || seg.is_null() || bands.is_null() || band_e.is_null() || spec.is_null() || out.is_null() || n == 0 || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    if n as f64 > MAX_SECONDS * rate {
        return 2;
    }
    let d = dims(n, rate);
    let (n_seg, n_band, n_e, n_spec) = (SEG_ROWS * d.nseg, NBAND * BAND_ROWS * d.nseg, d.nfr * T3, d.nblk * d.nb);
    // Byte ranges: the inputs may share memory with each other, an output with nothing.
    let range = |p: usize, bytes: usize| (p as u64, p as u64 + bytes as u64);
    let ins = [range(l as usize, n * 4), range(r as usize, n * 4), range(vl as usize, if vl.is_null() { 0 } else { n * 4 }), range(vr as usize, if vr.is_null() { 0 } else { n * 4 })];
    let outs = [range(seg as usize, n_seg * 8), range(bands as usize, n_band * 8), range(band_e as usize, n_e * 4), range(spec as usize, n_spec * 4), range(out as usize, 32)];
    let meet = |a: (u64, u64), b: (u64, u64)| a.1 > a.0 && b.1 > b.0 && a.0 < b.1 && b.0 < a.1;
    for (i, o) in outs.iter().enumerate() {
        if ins.iter().any(|x| meet(*o, *x)) || outs[i + 1..].iter().any(|x| meet(*o, *x)) {
            return 0;
        }
    }
    let ls = std::slice::from_raw_parts(l, n);
    let rs = std::slice::from_raw_parts(r, n);
    let feed = if vl.is_null() { None } else { Some((std::slice::from_raw_parts(vl, n), std::slice::from_raw_parts(vr, n))) };
    let Some(s) = analyse(ls, rs, feed, rate) else { return -3 };
    std::slice::from_raw_parts_mut(seg, n_seg).copy_from_slice(&s.seg_rows);
    std::slice::from_raw_parts_mut(bands, n_band).copy_from_slice(&s.band_rows);
    std::slice::from_raw_parts_mut(band_e, n_e).copy_from_slice(&s.band_e);
    std::slice::from_raw_parts_mut(spec, n_spec).copy_from_slice(&s.spec);
    std::slice::from_raw_parts_mut(out, 4).copy_from_slice(&[s.clips, s.dc[0], s.dc[1], if s.estimate { 1.0 } else { 0.0 }]);
    1
}

/// Master Metrics' Vocal − rest rows for a vocal feed (`vl`, `vr`) against the mix it is part of
/// (`ml`, `mr`), `n` samples each, read-only (p. 77): writes 4 × segments f64 to `out` (the
/// K-weighted power of the feed and of the rest, then both between 1 and 4 kHz), as
/// `md_metrics_song` reads them with that feed. Returns 1; 0 when the arguments are not usable or
/// `out` shares memory with an input; 2 when the song is longer than Metrics reads; −3 when the
/// memory cannot be had (nothing is written).
///
/// # Safety
/// The inputs must point to `n` f32 samples each and `out` to 4 × `md_metrics_dims`' segments f64.
#[no_mangle]
pub unsafe extern "C" fn md_metrics_vocal(vl: *const f32, vr: *const f32, ml: *const f32, mr: *const f32, n: usize, rate: f64, out: *mut f64) -> i32 {
    use modules::metrics_song::{dims, vocal_rows, MAX_SECONDS};
    if vl.is_null() || vr.is_null() || ml.is_null() || mr.is_null() || out.is_null() || n == 0 || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    if n as f64 > MAX_SECONDS * rate {
        return 2;
    }
    let len = 4 * dims(n, rate).nseg;
    let o = (out as u64, out as u64 + len as u64 * 8);
    if [vl, vr, ml, mr].iter().any(|&p| (p as u64) < o.1 && o.0 < p as u64 + n as u64 * 4) {
        return 0;
    }
    let slice = |p: *const f32| std::slice::from_raw_parts(p, n);
    let Some(rows) = vocal_rows(slice(vl), slice(vr), slice(ml), slice(mr), rate) else { return -3 };
    std::slice::from_raw_parts_mut(out, len).copy_from_slice(&rows);
    1
}

/// Samples between the values of Pitch's graph at this rate (10 ms, the pitch graph artifact's
/// frame); 0 for a rate out of range.
#[no_mangle]
pub extern "C" fn md_pitch_hop(rate: f64) -> usize {
    if !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    modules::pitch_graph::hop(rate)
}

/// How many frames Pitch's graph has for `n` samples.
#[no_mangle]
pub extern "C" fn md_pitch_frames(n: usize, rate: f64) -> usize {
    if !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    n / modules::pitch_graph::hop(rate)
}

/// Pitch over a whole clip, in place (pp. 52–56; owner's notes, 2026-12-10: "in close match with
/// the context artifact «Pitch»", the pitch graph). `params`: strength, natural feel, automatic
/// targets (0 none: only drawn curves; 1 nearest semitone; 2 chords), method (0 harmonic, 1 PSOLA),
/// formants following the pitch (0 keep to 1 follow). `chords`: `n_chords` × 3 (from, to, mask);
/// `manual`: `n_manual` × 2 (at, cents or NaN to leave the note alone), used with automatic
/// targets. `curves`: `curve_len` values, each curve its node count and then (sample, MIDI note)
/// per node, in samples of the input (a node may lie outside it). Writes `md_pitch_frames` × 3
/// values to `track` (raw pitch, level in dBFS, smoothed pitch; NaN where unvoiced) and up to
/// `note_cap` × 5 to `notes` (start, end, pitch, target in cents, source 0 12TET, 1 chord,
/// 2 manual, 3 left). Returns the number of notes, −1 when a value is out of range, −2 when the
/// clip is longer than Pitch takes (nothing is changed then).
///
/// # Safety
/// `l` (and `r` unless null) must point to `n` f32; the other pointers to the sizes above.
#[no_mangle]
pub unsafe extern "C" fn md_pitch_render(l: *mut f32, r: *mut f32, n: usize, rate: f64, params: *const f64, chords: *const f64, n_chords: usize, manual: *const f64, n_manual: usize, curves: *const f64, curve_len: usize, track: *mut f64, notes: *mut f64, note_cap: usize) -> i32 {
    use modules::pitch::{ChordSpan, Manual, Params, Source, MAX_SECONDS};
    use modules::pitch_graph::{Node, Shift};
    if l.is_null() || params.is_null() || track.is_null() || notes.is_null() || !(8_000.0..=384_000.0).contains(&rate) || (n_chords > 0 && chords.is_null()) || (n_manual > 0 && manual.is_null()) || (curve_len > 0 && curves.is_null()) {
        return -1;
    }
    let v = std::slice::from_raw_parts(params, 5);
    let auto = v[2];
    let method = v[3];
    if !(0.0..=1.0).contains(&v[0]) || !(0.0..=1.0).contains(&v[1]) || !(auto == 0.0 || auto == 1.0 || auto == 2.0) || !(method == 0.0 || method == 1.0) || !(0.0..=1.0).contains(&v[4]) {
        return -1;
    }
    if n as f64 > MAX_SECONDS * rate {
        return -2;
    }
    let p = Params { strength: v[0], natural: v[1], chords: auto == 2.0 };
    let cs: Vec<ChordSpan> = if n_chords == 0 { Vec::new() } else {
        let c = std::slice::from_raw_parts(chords, n_chords * 3);
        let mut out = Vec::with_capacity(n_chords);
        for k in 0..n_chords {
            let (a, b, m) = (c[k * 3], c[k * 3 + 1], c[k * 3 + 2]);
            if !(a >= 0.0 && b >= a && a.fract() == 0.0 && b.fract() == 0.0 && m.fract() == 0.0 && (0.0..4096.0).contains(&m)) {
                return -1;
            }
            out.push(ChordSpan { from: a as usize, to: b as usize, mask: m as u16 });
        }
        out
    };
    let ms: Vec<Manual> = if n_manual == 0 { Vec::new() } else {
        let c = std::slice::from_raw_parts(manual, n_manual * 2);
        let mut out = Vec::with_capacity(n_manual);
        for k in 0..n_manual {
            let (a, x) = (c[k * 2], c[k * 2 + 1]);
            if !(a >= 0.0 && a.fract() == 0.0) || !(x.is_nan() || (0.0..=12_800.0).contains(&x)) {
                return -1;
            }
            out.push(Manual { at: a as usize, cents: if x.is_nan() { None } else { Some(x) } });
        }
        out
    };
    // Drawn curves: at least two nodes each, later and later, at whole samples.
    let mut cv: Vec<Vec<Node>> = Vec::new();
    if curve_len > 0 {
        let c = std::slice::from_raw_parts(curves, curve_len);
        let mut k = 0;
        while k < curve_len {
            let count = c[k];
            // At most as many nodes as the values left hold, checked before any size is made.
            let room = (curve_len - k - 1) / 2;
            if !(count >= 2.0 && count.fract() == 0.0 && count <= room as f64) {
                return -1;
            }
            let count = count as usize;
            let mut nd = Vec::with_capacity(count);
            for j in 0..count {
                let (at, m) = (c[k + 1 + 2 * j], c[k + 2 + 2 * j]);
                if !(at.is_finite() && at.fract() == 0.0 && (0.0..=127.0).contains(&m)) || nd.last().is_some_and(|x: &Node| at / rate <= x.t) {
                    return -1;
                }
                nd.push(Node { t: at / rate, m });
            }
            cv.push(nd);
            k += 1 + 2 * count;
        }
    }
    let lv = std::slice::from_raw_parts_mut(l, n);
    let rv = if r.is_null() { None } else { Some(std::slice::from_raw_parts_mut(r, n)) };
    // The analysis runs on the mono sum.
    let mono: Vec<f32> = match &rv {
        None => lv.to_vec(),
        Some(rv) => lv.iter().zip(rv.iter()).map(|(a, b)| ((*a as f64 + *b as f64) / 2.0) as f32).collect(),
    };
    let tr = modules::pitch_graph::analyse(&mono, rate);
    // The automatic targets (and PSOLA's marks) read the module's own analysis.
    let fr = if auto != 0.0 || method == 1.0 { modules::pitch::analyse(&mono, rate) } else { Vec::new() };
    let ns = if auto != 0.0 { modules::pitch::notes(&fr, rate, &p, &cs, &ms) } else { Vec::new() };
    let mut sh = if auto != 0.0 { modules::pitch::shifts(&fr, &ns, rate, &p) } else { vec![0.0; fr.len()] };
    let h = modules::pitch::hop(rate);
    let br = modules::pitch_graph::bridge(&tr.b);
    {
        let mut chans: Vec<&mut [f32]> = vec![lv];
        if let Some(rv) = rv {
            chans.push(rv);
        }
        if method == 0.0 {
            // Stretches where the automatic targets shift, in seconds.
            let mut spans: Vec<(f64, f64)> = Vec::new();
            let mut k = 0;
            while k < sh.len() {
                if sh[k] == 0.0 {
                    k += 1;
                    continue;
                }
                let mut j = k;
                while j < sh.len() && sh[j] != 0.0 {
                    j += 1;
                }
                spans.push(((k * h) as f64 / rate, (j * h) as f64 / rate));
                k = j;
            }
            let other = |t: f64| -> f64 {
                if sh.is_empty() {
                    return 0.0;
                }
                let x = (t * rate / h as f64).max(0.0);
                let k = (libm::floor(x) as usize).min(sh.len() - 1);
                let k2 = (k + 1).min(sh.len() - 1);
                let u = (x - k as f64).min(1.0);
                sh[k] * (1.0 - u) + sh[k2] * u
            };
            modules::pitch_graph::render_harmonic(&mut chans, &mono, &tr, &Shift { curves: &cv, spans: &spans, other: &other }, v[4], rate);
        } else {
            // PSOLA: the curves' shift on the module's own frames, then its TD-PSOLA.
            if !cv.is_empty() {
                for (k, slot) in sh.iter_mut().enumerate() {
                    if let Some(c) = modules::pitch_graph::curve_shift(&cv, &br, (k * h) as f64 / rate, tr.hop as f64 / rate) {
                        *slot = c;
                    }
                }
            }
            modules::pitch::render(&mut chans, &fr, &sh, rate);
        }
    }
    let to = std::slice::from_raw_parts_mut(track, tr.p.len() * 3);
    for k in 0..tr.p.len() {
        to[k * 3] = tr.p[k] as f64;
        to[k * 3 + 1] = tr.a[k] as f64;
        to[k * 3 + 2] = tr.b[k] as f64;
    }
    let count = ns.len().min(note_cap);
    let no = std::slice::from_raw_parts_mut(notes, count * 5);
    for (k, nt) in ns.iter().take(count).enumerate() {
        no[k * 5] = nt.start as f64;
        no[k * 5 + 1] = nt.end as f64;
        no[k * 5 + 2] = nt.pitch;
        no[k * 5 + 3] = nt.target;
        no[k * 5 + 4] = match nt.source { Source::Tet => 0.0, Source::Chord => 1.0, Source::Manual => 2.0, Source::Left => 3.0 };
    }
    count as i32
}

/// Bloom's pedal: where it is down over a render `n` long, as `md_bloom_render` would hold it.
/// `pedal` 0 follow, 1 always, 2 off; `chords` as for `md_bloom_render`. Writes up to `cap`
/// pairs (from, to) to `out`; returns their number, or −1 when a value is out of range.
///
/// # Safety
/// `chords` must point to `n_chords × 5` f64 and `out` to `cap × 2`.
#[no_mangle]
pub unsafe extern "C" fn md_bloom_pedal(pedal: f64, chords: *const f64, n_chords: usize, n: usize, rate: f64, out: *mut f64, cap: usize) -> i32 {
    use modules::bloom::{pedal_spans, Chord, Params, Pedal, DEFAULTS, MAX_SAMPLES};
    if n > 2 * MAX_SAMPLES || out.is_null() || (n_chords > 0 && chords.is_null()) || !(8_000.0..=384_000.0).contains(&rate) || !(pedal == 0.0 || pedal == 1.0 || pedal == 2.0) {
        return -1;
    }
    let mut cs: Vec<Chord> = Vec::with_capacity(n_chords);
    if n_chords > 0 {
        let c = std::slice::from_raw_parts(chords, n_chords * 5);
        for k in 0..n_chords {
            let (a, b) = (c[k * 5], c[k * 5 + 1]);
            if !(a >= 0.0 && b > a && a.fract() == 0.0 && b.fract() == 0.0) {
                return -1;
            }
            cs.push(Chord { from: a.min(n as f64) as usize, to: b.min(n as f64) as usize, root: (c[k * 5 + 2] as u8) % 12, tones: c[k * 5 + 3] as u16, extensions: c[k * 5 + 4] as u16 });
        }
    }
    let p = Params { pedal: [Pedal::Follow, Pedal::Always, Pedal::Off][pedal as usize], ..DEFAULTS };
    let sp = pedal_spans(&p, &cs, n, rate);
    let o = std::slice::from_raw_parts_mut(out, cap * 2);
    let count = sp.len().min(cap);
    for (k, &(a, b)) in sp.iter().take(count).enumerate() {
        o[k * 2] = a as f64;
        o[k * 2 + 1] = b as f64;
    }
    count as i32
}

/// Samples Bloom's ring adds after its input (the fundamental's 60 dB fall).
#[no_mangle]
pub extern "C" fn md_bloom_tail(decay_s: f64, rate: f64) -> usize {
    if !(0.1..=8.0).contains(&decay_s) || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    modules::bloom::tail(decay_s, rate)
}

/// Bloom (pp. 56–61) over one or two channels: the ring of the mono sum, mixed into each
/// channel as (1 − mix) × dry + mix × ring. `params`: 16 values (partials, weight, Q, decay,
/// A4, strings 0 chord 1 extended 2 all, by partial 0/1, zone 0 melody 1 root 2 fixed, zone key,
/// zone offset, pedal 0 follow 1 always 2 off, lead ms, lift ms, re-pedal 0 every 1 change
/// 2 never, reach 0/1, mix). `chords`: `n_chords` × 5 (from, to, root, tones, extensions) in
/// samples of the input, in time order. The outputs are `n + md_bloom_tail` long. `report`: 5
/// values (resonators, strings, partials, pedal-down share, ring dB). Returns 1, 0 when a value
/// is out of range, −2 when the input is longer than Bloom takes (nothing is written then).
///
/// # Safety
/// `l` (and `r` unless null) must point to `n` f32; `out_l` (and `out_r` when `r` is not null)
/// to `n + md_bloom_tail(decay, rate)` f32; the other pointers to the sizes above.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_bloom_render(l: *const f32, r: *const f32, n: usize, rate: f64, params: *const f64, chords: *const f64, n_chords: usize, out_l: *mut f32, out_r: *mut f32, report: *mut f64) -> i32 {
    use modules::bloom::{render, tail, Chord, Params, Pedal, Repedal, Strings, Zone, MAX_SAMPLES};
    if l.is_null() || params.is_null() || out_l.is_null() || report.is_null() || (!r.is_null() && out_r.is_null()) || (n_chords > 0 && chords.is_null()) || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    let v = std::slice::from_raw_parts(params, 16);
    let whole = |x: f64, lo: f64, hi: f64| x.fract() == 0.0 && (lo..=hi).contains(&x);
    if !whole(v[0], 1.0, 16.0) || !(0.0..=1.0).contains(&v[1]) || !(0.5..=24.0).contains(&v[2]) || !(0.1..=8.0).contains(&v[3]) || !(400.0..=480.0).contains(&v[4]) || !whole(v[5], 0.0, 2.0) || !whole(v[6], 0.0, 1.0) || !whole(v[7], 0.0, 2.0) || !(21.0..=108.0).contains(&v[8]) || !(-60.0..=60.0).contains(&v[9]) || !whole(v[10], 0.0, 2.0) || !(0.0..=500.0).contains(&v[11]) || !(0.0..=1000.0).contains(&v[12]) || !whole(v[13], 0.0, 2.0) || !whole(v[14], 0.0, 1.0) || !(0.0..=1.0).contains(&v[15]) {
        return 0;
    }
    if n > MAX_SAMPLES {
        return -2;
    }
    let p = Params {
        partials: v[0] as u32,
        weight: v[1],
        q: v[2],
        decay_s: v[3],
        a4: v[4],
        strings: [Strings::Chord, Strings::Extended, Strings::All][v[5] as usize],
        by_partial: v[6] == 1.0,
        zone: [Zone::Melody, Zone::Root, Zone::Fixed][v[7] as usize],
        zone_key: v[8],
        zone_offset: v[9],
        pedal: [Pedal::Follow, Pedal::Always, Pedal::Off][v[10] as usize],
        lead_ms: v[11],
        lift_ms: v[12],
        repedal: [Repedal::Every, Repedal::Change, Repedal::Never][v[13] as usize],
        reach: v[14] == 1.0,
    };
    let mix = v[15];
    let mut cs: Vec<Chord> = Vec::with_capacity(n_chords);
    if n_chords > 0 {
        let c = std::slice::from_raw_parts(chords, n_chords * 5);
        for k in 0..n_chords {
            let (a, b, root, t, e) = (c[k * 5], c[k * 5 + 1], c[k * 5 + 2], c[k * 5 + 3], c[k * 5 + 4]);
            if !(a >= 0.0 && b > a && a.fract() == 0.0 && b.fract() == 0.0 && whole(root, 0.0, 11.0) && whole(t, 0.0, 4095.0) && whole(e, 0.0, 4095.0)) {
                return 0;
            }
            if cs.last().is_some_and(|q: &Chord| (a as usize) < q.from) {
                return 0;
            }
            // Chords are clamped to the render, so nothing past it can overflow.
            let lim = (n + tail(v[3], rate)) as f64;
            cs.push(Chord { from: a.min(lim) as usize, to: b.min(lim) as usize, root: root as u8, tones: t as u16, extensions: e as u16 });
        }
    }
    let lv = std::slice::from_raw_parts(l, n);
    let mono: Vec<f32> = if r.is_null() { lv.to_vec() } else {
        let rv = std::slice::from_raw_parts(r, n);
        lv.iter().zip(rv.iter()).map(|(a, b)| (a + b) * 0.5).collect()
    };
    // The zone follows the traced pitch: Pitch's own analysis, in MIDI keys.
    let hop = modules::pitch::hop(rate);
    let melody: Vec<f64> = if p.zone == Zone::Melody { modules::pitch::analyse(&mono, rate).iter().map(|f| if f.voiced { f.avg / 100.0 } else { 0.0 }).collect() } else { Vec::new() };
    let (wet, rep) = render(&mono, rate, &p, &cs, &melody, hop);
    let total = n + tail(p.decay_s, rate);
    let write = |dry: &[f32], out: &mut [f32]| {
        for (i, o) in out.iter_mut().enumerate() {
            let d = if i < n { dry[i] } else { 0.0 };
            *o = ((1.0 - mix) * d as f64 + mix * wet[i] as f64) as f32;
        }
    };
    write(lv, std::slice::from_raw_parts_mut(out_l, total));
    if !r.is_null() {
        write(std::slice::from_raw_parts(r, n), std::slice::from_raw_parts_mut(out_r, total));
    }
    let o = std::slice::from_raw_parts_mut(report, 5);
    o[0] = rep.resonators as f64;
    o[1] = rep.strings as f64;
    o[2] = rep.partials as f64;
    o[3] = rep.pedal_down;
    o[4] = rep.ring_db;
    1
}

/// Bloom after Loom B: reads the packed lanes (`[n_dampers, n_bias, n_q, n_decay]`, then each
/// lane's points as (samples on the lanes' axis, value)), checked, into milliseconds. `len` is
/// the buffer's length, which must be the header's and its points' exactly.
unsafe fn bloom_loom_lanes(lanes: *const f64, len: usize, rate: f64) -> Option<[Vec<(f64, f64)>; 4]> {
    if lanes.is_null() {
        return if len == 0 { Some([Vec::new(), Vec::new(), Vec::new(), Vec::new()]) } else { None };
    }
    if len < 4 {
        return None;
    }
    let head = std::slice::from_raw_parts(lanes, 4);
    let mut counts = [0usize; 4];
    for (i, &c) in head.iter().enumerate() {
        if !(c >= 0.0 && c.fract() == 0.0 && c <= 100_000.0) {
            return None;
        }
        counts[i] = c as usize;
    }
    let total: usize = counts.iter().sum();
    // The buffer holds exactly the header and the points it counts.
    if len != 4 + total * 2 {
        return None;
    }
    let pts = std::slice::from_raw_parts(lanes.add(4), total * 2);
    let mut out: [Vec<(f64, f64)>; 4] = [Vec::new(), Vec::new(), Vec::new(), Vec::new()];
    let mut k = 0usize;
    for (li, &c) in counts.iter().enumerate() {
        let mut last = -1.0f64;
        for _ in 0..c {
            let (s, v) = (pts[k * 2], pts[k * 2 + 1]);
            k += 1;
            if !(s >= 0.0 && s.fract() == 0.0 && s >= last && (0.0..=1.0).contains(&v)) || (li == 0 && v != 0.0 && v != 1.0) {
                return None;
            }
            last = s;
            out[li].push((s * 1000.0 / rate, v));
        }
    }
    Some(out)
}

/// Bloom after Loom B: its knobs (`[harmonics, bias, q, decay, dampers, mix, gain dB]`, the knobs
/// 0 to 100 as the artifact's sliders), checked.
unsafe fn bloom_loom_params(params: *const f64) -> Option<(modules::bloom_loom::Params, f64, f64)> {
    if params.is_null() {
        return None;
    }
    let v = std::slice::from_raw_parts(params, 7);
    let whole = |x: f64, lo: f64, hi: f64| x.fract() == 0.0 && (lo..=hi).contains(&x);
    if !whole(v[0], 1.0, 16.0) || !(0.0..=100.0).contains(&v[1]) || !(0.0..=100.0).contains(&v[2]) || !(0.0..=100.0).contains(&v[3]) || !whole(v[4], 0.0, 1.0) || !(0.0..=1.0).contains(&v[5]) || !(-24.0..=30.0).contains(&v[6]) {
        return None;
    }
    let p = modules::bloom_loom::Params { harmonics: v[0] as u32, bias: v[1] / 100.0, q: v[2] / 100.0, decay: v[3] / 100.0, dampers: v[4] == 1.0 };
    Some((p, v[5], v[6]))
}

/// Samples Bloom after Loom B rings on after its clip; 0 when the settings do not read.
#[no_mangle]
pub unsafe extern "C" fn md_bloom_loom_tail(params: *const f64, lanes: *const f64, lanes_len: usize, rate: f64) -> usize {
    if !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    match (bloom_loom_params(params), bloom_loom_lanes(lanes, lanes_len, rate)) {
        (Some((p, _, _)), Some(l)) => modules::bloom_loom::tail(&p, &l[3], rate),
        _ => 0,
    }
}

/// Bloom after Loom B over one or two channels (`n` samples): writes `total` samples per channel,
/// the clip and its resonance blended as the artifact's export, and, when `wet_out` is given, the
/// resonance alone times its gain (what "Resonance only" plays). `strings` holds 88 bytes, 1 for a
/// string switched on. `lanes` holds `lanes_len` values: four counts, then (sample, value) pairs
/// on the lanes' own axis, where the input's first sample sits at `origin` (a whole number of
/// samples, below zero where a clip's fade reaches before its source). `total` must be `n`
/// plus `md_bloom_loom_tail`. Returns 1, 0 when an input does not read, −2 past ten minutes at
/// 48 kHz. `report`: resonators, strings.
#[no_mangle]
/// `follow` (owner's list, 2026-12-20, "Follow chords"), when not null, holds `follow_len` values:
/// entries of 89, a time in samples on the lanes' axis (whole, in order) then 88 values 0 or 1, the
/// strings on from then; the strings then follow it in place of `strings`.
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_bloom_loom_render(l: *const f32, r: *const f32, n: usize, rate: f64, params: *const f64, strings: *const u8, lanes: *const f64, lanes_len: usize, origin: f64, out_l: *mut f32, out_r: *mut f32, total: usize, wet_out: *mut f32, report: *mut f64, follow: *const f64, follow_len: usize) -> i32 {
    use modules::bloom_loom::{blend, mono_sum, render_follow, tail, Lanes, MAX_SAMPLES, STRINGS};
    if l.is_null() || strings.is_null() || out_l.is_null() || report.is_null() || (!r.is_null() && out_r.is_null()) || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    if n > MAX_SAMPLES {
        return -2;
    }
    let (Some((p, mix, gain_db)), Some(ln)) = (bloom_loom_params(params), bloom_loom_lanes(lanes, lanes_len, rate)) else {
        return 0;
    };
    // The origin is a whole sample, well inside what a double counts exactly.
    if total != n + tail(&p, &ln[3], rate) || !(origin.fract() == 0.0 && origin.abs() < 4.0e15) {
        return 0;
    }
    let sv = std::slice::from_raw_parts(strings, STRINGS);
    if sv.iter().any(|&b| b > 1) {
        return 0;
    }
    let mut on = [false; STRINGS];
    for (o, &b) in on.iter_mut().zip(sv.iter()) {
        *o = b == 1;
    }
    let lv = std::slice::from_raw_parts(l, n);
    let rv = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    let mid = mono_sum(lv, rv);
    let mut sched: Vec<(f64, [bool; STRINGS])> = Vec::new();
    if !follow.is_null() {
        if follow_len % (STRINGS + 1) != 0 || follow_len > (STRINGS + 1) * 100_000 {
            return 0;
        }
        let fv = std::slice::from_raw_parts(follow, follow_len);
        let mut last = f64::NEG_INFINITY;
        for e in fv.chunks(STRINGS + 1) {
            let at = e[0];
            if !(at.fract() == 0.0 && at.abs() < 4.0e15 && at >= last) || e[1..].iter().any(|&b| b != 0.0 && b != 1.0) {
                return 0;
            }
            last = at;
            let mut set = [false; STRINGS];
            for (o, &b) in set.iter_mut().zip(e[1..].iter()) {
                *o = b == 1.0;
            }
            sched.push((at * 1000.0 / rate, set));
        }
    }
    let lanes = Lanes { dampers: &ln[0], bias: &ln[1], q: &ln[2], decay: &ln[3] };
    let (wet, rep) = render_follow(&mid, rate, &p, &on, &lanes, total, origin, if follow.is_null() { None } else { Some(&sched) });
    blend(lv, &wet, mix, gain_db, std::slice::from_raw_parts_mut(out_l, total));
    if let Some(rv) = rv {
        blend(rv, &wet, mix, gain_db, std::slice::from_raw_parts_mut(out_r, total));
    }
    if !wet_out.is_null() {
        blend(&[], &wet, 1.0, gain_db, std::slice::from_raw_parts_mut(wet_out, total));
    }
    let o = std::slice::from_raw_parts_mut(report, 2);
    o[0] = rep.resonators as f64;
    o[1] = rep.strings as f64;
    1
}

/// Spectral Attenuator (p. 47) over one or two channels. `params`: 10 values (depth 0–1,
/// threshold dB 2–20, speed 0–1, sharpness 1/16–1/2 octave, low Hz, high Hz, coupled 0/1,
/// mix 0–1, trim dB −12 to 12, version 0 version one, 1 the High-End Tamer artifact's Print,
/// 2 its Live). The outputs are `n` long. `report`: 13 values (peak cut dB, mean cut dB, mark
/// count, four (Hz, dB) pairs, the level change in dB, the largest sample taken out).
/// `pics`: `3 × cols × 240` bytes, the cut (tenths of a dB), then the input's and the output's
/// spectrum (0 to 255 over −120 to 0 dB), each `cols × 240` with row 0 at 1 kHz. Returns 1, 0
/// when a value is out of range, −2 when the input is longer than the module takes or its
/// detector table would pass `MAX_TABLE`, −3 when the memory for a buffer cannot be had (the
/// outputs may then hold part of the input and are to be thrown away; the report and the
/// pictures are not written). An empty input renders as nothing, with a zero report.
///
/// # Safety
/// `l` (and `r` unless null) must point to `n` f32; `out_l` (and `out_r` when `r` is not null)
/// to `n` f32; `params` to 10 f64, `report` to 13 f64 and `pics` to `3 × cols × 240` bytes;
/// `pics` overlaps none of the others.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_spectral_render(l: *const f32, r: *const f32, n: usize, rate: f64, params: *const f64, out_l: *mut f32, out_r: *mut f32, report: *mut f64, pics: *mut u8, cols: usize) -> i32 {
    use modules::spectral::{render, table_len, Params, Version, MAX_SAMPLES, MAX_TABLE, ROWS};
    if l.is_null() || params.is_null() || out_l.is_null() || report.is_null() || (!r.is_null() && out_r.is_null()) || (cols > 0 && pics.is_null()) || cols > 4096 || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    let v = std::slice::from_raw_parts(params, 10);
    if !(0.0..=1.0).contains(&v[0]) || !(2.0..=20.0).contains(&v[1]) || !(0.0..=1.0).contains(&v[2]) || !(0.0625..=0.5).contains(&v[3]) || !(v[4] > 0.0 && v[4].is_finite()) || !(v[5] > v[4] && v[5].is_finite()) || !(v[6] == 0.0 || v[6] == 1.0) || !(0.0..=1.0).contains(&v[7]) || !(-12.0..=12.0).contains(&v[8]) || !(v[9] == 0.0 || v[9] == 1.0 || v[9] == 2.0) {
        return 0;
    }
    // What is written must share memory with nothing else it reads or writes.
    let mut outs: Vec<(*const f32, usize)> = vec![(out_l as *const f32, n), (report as *const f32, 26)];
    if !r.is_null() {
        outs.push((out_r as *const f32, n));
    }
    if cols > 0 {
        outs.push((pics as *const f32, (3 * cols * ROWS).div_ceil(4)));
    }
    let ins = [(l, n), (r, if r.is_null() { 0 } else { n }), (params as *const f32, 20)];
    for (i, &o) in outs.iter().enumerate() {
        if ins.iter().any(|&x| overlaps(o, x)) || outs[i + 1..].iter().any(|&x| overlaps(o, x)) {
            return 0;
        }
    }
    let version = [Version::One, Version::Print, Version::Live][v[9] as usize];
    let p = Params { depth: v[0], threshold_db: v[1], speed: v[2], sharpness: v[3], lo: v[4], hi: v[5], coupled: v[6] == 1.0, mix: v[7], trim_db: v[8], version };
    // A range above the rate's Nyquist frequency is simply empty: the render returns its input.
    if n > MAX_SAMPLES || table_len(n, rate, &p, !r.is_null()) > MAX_TABLE {
        return -2;
    }
    let lv = std::slice::from_raw_parts(l, n);
    let rv = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    let ol = std::slice::from_raw_parts_mut(out_l, n);
    let or = if r.is_null() { None } else { Some(std::slice::from_raw_parts_mut(out_r, n)) };
    let Some(rep) = render(lv, rv, rate, &p, ol, or, cols) else {
        return -3;
    };
    let o = std::slice::from_raw_parts_mut(report, 13);
    o.fill(0.0);
    o[0] = rep.peak_db;
    o[1] = rep.mean_db;
    o[2] = rep.marks.len().min(4) as f64;
    for (k, &(f, d)) in rep.marks.iter().take(4).enumerate() {
        o[3 + k * 2] = f;
        o[4 + k * 2] = d;
    }
    o[11] = rep.level_db;
    o[12] = rep.removed_peak;
    if cols > 0 {
        let one = cols * ROWS;
        let c = std::slice::from_raw_parts_mut(pics, 3 * one);
        for (k, pic) in [&rep.cut, &rep.spec_in, &rep.spec_out].into_iter().enumerate() {
            let m = pic.len().min(one);
            c[k * one..k * one + m].copy_from_slice(&pic[..m]);
        }
    }
    1
}

/// Delay's parameters from 7 values (mode 0 mono 1 stereo 2 ping-pong, left and right in whole
/// samples, feedback, low cut Hz, high cut Hz, mix), or None when one is out of range.
fn delay_params(v: &[f64], rate: f64) -> Option<modules::delay::Params> {
    use modules::delay::{Mode, Params, MAX_FEEDBACK, MAX_MS};
    let most = libm::ceil(MAX_MS * rate / 1000.0);
    let side = |x: f64| x.fract() == 0.0 && (1.0..=most).contains(&x);
    let cut = |x: f64| x == 0.0 || (20.0..=20_000.0).contains(&x);
    if !(v[0] == 0.0 || v[0] == 1.0 || v[0] == 2.0) || !side(v[1]) || !side(v[2]) || !(0.0..=MAX_FEEDBACK).contains(&v[3]) || !cut(v[4]) || !cut(v[5]) || !(0.0..=1.0).contains(&v[6]) {
        return None;
    }
    Some(Params { mode: [Mode::Mono, Mode::Stereo, Mode::PingPong][v[0] as usize], left: v[1] as usize, right: v[2] as usize, feedback: v[3], low_cut: v[4], high_cut: v[5], mix: v[6] })
}

/// Samples Delay rings on after its input, or 0 when a value is out of range.
///
/// # Safety
/// `params` must point to 7 f64 (as for `md_delay_render`).
#[no_mangle]
pub unsafe extern "C" fn md_delay_tail(params: *const f64, rate: f64) -> usize {
    if params.is_null() || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    delay_params(std::slice::from_raw_parts(params, 7), rate).map_or(0, |p| modules::delay::tail(&p))
}

/// Delay (docs/spec/modules/delay.md) over one or two channels. `params`: 7 values as for
/// `delay_params`. The outputs are stereo and `n + md_delay_tail` long. Returns 1, 0 when a value
/// is out of range, −2 when the clip and its tail are longer than Delay takes.
///
/// # Safety
/// `l` (and `r` unless null) must point to `n` f32; `out_l` and `out_r` to `n + md_delay_tail`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_delay_render(l: *const f32, r: *const f32, n: usize, rate: f64, params: *const f64, out_l: *mut f32, out_r: *mut f32) -> i32 {
    if l.is_null() || params.is_null() || out_l.is_null() || out_r.is_null() || !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    let Some(p) = delay_params(std::slice::from_raw_parts(params, 7), rate) else { return 0 };
    let Some(total) = n.checked_add(modules::delay::tail(&p)) else { return -2 };
    if n > modules::delay::MAX_SAMPLES || total > modules::delay::MAX_SAMPLES {
        return -2;
    }
    let lv = std::slice::from_raw_parts(l, n);
    let rv = if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) };
    modules::delay::render(lv, rv, rate, &p, std::slice::from_raw_parts_mut(out_l, total), std::slice::from_raw_parts_mut(out_r, total));
    1
}

/// Tape start over the first `start` and tape stop over the last `stop` samples of `x` into `out`
/// (both `n` long). Returns 1, or 0 when a pointer is null.
///
/// # Safety
/// `x` and `out` must point to `n` f32 each and must not overlap.
#[no_mangle]
pub unsafe extern "C" fn md_tape(x: *const f32, n: usize, start: usize, stop: usize, out: *mut f32) -> u32 {
    if x.is_null() || out.is_null() {
        return 0;
    }
    modules::tools::tape(std::slice::from_raw_parts(x, n), start, stop, std::slice::from_raw_parts_mut(out, n));
    1
}

/// Flip the sign of `n` samples in place.
///
/// # Safety
/// `x` must point to `n` f32.
#[no_mangle]
pub unsafe extern "C" fn md_invert(x: *mut f32, n: usize) {
    if !x.is_null() {
        modules::tools::invert(std::slice::from_raw_parts_mut(x, n));
    }
}

/// Reverse `n` samples in place.
///
/// # Safety
/// `x` must point to `n` f32.
#[no_mangle]
pub unsafe extern "C" fn md_reverse(x: *mut f32, n: usize) {
    if !x.is_null() {
        modules::tools::reverse(std::slice::from_raw_parts_mut(x, n));
    }
}

/// Bounce `n` samples in place to `bits` (8, 12, 16 or 24) with seeded TPDF dither, `side` 0 or 1
/// giving each side its own noise. Returns 1, 0 for another depth, −1 for a bad seed or side
/// (nothing changes).
///
/// # Safety
/// `x` must point to `n` f32.
#[no_mangle]
pub unsafe extern "C" fn md_requantize(x: *mut f32, n: usize, bits: u32, seed: f64, side: u32) -> i32 {
    if x.is_null() || !(seed >= 0.0 && seed.fract() == 0.0 && seed < 9.0e15) || side > 1 {
        return -1;
    }
    modules::tools::requantize(std::slice::from_raw_parts_mut(x, n), bits, seed as u64, side as u64) as i32
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Pitch at the boundary: what does not read is refused with −1, never a trap.
    unsafe fn pitch(l: &mut [f32], rate: f64, params: [f64; 5], curves: &[f64]) -> i32 {
        let frames = md_pitch_frames(l.len(), rate).max(1);
        let mut track = vec![0f64; frames * 3];
        let mut notes = vec![0f64; 64 * 5];
        md_pitch_render(l.as_mut_ptr(), core::ptr::null_mut(), l.len(), rate, params.as_ptr(), core::ptr::null(), 0, core::ptr::null(), 0, if curves.is_empty() { core::ptr::null() } else { curves.as_ptr() }, curves.len(), track.as_mut_ptr(), notes.as_mut_ptr(), 64)
    }

    #[test]
    fn pitch_refuses_curves_that_do_not_read_and_never_traps() {
        let mut x: Vec<f32> = (0..4_800).map(|i| (libm::sin(i as f64 * 0.03) * 0.2) as f32).collect();
        let p = [1.0, 0.0, 0.0, 0.0, 0.0];
        unsafe {
            // A node count past what the values hold, however large.
            assert_eq!(pitch(&mut x, 48_000.0, p, &[2.0, 0.0, 60.0, 100.0, 60.0, 1e300]), -1);
            assert_eq!(pitch(&mut x, 48_000.0, p, &[1e300, 0.0, 60.0, 100.0, 60.0]), -1);
            assert_eq!(pitch(&mut x, 48_000.0, p, &[3.0, 0.0, 60.0, 100.0, 60.0]), -1);
            // Points out of order, off whole samples, or off the keys.
            assert_eq!(pitch(&mut x, 48_000.0, p, &[2.0, 100.0, 60.0, 100.0, 61.0]), -1);
            assert_eq!(pitch(&mut x, 48_000.0, p, &[2.0, 0.5, 60.0, 100.0, 61.0]), -1);
            assert_eq!(pitch(&mut x, 48_000.0, p, &[2.0, 0.0, 60.0, 100.0, 128.0]), -1);
            // A method or target that is not one.
            assert_eq!(pitch(&mut x, 48_000.0, [1.0, 0.0, 0.0, 2.0, 0.0], &[]), -1);
            assert_eq!(pitch(&mut x, 48_000.0, [1.0, 0.0, 3.0, 0.0, 0.0], &[]), -1);
        }
    }

    #[test]
    fn the_loudness_line_refuses_what_does_not_fit_and_writes_nothing() {
        let n = 9_600;
        let mut x: Vec<f32> = (0..n).map(|i| (libm::sin(i as f64 * 0.13) * 0.1) as f32).collect();
        let keep = x.clone();
        let mut st = vec![1.0f32; 2];
        let mut int = 1.0f64;
        unsafe {
            // A sound call: two blocks of 4 800 at 48 kHz, both written.
            assert_eq!(md_loudness_series(x.as_ptr(), core::ptr::null(), n, 48_000.0, st.as_mut_ptr(), 2, &mut int), 2);
            assert!(st.iter().all(|v| v.is_finite() && *v < 0.0) && int < 0.0);
            assert_eq!(md_loudness_block(48_000.0), 4_800);
            assert_eq!(md_loudness_block(44_100.0), 4_410);
            assert_eq!(md_loudness_block(f64::NAN), 0);
            // The series written over the samples it reads, with a cap whose byte count wraps.
            let p = x.as_mut_ptr();
            assert_eq!(md_loudness_series(p, core::ptr::null(), n, 48_000.0, p, usize::MAX / 2, &mut int), 0);
            assert_eq!(md_loudness_series(p, core::ptr::null(), n, 48_000.0, p, 2, &mut int), 0);
            assert_eq!(md_loudness_series(p, core::ptr::null(), usize::MAX / 2, 48_000.0, st.as_mut_ptr(), 2, &mut int), 0);
            // The integrated loudness written into the samples, or a rate no project has.
            let inside = (p as *mut u8).add(64) as *mut f64;
            assert_eq!(md_loudness_series(p, core::ptr::null(), n, 48_000.0, st.as_mut_ptr(), 2, inside), 0);
            assert_eq!(md_loudness_series(p, core::ptr::null(), n, f64::NAN, st.as_mut_ptr(), 2, &mut int), 0);
        }
        assert_eq!(x, keep);
    }

    /// The Quad Chorus artifact's defaults as the boundary takes them, over a 4 800-sample host,
    /// and its speed lane and four flat level lanes.
    fn quad_values() -> (Vec<f64>, Vec<f64>) {
        let mut v = vec![0.0; CHORUS_Q_PARAMS];
        v[..4].copy_from_slice(&[1.0; 4]);
        v[20] = 0.5;
        v[21] = 0.5;
        v[22..46].copy_from_slice(&[0.25; 24]);
        v[46..53].copy_from_slice(&[0.0, 0.0, 0.0, 100.0, 20_000.0, 1.0, 0.45]);
        v[53..63].copy_from_slice(&[0.0, 28.0, 10.0, 0.6, 2.0, 0.25, 25.0, 200.0, 0.6, 1.0]);
        v[63..72].copy_from_slice(&[8.0, 12.0, 22.0, 10.0, 5.6, 1.5, 0.8, 1.0, 1.0]);
        v[72..80].copy_from_slice(&[0.7, 0.0, 2.5, 13.0, 2.0, 1.0, 0.25, 0.0]);
        v[80..88].copy_from_slice(&[1.0, 0.0, 0.2, 800.0, -0.6, 0.7, 0.6, 0.7]);
        v[89] = 4_800.0;
        let mut shape = vec![3.0, 0.0, 1.0, 0.375, 2.0, 0.75, 1.0];
        for _ in 0..4 {
            shape.extend_from_slice(&[2.0, 0.0, 0.0, 1.0, 0.0]);
        }
        (v, shape)
    }

    /// One render at the boundary into buffers filled with 7: what it returns, and whether every
    /// buffer still holds only 7 (nothing written).
    unsafe fn quad(x: &[f32], n: usize, rate: f64, v: &[f64], shape: &[f64], total_off: isize, traces_off: isize) -> (i32, bool) {
        let tail = md_chorus_quad_tail(rate, v.as_ptr(), shape.as_ptr(), shape.len());
        let total = ((n + tail) as isize + total_off) as usize;
        let tl = |hz| md_chorus_quad_trace_len(n, rate, hz);
        let nt = ((5 * 1200 + 2 * tl(200.0) + v[63].clamp(2.0, 24.0) as usize * tl(50.0) + 4 * tl(100.0)) as isize + traces_off) as usize;
        let (mut ol, mut or, mut wl, mut wr) = (vec![7f32; total], vec![7f32; total], vec![7f32; total], vec![7f32; total]);
        let mut rep = vec![7f64; CHORUS_Q_REPORT];
        let mut tr = vec![7f32; nt];
        let got = md_chorus_quad_render(x.as_ptr(), core::ptr::null(), n, rate, 0.0, v.as_ptr(), shape.as_ptr(), shape.len(), core::ptr::null(), 0, ol.as_mut_ptr(), or.as_mut_ptr(), wl.as_mut_ptr(), wr.as_mut_ptr(), total, rep.as_mut_ptr(), tr.as_mut_ptr(), nt);
        let untouched = [&ol, &or, &wl, &wr, &tr].iter().all(|b| b.iter().all(|s| *s == 7.0)) && rep.iter().all(|s| *s == 7.0);
        (got, untouched)
    }

    /// One sound render at the boundary: its report.
    unsafe fn quad_report(x: &[f32], n: usize, rate: f64, v: &[f64], shape: &[f64]) -> Vec<f64> {
        let total = n + md_chorus_quad_tail(rate, v.as_ptr(), shape.as_ptr(), shape.len());
        let tl = |hz| md_chorus_quad_trace_len(n, rate, hz);
        let nt = 5 * 1200 + 2 * tl(200.0) + v[63].clamp(2.0, 24.0) as usize * tl(50.0) + 4 * tl(100.0);
        let (mut ol, mut or) = (vec![0f32; total], vec![0f32; total]);
        let mut rep = vec![0f64; CHORUS_Q_REPORT];
        let mut tr = vec![0f32; nt];
        let got = md_chorus_quad_render(x.as_ptr(), core::ptr::null(), n, rate, 0.0, v.as_ptr(), shape.as_ptr(), shape.len(), core::ptr::null(), 0, ol.as_mut_ptr(), or.as_mut_ptr(), core::ptr::null_mut(), core::ptr::null_mut(), total, rep.as_mut_ptr(), tr.as_mut_ptr(), nt);
        assert_eq!(got, 1);
        rep
    }

    #[test]
    fn the_quad_chorus_refuses_what_does_not_read_and_writes_nothing() {
        let n = 4_800;
        let x: Vec<f32> = (0..n).map(|i| (libm::sin(i as f64 * 0.05) * 0.3) as f32).collect();
        let (v, shape) = quad_values();
        unsafe {
            // A sound call renders and reports the Doubler's delay.
            let (got, untouched) = quad(&x, n, 48_000.0, &v, &shape, 0, 0);
            assert_eq!((got, untouched), (1, false));
            let mut out = [7f64; CHORUS_Q_NEGOTIATE];
            assert_eq!(md_chorus_quad_negotiate(v.as_ptr(), shape.as_ptr(), shape.len(), out.as_mut_ptr()), 1);
            // The Chorus module's two voices as the render sweeps them, and zeros after.
            let p = chorus_quad_params(v.as_ptr(), shape.as_ptr(), shape.len()).unwrap();
            let want = modules::chorus_quad::chorus_voices(&modules::chorus_quad::separated_sweep(&p, &modules::chorus_quad::sep_offsets(&p)));
            assert_eq!(want.len(), 2);
            for (k, (f, ph, centre)) in want.iter().enumerate() {
                assert_eq!(&out[20 + 3 * k..23 + 3 * k], &[*f, *ph, *centre]);
            }
            assert!(out[26..].iter().all(|x| *x == 0.0));
            // Separate on, with the Chorus's delay where the Doubler's sits: Separate moves it 7 ms
            // earlier, and the middle of three voices sits exactly on the delay the render reports.
            let mut w = v.clone();
            w[47] = 1.0;
            w[75] = 28.0;
            w[76] = 3.0;
            assert_eq!(md_chorus_quad_negotiate(w.as_ptr(), shape.as_ptr(), shape.len(), out.as_mut_ptr()), 1);
            assert_eq!(out[2], -7.0);
            assert_eq!(out[25], 21.0);
            let rep = quad_report(&x, n, 48_000.0, &w, &shape);
            assert_eq!(rep[2], out[25]);
            assert_eq!(rep[6], out[2]);
            assert!(out[29..].iter().all(|x| *x == 0.0));
            // Synced to a whole note: the first voice's cycles a beat.
            w[73] = 4.0;
            assert_eq!(md_chorus_quad_negotiate(w.as_ptr(), shape.as_ptr(), shape.len(), out.as_mut_ptr()), 1);
            assert_eq!(out[20], 7.0 / 32.0);
            // Settings that do not read: a flag, a territory node, a range, a whole number, the span.
            // (A sync of beats per cycle is 0, free, or at least a 32nd note: never so small the
            // rate runs to infinity.)
            for (i, bad) in [(0, 0.5), (22, 0.3), (49, 10.0), (63, 25.0), (63, 7.5), (62, 1.5), (72, f64::NAN), (73, 5e-324), (73, 0.1), (89, 0.0), (88, -1.0)] {
                let mut w = v.clone();
                w[i] = bad;
                assert_eq!(md_chorus_quad_tail(48_000.0, w.as_ptr(), shape.as_ptr(), shape.len()), 0, "value {i}");
                assert_eq!(quad(&x, n, 48_000.0, &w, &shape, 0, 0), (0, true), "value {i}");
                assert_eq!(md_chorus_quad_negotiate(w.as_ptr(), shape.as_ptr(), shape.len(), out.as_mut_ptr()), 0);
            }
            // Lanes that do not read: a first change off the start, a speed that is none, changes
            // out of order, a lane of one node, a lane that ends early, values left over or
            // missing, counts past any size.
            let mut lanes = Vec::new();
            for (i, bad) in [(1, 0.1), (2, 3.0), (3, 0.0), (7, 1.0), (10, 0.9), (0, 1e300), (7, 1e300)] {
                let mut s = shape.clone();
                s[i] = bad;
                lanes.push(s);
            }
            lanes.push([shape.clone(), vec![0.0]].concat());
            lanes.push(shape[..shape.len() - 1].to_vec());
            for s in lanes.iter() {
                assert_eq!(md_chorus_quad_tail(48_000.0, v.as_ptr(), s.as_ptr(), s.len()), 0, "{s:?}");
                assert_eq!(quad(&x, n, 48_000.0, &v, s, 0, 0).1, true, "{s:?}");
            }
            // Buffers of the wrong size, a rate no project has.
            assert_eq!(quad(&x, n, 48_000.0, &v, &shape, 1, 0), (0, true));
            assert_eq!(quad(&x, n, 48_000.0, &v, &shape, 0, -1), (0, true));
            assert_eq!(md_chorus_quad_tail(f64::NAN, v.as_ptr(), shape.as_ptr(), shape.len()), 0);
            // Past five minutes at 48 kHz: refused before anything is read.
            let tail = md_chorus_quad_tail(48_000.0, v.as_ptr(), shape.as_ptr(), shape.len());
            let big = modules::chorus_quad::MAX_SAMPLES + 1;
            let mut o = [0f32; 1];
            let mut rep = [0f64; CHORUS_Q_REPORT];
            assert_eq!(md_chorus_quad_render(x.as_ptr(), core::ptr::null(), big, 48_000.0, 0.0, v.as_ptr(), shape.as_ptr(), shape.len(), core::ptr::null(), 0, o.as_mut_ptr(), o.as_mut_ptr(), core::ptr::null_mut(), core::ptr::null_mut(), big + tail, rep.as_mut_ptr(), o.as_mut_ptr(), 1), -2);
            // An output over the input.
            let total = n + tail;
            let mut buf = vec![0f32; total];
            buf[..n].copy_from_slice(&x);
            let mut or = vec![0f32; total];
            let mut tr = vec![0f32; 5 * 1200 + 2 * 20 + 8 * 5 + 4 * 10];
            let p = buf.as_mut_ptr();
            assert_eq!(md_chorus_quad_render(p, core::ptr::null(), n, 48_000.0, 0.0, v.as_ptr(), shape.as_ptr(), shape.len(), core::ptr::null(), 0, p, or.as_mut_ptr(), core::ptr::null_mut(), core::ptr::null_mut(), total, rep.as_mut_ptr(), tr.as_mut_ptr(), tr.len()), 0);
        }
    }

    #[test]
    fn pitch_takes_a_clip_shorter_than_one_frame_with_a_curve_on_either_method() {
        unsafe {
            for method in [0.0, 1.0] {
                let mut x: Vec<f32> = (0..300).map(|i| (libm::sin(i as f64 * 0.03) * 0.2) as f32).collect();
                let r = pitch(&mut x, 48_000.0, [1.0, 0.0, 0.0, method, 0.0], &[2.0, 0.0, 60.0, 299.0, 60.0]);
                assert!(r >= 0, "method {method}: {r}");
            }
        }
    }

    /// The Quad Reverb artifact's Warm hall, with a short hall and plate and the tiled room.
    fn reverb_values() -> Vec<f64> {
        let mut v = vec![0.5, 45.0, 50.0, 0.25, 0.5, 0.72, 0.5, 0.6, 0.7, 0.35, 1.3, 0.5, 30.0, 7.0, 0.0, 0.5, 0.2, 0.3, 0.4, 0.3, 0.35, 0.7, 0.65, 3.0, 3.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 5.0, 0.62, 0.5];
        v.extend_from_slice(&[0.0; 12]);
        v.extend_from_slice(&[0.0, 1.0, 2.0, 3.0]);
        for n in [[0.55, 0.05, 0.30, 0.10], [0.40, 0.15, 0.30, 0.15], [0.15, 0.30, 0.30, 0.25], [0.05, 0.40, 0.20, 0.35], [0.02, 0.45, 0.13, 0.40], [0.01, 0.47, 0.12, 0.40]] {
            v.extend_from_slice(&n);
        }
        v.extend_from_slice(&[0.25; 24]);
        v.extend_from_slice(&[0.0, 0.0, 0.35, 0.0, 3.0, 90.0, 20.0, 20000.0, 1.0, 0.0, 0.3]);
        assert_eq!(v.len(), modules::reverb_quad::PARAMS);
        v
    }

    #[test]
    fn the_quad_reverb_takes_only_its_own_responses_and_refuses_what_does_not_fit() {
        use modules::reverb_quad::{PARAMS, REPORT};
        let null = core::ptr::null::<f32>();
        unsafe {
            let v = reverb_values();
            let rate = 48_000.0;
            let irs: Vec<*mut ReverbQuadIr> = (0..4).map(|e| md_reverb_quad_ir(e, v.as_ptr(), PARAMS, rate, null, null, 0)).collect();
            assert!(irs.iter().all(|h| !h.is_null()));
            // Not a fifth engine, not a rate outside a project's, not a file's one side.
            assert!(md_reverb_quad_ir(4, v.as_ptr(), PARAMS, rate, null, null, 0).is_null());
            assert!(md_reverb_quad_ir(0, v.as_ptr(), PARAMS, 4_000.0, null, null, 0).is_null());
            let x = [0.5f32; 300];
            assert!(md_reverb_quad_ir(3, v.as_ptr(), PARAMS, rate, x.as_ptr(), null, 300).is_null());
            for (i, bad) in [(112, 1.5), (111, -201.0), (50, 1.0), (24, 5.5), (13, -1.0)] {
                let mut w = v.clone();
                w[i] = bad;
                assert!(md_reverb_quad_ir(0, w.as_ptr(), PARAMS, rate, null, null, 0).is_null(), "value {i}");
            }
            // A Space from a file needs the file.
            let mut f = v.clone();
            f[24] = 5.0;
            assert!(md_reverb_quad_ir(3, f.as_ptr(), PARAMS, rate, null, null, 0).is_null());
            let file = md_reverb_quad_ir(3, f.as_ptr(), PARAMS, rate, x.as_ptr(), x.as_ptr(), 300);
            assert!(!file.is_null());
            // Engines in the wrong places, a response for other settings or another rate: refused.
            let p = |a: usize, b: usize, c: usize, d: usize, w: &[f64], r: f64| md_reverb_quad_prepare(irs[a], irs[b], irs[c], irs[d], w.as_ptr(), PARAMS, r);
            assert!(p(1, 0, 2, 3, &v, rate).is_null());
            assert!(p(0, 1, 2, 3, &v, 44_100.0).is_null());
            assert!(md_reverb_quad_prepare(irs[0], irs[1], irs[2], file, v.as_ptr(), PARAMS, rate).is_null());
            let mut room = v.clone();
            room[0] = 0.4;
            assert!(p(0, 1, 2, 3, &room, rate).is_null());
            // The Balance pad, territory and output stage need no new responses.
            let mut pad = v.clone();
            pad[36] = 0.2;
            pad[60] = 0.3;
            let other = p(0, 1, 2, 3, &pad, rate);
            assert!(!other.is_null());
            let h = p(0, 1, 2, 3, &v, rate);
            assert!(!h.is_null());
            let mut rep = vec![0.0; REPORT];
            assert_eq!(md_reverb_quad_report(h, rep.as_mut_ptr()), MD_OK);
            assert_eq!((rep[0], rep[5], rep[16], rep[32]), (1.0, 1.0, 0.0, 1.0));
            assert!(rep[48..].iter().all(|c| c.is_finite() && *c >= 0.0) && rep[48..].iter().any(|&c| c > 0.0));
            // Settings for another response are refused; the output stage alone is this one's.
            let tail = md_reverb_quad_tail(h, v.as_ptr(), PARAMS);
            assert!(tail > 0.0);
            assert_eq!(md_reverb_quad_tail(h, pad.as_ptr(), PARAMS), -1.0);
            let mut out_stage = v.clone();
            out_stage[111] = 100.0;
            assert_eq!(md_reverb_quad_tail(h, out_stage.as_ptr(), PARAMS), tail + 4800.0);
            let n = 4_800;
            let total = n + tail as usize;
            let (il, ir) = (vec![0.1f32; n], vec![0.05f32; n]);
            let (mut ol, mut or) = (vec![7f32; total], vec![7f32; total]);
            let r = |pp: &[f64], ol: &mut [f32], or: &mut [f32], len: usize| md_reverb_quad_render(h, pp.as_ptr(), PARAMS, il.as_ptr(), ir.as_ptr(), n, ol.as_mut_ptr(), or.as_mut_ptr(), len, core::ptr::null_mut(), core::ptr::null_mut());
            assert_eq!(r(&pad, &mut ol, &mut or, total), 1);
            assert_eq!(r(&v, &mut ol, &mut or, total - 1), 2);
            assert!(ol.iter().all(|&s| s == 7.0));
            assert_eq!(md_reverb_quad_render(h, v.as_ptr(), PARAMS, ol.as_ptr(), ir.as_ptr(), n, ol.as_mut_ptr(), or.as_mut_ptr(), total, core::ptr::null_mut(), core::ptr::null_mut()), 2);
            assert!(ol.iter().all(|&s| s == 7.0));
            assert_eq!(r(&v, &mut ol, &mut or, total), MD_OK);
            assert!(ol.iter().all(|s| s.is_finite()) && ol.iter().any(|&s| s != 7.0));
            // The window's stage: its grid, then the input's band powers and each engine's.
            let cols = md_reverb_quad_stage_cols(total, rate);
            assert_eq!((cols, md_reverb_quad_stage_step(total, rate)), (total.div_ceil(2048), 2048));
            assert_eq!(md_reverb_quad_stage_cols(total, 4_000.0), 0);
            let size = 5 * cols * modules::reverb_quad::STAGE_BANDS;
            let mut st = vec![7f32; size];
            let s = |st: &mut [f32], len: usize| md_reverb_quad_stage(h, il.as_ptr(), ir.as_ptr(), n, total, st.as_mut_ptr(), len);
            assert_eq!(md_reverb_quad_stage(core::ptr::null(), il.as_ptr(), ir.as_ptr(), n, total, st.as_mut_ptr(), size), 1);
            assert_eq!(s(&mut st, size - 1), 2);
            assert!(st.iter().all(|&x| x == 7.0));
            assert_eq!(md_reverb_quad_stage(h, st.as_ptr(), ir.as_ptr(), n, total, st.as_mut_ptr(), size), 2);
            assert_eq!(s(&mut st, size), MD_OK);
            assert!(st.iter().all(|x| x.is_finite() && *x >= 0.0) && st[size / 5..].iter().any(|&x| x > 0.0));
            // The Space view's picture: a library space, a file, and what does not read.
            let mut pk = vec![0.0f64; modules::reverb_quad::SPACE_PEAKS];
            assert!((md_reverb_quad_space_peaks(3, rate, null, null, 0, pk.as_mut_ptr()) - 1.955).abs() < 1e-9);
            assert_eq!(pk.iter().cloned().fold(0.0, f64::max), 1.0);
            assert_eq!(md_reverb_quad_space_peaks(5, rate, x.as_ptr(), x.as_ptr(), 300, pk.as_mut_ptr()), 300.0 / rate);
            assert_eq!(md_reverb_quad_space_peaks(5, rate, null, null, 0, pk.as_mut_ptr()), -1.0);
            assert_eq!(md_reverb_quad_space_peaks(5, rate, x.as_ptr(), null, 300, pk.as_mut_ptr()), -1.0);
            assert_eq!(md_reverb_quad_space_peaks(3, 4_000.0, null, null, 0, pk.as_mut_ptr()), -1.0);
            assert_eq!(md_reverb_quad_space_peaks(7, rate, null, null, 0, pk.as_mut_ptr()), -1.0);
            // A picture written over the file it reads is refused, and nothing is written.
            let mut shared = vec![0.25f64; modules::reverb_quad::SPACE_PEAKS + 150];
            let at = shared.as_mut_ptr();
            let side = (at as *const f32).add(2);
            assert_eq!(md_reverb_quad_space_peaks(5, rate, side, x.as_ptr(), 300, at), -1.0);
            assert_eq!(md_reverb_quad_space_peaks(5, rate, x.as_ptr(), side, 300, at), -1.0);
            assert!(shared.iter().all(|&v| v == 0.25));
            for x in [h, other] {
                md_reverb_quad_free(x);
            }
            for x in irs.into_iter().chain([file]) {
                md_reverb_quad_ir_free(x);
            }
        }
    }

    #[test]
    fn noise_render_reports_draws_and_refuses_what_overlaps() {
        let rate = 48_000.0;
        let n = 96_000;
        // A 1 kHz hum under seeded hiss, with a 300 Hz note in the second half.
        let mut seed = 7u32;
        let x: Vec<f32> = (0..n)
            .map(|i| {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let hiss = (seed >> 8) as f64 / 16_777_216.0 - 0.5;
                let t = i as f64 / rate;
                let note = if t > 1.0 { 0.3 * libm::sin(2.0 * core::f64::consts::PI * 300.0 * t) } else { 0.0 };
                (0.05 * libm::sin(2.0 * core::f64::consts::PI * 1_000.0 * t) + 0.01 * hiss + note) as f32
            })
            .collect();
        let areas = [1.0, 0.0, 40_000.0, 20.0, 22_000.0];
        let null = core::ptr::null_mut::<f32>();
        let (mut ol, mut st) = (vec![0f32; n], vec![0f64; 6]);
        let rows = 64;
        let (mut val, mut meas, mut cover) = (vec![0f32; rows], vec![0u8; rows], vec![0u8; rows]);
        unsafe {
            let ok = md_noise_render(x.as_ptr(), null, n, rate, areas.as_ptr(), 1, 24.0, 0.0, 150.0, 1, 1.0, 40.0, 0.5, ol.as_mut_ptr(), null, st.as_mut_ptr(), rows, 20.0, 22_000.0, val.as_mut_ptr(), meas.as_mut_ptr(), cover.as_mut_ptr());
            assert_eq!(ok, 1);
            assert!(st[0] < -15.0 && st[1] > 0.9 && st[4] == 1.0 && st[5] > 0.01, "{st:?}");
            assert!(meas.iter().all(|&m| m == 1) && val.iter().all(|&v| v < -40.0), "{val:?}");
            // The three pictures, then one written over the output it reads: refused, unwritten.
            let (cols, prow) = (16, 32);
            let mut pics = vec![0u8; 3 * cols * prow];
            let (px, rest) = pics.split_at_mut(cols * prow);
            let (py, pr) = rest.split_at_mut(cols * prow);
            assert_eq!(md_noise_pictures(x.as_ptr(), core::ptr::null(), ol.as_ptr(), core::ptr::null(), n, rate, cols, prow, 20.0, 22_000.0, px.as_mut_ptr(), py.as_mut_ptr(), pr.as_mut_ptr()), 1);
            assert!(px.iter().any(|&b| b > 0) && pr.iter().any(|&b| b > 0));
            let mut o2 = vec![0.5f32; n];
            assert_eq!(md_noise_pictures(x.as_ptr(), core::ptr::null(), o2.as_ptr(), core::ptr::null(), n, rate, cols, prow, 20.0, 22_000.0, px.as_mut_ptr(), o2.as_mut_ptr() as *mut u8, pr.as_mut_ptr()), 0);
            assert!(o2.iter().all(|&v| v == 0.5));
            // The rows over the output, or the stats over the input: refused, nothing written.
            let mut o3 = vec![0.5f32; n];
            assert_eq!(md_noise_render(x.as_ptr(), null, n, rate, areas.as_ptr(), 1, 24.0, 0.0, 150.0, 1, 1.0, 40.0, 0.5, o3.as_mut_ptr(), null, st.as_mut_ptr(), rows, 20.0, 22_000.0, o3.as_mut_ptr().add(10), meas.as_mut_ptr(), cover.as_mut_ptr()), 0);
            assert!(o3.iter().all(|&v| v == 0.5));
            assert_eq!(md_noise_render(x.as_ptr(), null, n, rate, areas.as_ptr(), 1, 24.0, 0.0, 150.0, 1, 1.0, 40.0, 0.5, o3.as_mut_ptr(), null, x.as_ptr() as *mut f64, 0, 0.0, 0.0, null, core::ptr::null_mut(), core::ptr::null_mut()), 0);
            assert!(o3.iter().all(|&v| v == 0.5));
            // No sample: the input comes back and nothing is measured.
            assert_eq!(md_noise_render(x.as_ptr(), null, n, rate, areas.as_ptr(), 0, 24.0, 0.0, 150.0, 1, 1.0, 40.0, 0.5, o3.as_mut_ptr(), null, st.as_mut_ptr(), 0, 0.0, 0.0, null, core::ptr::null_mut(), core::ptr::null_mut()), 1);
            assert_eq!(o3, x);
            assert!(st[0].is_nan() && st[4] == 0.0 && st[5] == 0.0);
        }
    }

    #[test]
    fn spectral_render_reports_and_refuses_what_overlaps() {
        use modules::spectral::ROWS;
        let rate = 48_000.0;
        let n = 24_000;
        let x: Vec<f32> = (0..n).map(|i| (0.3 * libm::sin(2.0 * core::f64::consts::PI * 6_000.0 * i as f64 / rate) + 0.05 * libm::sin(i as f64 * 0.37)) as f32).collect();
        let params = [0.8, 4.0, 0.5, 0.125, 2_500.0, 16_000.0, 1.0, 1.0, 0.0, 1.0];
        let (mut ol, mut or) = (vec![0f32; n], vec![0f32; n]);
        let mut rep = vec![0f64; 13];
        let cols = 8;
        let mut pics = vec![0u8; 3 * cols * ROWS];
        unsafe {
            let ok = md_spectral_render(x.as_ptr(), x.as_ptr(), n, rate, params.as_ptr(), ol.as_mut_ptr(), or.as_mut_ptr(), rep.as_mut_ptr(), pics.as_mut_ptr(), cols);
            assert_eq!(ok, 1);
            assert_eq!(ol, or);
            assert!(rep[0] > 0.0 && rep[11] < 0.0 && rep[12] > 0.0, "{rep:?}");
            assert!(pics[cols * ROWS..].iter().any(|&b| b > 0));
            // A version that is not one of the three, and pictures over an output, are refused
            // and nothing is written.
            let mut bad = params;
            bad[9] = 3.0;
            let mut o2 = vec![9f32; n];
            assert_eq!(md_spectral_render(x.as_ptr(), core::ptr::null(), n, rate, bad.as_ptr(), o2.as_mut_ptr(), core::ptr::null_mut(), rep.as_mut_ptr(), pics.as_mut_ptr(), cols), 0);
            let over = o2.as_mut_ptr() as *mut u8;
            assert_eq!(md_spectral_render(x.as_ptr(), core::ptr::null(), n, rate, params.as_ptr(), o2.as_mut_ptr(), core::ptr::null_mut(), rep.as_mut_ptr(), over, cols), 0);
            assert_eq!(md_spectral_render(x.as_ptr(), core::ptr::null(), n, rate, params.as_ptr(), x.as_ptr() as *mut f32, core::ptr::null_mut(), rep.as_mut_ptr(), pics.as_mut_ptr(), cols), 0);
            assert!(o2.iter().all(|&v| v == 9.0));
        }
    }
}

/// The Pitch guide's reading length in samples at `rate` (6 ms).
#[no_mangle]
pub extern "C" fn md_guide_hop(rate: f64) -> usize {
    if !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    modules::pitch_guide::hop(rate)
}

/// The Pitch guide's readings for `n` samples at `rate`.
#[no_mangle]
pub extern "C" fn md_guide_frames(n: usize, rate: f64) -> usize {
    if !(8_000.0..=384_000.0).contains(&rate) {
        return 0;
    }
    n / modules::pitch_guide::hop(rate)
}

/// The Pitch guide over a whole clip, in place (owner's Pitch guide notes, 2026-12-19).
/// `params`: mode (0 Auto-Dip, 1 Auto-Wow, 2 Pivot), intensity, ignore gaps under (¢), full
/// effect from (¢), retune speed, Pivot threshold (ms), largest timing shift (ms), pause that ends
/// a phrase (ms), leave alone within (¢), largest correction (¢), any octave (1 or 0).
/// `notes`: `n_notes` × 11 (start, length in samples of the input, MIDI cents, has glide, glide
/// offset and length in samples, x1, y1, x2, y2, trim ¢). Writes `md_guide_frames` × 6 to
/// `frames` (sung, melody, weight, centre, correction ¢, dip dB; NaN where none), up to
/// `phrase_cap` × 4 to `phrases` (start, end, 1 Auto-Wow or 0 Auto-Dip, largest shift in
/// samples), 6 to `summary` (largest shift, held back, unpaid, share dipped, deepest dip, phrase
/// count) and `n_notes` × 2 to `per_note` (centre gap before and after). Returns 1; −1 with no audio or a rate
/// outside 8 to 384 kHz; −2 when the clip is longer than seven minutes; −3 when a setting is not
/// finite; −4 for an unknown mode; −5 for a melody note with no length or a value that is not
/// finite (nothing is changed).
///
/// # Safety
/// `l` (and `r` unless null) must point to `n` f32; the other pointers to the sizes above.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_guide_render(l: *mut f32, r: *mut f32, n: usize, rate: f64, params: *const f64, notes: *const f64, n_notes: usize, frames: *mut f64, phrases: *mut f64, phrase_cap: usize, summary: *mut f64, per_note: *mut f64) -> i32 {
    use modules::pitch_guide::{render, Glide, Mode, Note, Params, MAX_SECONDS};
    if l.is_null() || params.is_null() || frames.is_null() || phrases.is_null() || summary.is_null() || (n_notes > 0 && (notes.is_null() || per_note.is_null())) || !(8_000.0..=384_000.0).contains(&rate) {
        return -1;
    }
    if n as f64 > MAX_SECONDS * rate {
        return -2;
    }
    let v = std::slice::from_raw_parts(params, 11);
    if v.iter().any(|x| !x.is_finite()) {
        return -3;
    }
    let mode = match v[0] as i32 {
        0 => Mode::Dip,
        1 => Mode::Wow,
        2 => Mode::Pivot,
        _ => return -4,
    };
    let p = Params { mode, intensity: v[1].clamp(0.0, 1.0), ignore_cents: v[2].clamp(0.0, 50.0), full_cents: v[3].clamp(30.0, 300.0).max(v[2] + 20.0), speed: v[4].clamp(0.0, 1.0), pivot_ms: v[5].clamp(10.0, 100.0), max_shift_ms: v[6].clamp(10.0, 150.0), pause_ms: v[7].clamp(100.0, 600.0), leave_cents: v[8].clamp(0.0, 30.0), max_correction: v[9].clamp(50.0, 600.0), any_octave: v[10] != 0.0 };
    let nv = if n_notes > 0 { std::slice::from_raw_parts(notes, n_notes * 11) } else { &[][..] };
    let mut ns: Vec<Note> = Vec::with_capacity(n_notes);
    for k in 0..n_notes {
        let q = &nv[k * 11..k * 11 + 11];
        if q.iter().any(|x| !x.is_finite()) || q[1] <= 0.0 {
            return -5;
        }
        let glide = if q[3] != 0.0 && q[5] > 0.0 { Some(Glide { off: q[4], len: q[5], x1: q[6].clamp(0.0, 1.0), y1: q[7], x2: q[8].clamp(0.0, 1.0), y2: q[9] }) } else { None };
        ns.push(Note { start: q[0], len: q[1], cents: q[2], glide, trim: q[10].clamp(-50.0, 50.0) });
    }
    let rep = {
        let left = std::slice::from_raw_parts_mut(l, n);
        if r.is_null() {
            render(&mut [left], rate, &ns, &p)
        } else {
            render(&mut [left, std::slice::from_raw_parts_mut(r, n)], rate, &ns, &p)
        }
    };
    let count = md_guide_frames(n, rate);
    let fo = std::slice::from_raw_parts_mut(frames, count * 6);
    for (f, slot) in fo.chunks_mut(6).enumerate() {
        match rep.frames.get(f) {
            Some(fr) => {
                slot[0] = fr.sung;
                slot[1] = fr.reference;
                slot[2] = fr.weight;
                slot[3] = fr.centre;
                slot[4] = rep.correction.get(f).copied().unwrap_or(0.0);
                slot[5] = rep.dip_db.get(f).copied().unwrap_or(0.0);
            }
            None => slot.fill(f64::NAN),
        }
    }
    let po = std::slice::from_raw_parts_mut(phrases, phrase_cap * 4);
    for (k, ph) in rep.phrases.iter().take(phrase_cap).enumerate() {
        po[k * 4] = ph.start as f64;
        po[k * 4 + 1] = ph.end as f64;
        po[k * 4 + 2] = if ph.wow { 1.0 } else { 0.0 };
        po[k * 4 + 3] = ph.shift;
    }
    let so = std::slice::from_raw_parts_mut(summary, 6);
    so.copy_from_slice(&[rep.max_shift, if rep.held_back { 1.0 } else { 0.0 }, if rep.unpaid { 1.0 } else { 0.0 }, rep.dipped, rep.deepest, rep.phrases.len().min(phrase_cap) as f64]);
    if n_notes > 0 {
        let no = std::slice::from_raw_parts_mut(per_note, n_notes * 2);
        for k in 0..n_notes {
            no[k * 2] = rep.before[k];
            no[k * 2 + 1] = rep.after[k];
        }
    }
    1
}

// ---- Smart-rider after the owner's description of 2026-12-23 (modules::smart). ----

use modules::smart::{self, Prepared, Run, SubPiece, Table};
use std::rc::Rc;

unsafe fn pair<'a>(l: *const f32, r: *const f32, n: usize) -> (&'a [f32], Option<&'a [f32]>) {
    (std::slice::from_raw_parts(l, n), if r.is_null() { None } else { Some(std::slice::from_raw_parts(r, n)) })
}

/// Read a channel for Smart-rider: null when it is empty or nearly silent.
///
/// # Safety
/// `l` (and `r` if not null) must point to `n` f32 samples. Free the result with `md_smart_free`.
#[no_mangle]
pub unsafe extern "C" fn md_smart_prepare(l: *const f32, r: *const f32, n: usize, rate: f64) -> *mut Prepared {
    if l.is_null() || n == 0 {
        return std::ptr::null_mut();
    }
    let (l, r) = pair(l, r, n);
    smart::prepare(l, r, rate).map_or(std::ptr::null_mut(), |p| Box::into_raw(Box::new(p)))
}

/// # Safety
/// `p` must come from `md_smart_prepare` and be freed once.
#[no_mangle]
pub unsafe extern "C" fn md_smart_free(p: *mut Prepared) {
    if !p.is_null() {
        drop(Box::from_raw(p));
    }
}

/// `out` gets the ticks, samples per tick, the channel's average (LUFS) and its peak.
///
/// # Safety
/// `p` must be live; `out` must point to 4 f64.
#[no_mangle]
pub unsafe extern "C" fn md_smart_info(p: *const Prepared, out: *mut f64) {
    if let Some(p) = p.as_ref() {
        std::slice::from_raw_parts_mut(out, 4).copy_from_slice(&[p.nt as f64, p.tick as f64, p.average, p.peak]);
    }
}

/// Run the stages with `params` (47 f64, see `smart::Params`) over the channel `p` was read from.
///
/// # Safety
/// `p` must be live and `l`/`r`/`n` the audio it was made from. Free with `md_smart_run_free`.
#[no_mangle]
pub unsafe extern "C" fn md_smart_run(p: *mut Prepared, l: *const f32, r: *const f32, n: usize, params: *const f64) -> *mut Run {
    let (Some(p), Some(q)) = (p.as_mut(), smart::Params::from_slice(std::slice::from_raw_parts(params, smart::PARAMS))) else { return std::ptr::null_mut() };
    if n != p.n {
        return std::ptr::null_mut();
    }
    let (l, r) = pair(l, r, n);
    Box::into_raw(Box::new(p.run(l, r, &q)))
}

/// Play six written curves (ride, ess, breath, click, pop, net; a value per tick each) over the
/// channel as it is now, with the level match they were written with.
///
/// # Safety
/// As `md_smart_run`; `curves` must point to 6 × ticks f32.
#[no_mangle]
pub unsafe extern "C" fn md_smart_replay(p: *mut Prepared, l: *const f32, r: *const f32, n: usize, params: *const f64, curves: *const f32, match_db: f64) -> *mut Run {
    let (Some(p), Some(q)) = (p.as_mut(), smart::Params::from_slice(std::slice::from_raw_parts(params, smart::PARAMS))) else { return std::ptr::null_mut() };
    if n != p.n {
        return std::ptr::null_mut();
    }
    let (l, r) = pair(l, r, n);
    let c = std::slice::from_raw_parts(curves, 6 * p.nt);
    let part = |i: usize| c[i * p.nt..(i + 1) * p.nt].to_vec();
    Box::into_raw(Box::new(p.replay(l, r, [part(0), part(1), part(2), part(3), part(4), part(5)], &q, match_db)))
}

/// # Safety
/// `x` must come from `md_smart_run` or `md_smart_replay` and be freed once.
#[no_mangle]
pub unsafe extern "C" fn md_smart_run_free(x: *mut Run) {
    if !x.is_null() {
        drop(Box::from_raw(x));
    }
}

/// `out` gets 12 values: the level match (dB), the peak, the swing before and after, the time
/// under any dip, ess, breath, click and pop, the waveform bins, the sub pieces and their samples.
///
/// # Safety
/// `x` must be live; `out` must point to 12 f64.
#[no_mangle]
pub unsafe extern "C" fn md_smart_run_stats(x: *const Run, out: *mut f64) {
    if let Some(x) = x.as_ref() {
        let u = x.under;
        let total: usize = x.subs.iter().map(|s| s.l.len()).sum();
        std::slice::from_raw_parts_mut(out, 12).copy_from_slice(&[x.match_db, x.peak, x.swing[0], x.swing[1], u[0], u[1], u[2], u[3], u[4], x.shape[0].len() as f64, x.subs.len() as f64, total as f64]);
    }
}

/// Copy a run out: the six curves, the four waveform lines (low and high, before and after), and
/// the sub pieces: `at_len` gets each piece's start then its length, `sub` every left part, then
/// every right part when the channel is stereo.
///
/// # Safety
/// Every pointer must have room for what `md_smart_run_stats` counts.
#[no_mangle]
pub unsafe extern "C" fn md_smart_run_read(x: *const Run, curves: *mut f32, shape: *mut f32, at_len: *mut f64, sub: *mut f32, stereo: u32) {
    let Some(x) = x.as_ref() else { return };
    let nt = x.ride.len();
    for (i, v) in [&x.ride, &x.ess, &x.breath, &x.click, &x.pop, &x.net].iter().enumerate() {
        std::slice::from_raw_parts_mut(curves.add(i * nt), nt).copy_from_slice(v);
    }
    for (i, v) in x.shape.iter().enumerate() {
        std::slice::from_raw_parts_mut(shape.add(i * v.len()), v.len()).copy_from_slice(v);
    }
    let mut at = 0;
    for (i, s) in x.subs.iter().enumerate() {
        *at_len.add(2 * i) = s.at as f64;
        *at_len.add(2 * i + 1) = s.l.len() as f64;
        std::slice::from_raw_parts_mut(sub.add(at), s.l.len()).copy_from_slice(&s.l);
        at += s.l.len();
    }
    if stereo != 0 {
        for s in &x.subs {
            std::slice::from_raw_parts_mut(sub.add(at), s.r.len()).copy_from_slice(&s.r);
            at += s.r.len();
        }
    }
}

/// The gains a chain plays: `lanes` holds ride, ess, breath, click and pop (dB, `nt` each),
/// `focus` the three dips' focus, `edit` (or null) what the net gain lane adds, and the sub pieces
/// as `md_smart_run_read` gave them.
///
/// # Safety
/// Pointers must hold what the counts say. Free with `md_smart_table_free`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn md_smart_table(rate: f64, lanes: *const f32, nt: usize, focus: *const f64, edit: *const f32, match_db: f64, at_len: *const f64, pieces: usize, sub: *const f32, total: usize, stereo: u32) -> *mut Rc<Table> {
    let v = std::slice::from_raw_parts(lanes, 5 * nt);
    let f = std::slice::from_raw_parts(focus, 3);
    let al = if pieces == 0 { &[][..] } else { std::slice::from_raw_parts(at_len, 2 * pieces) };
    let len = if stereo != 0 { 2 * total } else { total };
    let data = if len == 0 { &[][..] } else { std::slice::from_raw_parts(sub, len) };
    let mut subs = Vec::with_capacity(pieces);
    let mut o = 0;
    for i in 0..pieces {
        let n = al[2 * i + 1] as usize;
        subs.push(SubPiece { at: al[2 * i] as usize, l: data[o..o + n].to_vec(), r: if stereo != 0 { data[total + o..total + o + n].to_vec() } else { Vec::new() } });
        o += n;
    }
    let e = if edit.is_null() { None } else { Some(std::slice::from_raw_parts(edit, nt)) };
    let part = |i: usize| &v[i * nt..(i + 1) * nt];
    Box::into_raw(Box::new(Rc::new(Table::new(rate, &[part(0), part(1), part(2), part(3), part(4)], &[f[0], f[1], f[2]], e, match_db, subs))))
}

/// Let a table go; a chain that plays it keeps it until it is given another.
///
/// # Safety
/// `t` must come from `md_smart_table` and be freed once.
#[no_mangle]
pub unsafe extern "C" fn md_smart_table_free(t: *mut Rc<Table>) {
    if !t.is_null() {
        drop(Box::from_raw(t));
    }
}

/// Smart-rider in slot `i`, playing `t` (null: it passes its input on).
///
/// # Safety
/// `c` must be a live chain and `t` null or a live table.
#[no_mangle]
pub unsafe extern "C" fn md_chain_set_smart(c: *mut Chain, i: usize, t: *const Rc<Table>) {
    if let Some(c) = c.as_mut() {
        c.set_smart(i, t.as_ref().cloned());
    }
}

/// The song sample the next `md_chain_process` starts at (its input's first sample).
///
/// # Safety
/// `c` must be a live handle from `md_chain_new`.
#[no_mangle]
pub unsafe extern "C" fn md_chain_at(c: *mut Chain, at: f64) {
    if let Some(c) = c.as_mut() {
        c.at = at as i64;
    }
}

/// A curve as breakpoints (`smart::thin`): the ticks kept, into `out`; returns how many there are.
///
/// # Safety
/// `v` must point to `n` f32 and `out` to `cap` f64.
#[no_mangle]
pub unsafe extern "C" fn md_smart_thin(v: *const f32, n: usize, tol: f64, gap: usize, out: *mut f64, cap: usize) -> usize {
    let k = smart::thin(std::slice::from_raw_parts(v, n), tol, gap);
    let o = std::slice::from_raw_parts_mut(out, cap);
    for (a, b) in o.iter_mut().zip(&k) {
        *a = *b as f64;
    }
    k.len()
}

// ---- The fitted Smart-rider (modules::fitted). ----

use modules::fitted::{self, Fit};

/// Level a channel and run its strip, ready to be read window by window: null for an empty one.
///
/// # Safety
/// `l` (and `r` if not null) must point to `n` f32 samples. Free the result with `md_fit_free`.
#[no_mangle]
pub unsafe extern "C" fn md_fit_new(l: *const f32, r: *const f32, n: usize, rate: f64, strip: usize) -> *mut Fit {
    if l.is_null() || n == 0 {
        return std::ptr::null_mut();
    }
    let (l, r) = pair(l, r, n);
    Fit::new(l, r, rate, strip).map_or(std::ptr::null_mut(), |f| Box::into_raw(Box::new(f)))
}

/// # Safety
/// `f` must come from `md_fit_new` and be freed once.
#[no_mangle]
pub unsafe extern "C" fn md_fit_free(f: *mut Fit) {
    if !f.is_null() {
        drop(Box::from_raw(f));
    }
}

/// Look through the next window; 0 once there is none left.
///
/// # Safety
/// `f` must be live.
#[no_mangle]
pub unsafe extern "C" fn md_fit_step(f: *mut Fit) -> u32 {
    f.as_mut().is_some_and(|f| f.step()) as u32
}

/// `out` gets 11 values: the samples at 48 kHz, the frames, the values of the strip's gain, the
/// windows, those passed over, the loudness found, the gain given, whether the peak held it back,
/// the strip's make-up, the loudness after it and what the analysis added to that.
///
/// # Safety
/// `f` must be live; `out` must point to 11 f64.
#[no_mangle]
pub unsafe extern "C" fn md_fit_info(f: *const Fit, out: *mut f64) {
    if let Some(f) = f.as_ref() {
        std::slice::from_raw_parts_mut(out, 11).copy_from_slice(&[f.y.len() as f64, f.frames as f64, f.gain.len() as f64, f.windows() as f64, f.skipped as f64, f.in_lufs, f.in_gain, f.limited as u32 as f64, f.makeup, f.file_lufs, f.offset]);
    }
}

/// Copy out the dips (a value a frame), the features (67 a frame, whole hundredths), the strip's
/// gain, and the lowest and highest sample of every `bin` samples of what the rider rides, as
/// 16-bit fractions.
///
/// # Safety
/// Every pointer must have room for what `md_fit_info` counts, and `shape` for two values a bin.
#[no_mangle]
pub unsafe extern "C" fn md_fit_read(f: *const Fit, depth: *mut f32, feats: *mut i16, gain: *mut f32, shape: *mut i16, bin: usize) {
    let Some(f) = f.as_ref() else { return };
    std::slice::from_raw_parts_mut(depth, f.frames).copy_from_slice(&f.depth());
    std::slice::from_raw_parts_mut(feats, f.feats.len()).copy_from_slice(&f.feats);
    std::slice::from_raw_parts_mut(gain, f.gain.len()).copy_from_slice(&f.gain);
    let bins = f.y.len().div_ceil(bin);
    let s = std::slice::from_raw_parts_mut(shape, 2 * bins);
    for (o, c) in s.chunks_mut(2).zip(f.y.chunks(bin)) {
        let (mut lo, mut hi) = (1f32, -1f32);
        for &v in c {
            lo = lo.min(v);
            hi = hi.max(v);
        }
        o[0] = (lo * 32767.0) as i16;
        o[1] = (hi * 32767.0) as i16;
    }
}

/// How many values the rider's gain has for `n` samples at 48 kHz.
#[no_mangle]
pub extern "C" fn md_fit_grid_len(n: usize) -> usize {
    n.div_ceil(fitted::D) + 1 + 2 * fitted::REACH
}

/// The rider's gain in dB, a value every 8 samples, from the dips after the dials and flags.
///
/// # Safety
/// `shape` must point to `frames` f32 (one at least) and `out` to `md_fit_grid_len(n)` f32.
#[no_mangle]
pub unsafe extern "C" fn md_fit_grid(shape: *const f32, frames: usize, n: usize, out: *mut f32) {
    std::slice::from_raw_parts_mut(out, md_fit_grid_len(n)).copy_from_slice(&fitted::gain_grid(std::slice::from_raw_parts(shape, frames), n));
}

/// The channel as the rider hears it (levelled, through its strip), ridden by `rider` if it is not
/// null, as 16-bit samples: what the window saves.
///
/// # Safety
/// `f` must be live, `rider` null or `values` f32, and `out` have room for its samples.
#[no_mangle]
pub unsafe extern "C" fn md_fit_pcm(f: *const Fit, rider: *const f32, values: usize, out: *mut i16) {
    let Some(f) = f.as_ref() else { return };
    let mut y = f.y.clone();
    if !rider.is_null() {
        fitted::ride(&mut y, std::slice::from_raw_parts(rider, values));
    }
    for (o, v) in std::slice::from_raw_parts_mut(out, y.len()).iter_mut().zip(&y) {
        *o = modules::jsmath::round(*v as f64 * 32767.0).clamp(-32768.0, 32767.0) as i16;
    }
}

/// What a chain plays: strip `strip` with its gain, and the rider's gain, on a channel that starts
/// at the song's sample `origin`.
///
/// # Safety
/// Pointers must hold what the counts say. Free with `md_fit_table_free`.
#[no_mangle]
pub unsafe extern "C" fn md_fit_table(rate: f64, origin: f64, strip: usize, gain: *const f32, values: usize, rider: *const f32, points: usize) -> *mut Rc<fitted::Table> {
    let of = |p: *const f32, n: usize| if n == 0 { &[][..] } else { std::slice::from_raw_parts(p, n) };
    fitted::Table::new(rate, origin, strip, of(gain, values), of(rider, points)).map_or(std::ptr::null_mut(), |t| Box::into_raw(Box::new(Rc::new(t))))
}

/// Let a table go; a chain that plays it keeps it until it is given another.
///
/// # Safety
/// `t` must come from `md_fit_table` and be freed once.
#[no_mangle]
pub unsafe extern "C" fn md_fit_table_free(t: *mut Rc<fitted::Table>) {
    if !t.is_null() {
        drop(Box::from_raw(t));
    }
}

/// The fitted Smart-rider in slot `i`, playing `t` (null: it passes its input on).
///
/// # Safety
/// `c` must be a live chain and `t` null or a live table.
#[no_mangle]
pub unsafe extern "C" fn md_chain_set_fit(c: *mut Chain, i: usize, t: *const Rc<fitted::Table>) {
    if let Some(c) = c.as_mut() {
        c.set_fitted(i, t.as_ref().cloned());
    }
}
