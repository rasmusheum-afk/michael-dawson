//! Reverb after the owner's Quad Reverb artifact (owner's notes, 2026-12-10: "All FX should
//! closely match their corresponding artifacts both in processing and interface"; the artifact is
//! `reference/demos/quad-reverb.html`; docs/spec/modules/reverb.md). Four engines each make a
//! stereo response:
//!
//! - Room: image-source early reflections in a shoebox, with source, listener and absorption;
//! - Hall: a 32-line feedback delay network with Householder mixing, modulation, two-band decay
//!   and a build;
//! - Plate or Spring: noise shaped to a decaying spectrogram (a plate's frequency-dependent decay
//!   and splash, or a spring's chirps and echoes);
//! - Space: a captured space from the library (or a file), trimmed, enveloped, pitched,
//!   stretched, tilted and swelled.
//!
//! Then they negotiate: Territory gives each engine its share of the response's age (applied to
//! the response) and of frequency (a zero-phase filter), Carve ducks a later engine (in the
//! priority order) where an earlier one is already loud, and Align turns or moves an engine to
//! agree with the first. The Balance pad, trims, mutes and solos weigh them into one response;
//! the clip's mono sum is convolved with it. The output stage cuts lows and highs (zero-phase),
//! sets the width, delays (or advances) the reverb, ducks it under the dry signal (Clarity) and
//! mixes at equal power. Matching the loudness of the result is the Effects card's auto-gain,
//! outside this module, as it is for Chorus.
//!
//! A port of the artifact's arithmetic, step for step: its generator (mulberry32) and order of
//! draws, its rounding (`Math.round`), its formulas in its order. Where the artifact stores in 32
//! bits, this keeps 64 (engine rule 5: the Reverb is 64-bit throughout; only the output is 32-bit
//! audio). What differs, by design (docs/spec/gaps.md): a clip is not a loop, so the convolution
//! is linear, what the artifact wraps around is silence or tail, what would land before the clip
//! is cut and the reverb comes in over the clip's first 5 ms, and Clarity runs once from the
//! clip's start; the engines' weights and frequency shares, the cuts and the width are folded into
//! one response before the convolution (all linear, so the sound is the same), and the reverb is
//! mixed as it is convolved; windows keep the artifact's sizes at 44.1 and 48 kHz and scale at
//! other rates, and Clarity's blocks and Align's lags are rescaled in milliseconds. The Hall's
//! modulated lines are read at the rate, as the artifact's are, not oversampled. When the memory
//! for a render cannot be had, it is refused (`Refused::Memory`) and nothing is written.
// `!(a > 0.0)` is the artifact's test, and holds for a value that is not a number too.
#![allow(clippy::too_many_arguments, clippy::needless_range_loop, clippy::excessive_precision, clippy::neg_cmp_op_on_partial_ord)]
extern crate alloc;

use alloc::vec;
use alloc::vec::Vec;

use crate::chorus_quad::{biquad, pchip, randn, Bq, Rng32};
use crate::noise::Fft;
use crate::quad::win_len;

const TAU: f64 = 2.0 * core::f64::consts::PI;
const PI: f64 = core::f64::consts::PI;

/// Territory nodes per graph (age and frequency).
pub const NODES: usize = 6;
/// Territory gains per engine, over age or frequency.
pub const TERR: usize = 129;
/// Numbers in a Quad Reverb's settings (`from_params`).
pub const PARAMS: usize = 113;
/// The first numbers, which the blended response depends on; the rest are the output stage.
pub const IR_PARAMS: usize = 106;
/// The library's captured spaces, then a file.
pub const SPACES: [&str; 5] = ["stairwell", "church", "tunnel", "tiled", "cave"];
pub const FILE: usize = 5;
/// The longest file a Space is made from (the artifact's 12 s).
pub const MAX_FILE_S: f64 = 12.0;
/// The Space's trim handles stay this far apart (a share of the space's length).
pub const MIN_TRIM: f64 = 0.04;
/// Bins of the Impulse view's energy curves.
pub const AGE_BINS: usize = 110;
/// Numbers in a prepared response's report: the 4×4 agreement (strength, lag, polarity), then
/// each engine's energy curve over age.
pub const REPORT: usize = 48 + 4 * AGE_BINS;
/// How far a frequency share's zero-phase filter may ring either side of its engine's response.
const FREQ_PAD_S: f64 = 0.25;
/// Room for the output stage's zero-phase cuts to ring out after the reverb.
const RING_S: f64 = 0.3;

/// The settings' sections in `from_params`: each engine's own, and the two macros every engine
/// hears.
pub const ROOM_AT: core::ops::Range<usize> = 0..7;
pub const HALL_AT: core::ops::Range<usize> = 7..14;
pub const PLATE_AT: core::ops::Range<usize> = 14..24;
pub const SPACE_AT: core::ops::Range<usize> = 24..36;
pub const MACROS_AT: core::ops::Range<usize> = 102..104;

fn clamp(v: f64, a: f64, b: f64) -> f64 {
    if v < a { a } else if v > b { b } else { v }
}

/// JavaScript's `Math.round`: the nearest whole number, halves up (−2.5 to −2).
fn jround(x: f64) -> f64 {
    let c = libm::ceil(x);
    if c - 0.5 > x { c - 1.0 } else { c }
}

/// JavaScript's `Math.hypot` as V8 works it: scaled by the largest, Kahan-summed squares.
fn hypot_js(v: &[f64]) -> f64 {
    let mut max = 0.0f64;
    for &x in v {
        let a = x.abs();
        if a > max {
            max = a;
        }
    }
    if max == 0.0 {
        return 0.0;
    }
    let (mut sum, mut comp) = (0.0f64, 0.0f64);
    for &x in v {
        let n = x.abs() / max;
        let summand = n * n - comp;
        let pre = sum + summand;
        comp = (pre - sum) - summand;
        sum = pre;
    }
    libm::sqrt(sum) * max
}

fn hann(n: usize) -> Vec<f64> {
    (0..n).map(|i| 0.5 - 0.5 * libm::cos(TAU * i as f64 / n as f64)).collect()
}

fn sqrt_hann(n: usize) -> Vec<f64> {
    (0..n).map(|i| libm::sqrt(0.5 - 0.5 * libm::cos(TAU * i as f64 / n as f64))).collect()
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Room {
    pub size: f64,
    pub absorb: f64,
    pub spread: f64,
    pub sx: f64,
    pub sy: f64,
    pub lx: f64,
    pub ly: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hall {
    pub decay: f64,
    pub density: f64,
    pub motion: f64,
    pub low: f64,
    pub high: f64,
    pub build_ms: f64,
    pub seed: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Plate {
    pub spring: bool,
    pub decay: f64,
    pub tone: f64,
    pub splash: f64,
    pub colour: f64,
    pub dx: f64,
    pub dy: f64,
    pub px: f64,
    pub py: f64,
    pub seed: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Space {
    /// 0 to 4 the library (`SPACES`), 5 a file.
    pub lib: usize,
    pub trim_s: f64,
    pub trim_e: f64,
    /// The level envelope's four points, dB.
    pub env: [f64; 4],
    pub stretch: f64,
    pub pitch: f64,
    pub tone: f64,
    pub swell: f64,
    pub seed: u64,
}

/// Negotiate and the output stage.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Neg {
    pub carve: f64,
    pub align: bool,
    pub clarity: f64,
    pub hold_ms: f64,
    pub hp: f64,
    pub lp: f64,
    pub width: f64,
    pub pre_ms: f64,
    pub mix: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    pub room: Room,
    pub hall: Hall,
    pub plate: Plate,
    pub space: Space,
    /// The Balance pad: x from Room and Plate (0) to Hall and Space (1), y from Room and Hall (0)
    /// to Plate and Space (1).
    pub bal: [f64; 2],
    pub trim: [f64; 4],
    pub mute: [bool; 4],
    pub solo: [bool; 4],
    /// Priority for Carve: engines in order, the first untouched.
    pub order: [usize; 4],
    /// Each node's shares per engine (Room, Hall, Plate, Space).
    pub age: [[f64; 4]; NODES],
    pub freq: [[f64; 4]; NODES],
    /// The Size and Tone macros, −1 to 1.
    pub size: f64,
    pub tone: f64,
    pub neg: Neg,
}

/// Read settings from `PARAMS` numbers, in this order (the artifact's ranges):
///
/// - 0–6 Room: size 0–1, absorb 0–100, spread 0–100, source x and y, listener x and y, 0–1;
/// - 7–13 Hall: decay 0.4–12 s, density 0–1, motion 0–1, low decay ×0.4–2.5, high decay
///   ×0.2–1.5, build 0–150 ms, seed;
/// - 14–23 Plate: spring 0 or 1, decay 0.3–8 s, tone −1–1, splash and colour 0–1, drive x and
///   y, pickup x and y 0–1, seed;
/// - 24–35 Space: library 0–5 (5 a file), trim start and end 0–1 at least `MIN_TRIM` apart,
///   four envelope points −24–6 dB, stretch ×0.5–2, pitch −12–12 st, tone −1–1, swell 0–1, seed;
/// - 36–37 the Balance pad, 0–1; 38–41 trims −24–6 dB; 42–45 mutes and 46–49 solos, 0 or 1;
///   50–53 the priority order, a permutation of 0–3;
/// - 54–77 age shares and 78–101 frequency shares, six nodes of four, each 0–1;
/// - 102–103 the Size and Tone macros, −1–1;
/// - 104–112 Carve 0–1, Align 0 or 1, Clarity 0–9 dB, Hold 0–400 ms, low cut 20–1000 Hz, high
///   cut 2–20 kHz, width 0–2, pre-delay −200–300 ms, mix 0–1.
///
/// Seeds are whole numbers below 2³². None when anything does not read.
pub fn from_params(v: &[f64]) -> Option<Params> {
    if v.len() != PARAMS || v.iter().any(|x| !x.is_finite()) {
        return None;
    }
    let within = |i: usize, lo: f64, hi: f64| -> Option<f64> { if v[i] >= lo && v[i] <= hi { Some(v[i]) } else { None } };
    let flag = |i: usize| -> Option<bool> {
        if v[i] == 0.0 {
            Some(false)
        } else if v[i] == 1.0 {
            Some(true)
        } else {
            None
        }
    };
    let whole = |i: usize, hi: f64| -> Option<u64> { if v[i] >= 0.0 && v[i] <= hi && v[i] == libm::floor(v[i]) { Some(v[i] as u64) } else { None } };
    let seed = |i: usize| whole(i, 4_294_967_295.0);
    let room = Room { size: within(0, 0.0, 1.0)?, absorb: within(1, 0.0, 100.0)?, spread: within(2, 0.0, 100.0)?, sx: within(3, 0.0, 1.0)?, sy: within(4, 0.0, 1.0)?, lx: within(5, 0.0, 1.0)?, ly: within(6, 0.0, 1.0)? };
    let hall = Hall { decay: within(7, 0.4, 12.0)?, density: within(8, 0.0, 1.0)?, motion: within(9, 0.0, 1.0)?, low: within(10, 0.4, 2.5)?, high: within(11, 0.2, 1.5)?, build_ms: within(12, 0.0, 150.0)?, seed: seed(13)? };
    let plate = Plate {
        spring: flag(14)?,
        decay: within(15, 0.3, 8.0)?,
        tone: within(16, -1.0, 1.0)?,
        splash: within(17, 0.0, 1.0)?,
        colour: within(18, 0.0, 1.0)?,
        dx: within(19, 0.0, 1.0)?,
        dy: within(20, 0.0, 1.0)?,
        px: within(21, 0.0, 1.0)?,
        py: within(22, 0.0, 1.0)?,
        seed: seed(23)?,
    };
    let (trim_s, trim_e) = (within(25, 0.0, 1.0)?, within(26, 0.0, 1.0)?);
    // The handles keep MIN_TRIM apart; a hair less is the drag's own rounding.
    if trim_e - trim_s < MIN_TRIM - 1e-9 {
        return None;
    }
    let space = Space {
        lib: whole(24, FILE as f64)? as usize,
        trim_s,
        trim_e,
        env: [within(27, -24.0, 6.0)?, within(28, -24.0, 6.0)?, within(29, -24.0, 6.0)?, within(30, -24.0, 6.0)?],
        stretch: within(31, 0.5, 2.0)?,
        pitch: within(32, -12.0, 12.0)?,
        tone: within(33, -1.0, 1.0)?,
        swell: within(34, 0.0, 1.0)?,
        seed: seed(35)?,
    };
    let bal = [within(36, 0.0, 1.0)?, within(37, 0.0, 1.0)?];
    let (mut trim, mut mute, mut solo, mut order) = ([0.0; 4], [false; 4], [false; 4], [0usize; 4]);
    let mut seen = [false; 4];
    for e in 0..4 {
        trim[e] = within(38 + e, -24.0, 6.0)?;
        mute[e] = flag(42 + e)?;
        solo[e] = flag(46 + e)?;
        let o = whole(50 + e, 3.0)? as usize;
        if seen[o] {
            return None;
        }
        seen[o] = true;
        order[e] = o;
    }
    let (mut age, mut freq) = ([[0.0; 4]; NODES], [[0.0; 4]; NODES]);
    for j in 0..NODES {
        for e in 0..4 {
            age[j][e] = within(54 + 4 * j + e, 0.0, 1.0)?;
            freq[j][e] = within(78 + 4 * j + e, 0.0, 1.0)?;
        }
    }
    let neg = Neg {
        carve: within(104, 0.0, 1.0)?,
        align: flag(105)?,
        clarity: within(106, 0.0, 9.0)?,
        hold_ms: within(107, 0.0, 400.0)?,
        hp: within(108, 20.0, 1000.0)?,
        lp: within(109, 2000.0, 20000.0)?,
        width: within(110, 0.0, 2.0)?,
        pre_ms: within(111, -200.0, 300.0)?,
        mix: within(112, 0.0, 1.0)?,
    };
    Some(Params { room, hall, plate, space, bal, trim, mute, solo, order, age, freq, size: within(102, -1.0, 1.0)?, tone: within(103, -1.0, 1.0)?, neg })
}

// ---------- the engines' settings with the macros applied (the artifact's `eff`) ----------

struct RoomEff {
    w: f64,
    d: f64,
    h: f64,
    sx: f64,
    sy: f64,
    lx: f64,
    ly: f64,
    surf: f64,
    spread: f64,
}

fn room_eff(p: &Params) -> RoomEff {
    let r = p.room;
    let rs = clamp(r.size + 0.22 * p.size, 0.0, 1.0);
    let w = 5.0 + 35.0 * rs;
    let d = w * 0.68;
    let h = 3.0 + 9.0 * rs;
    RoomEff { w, d, h, sx: r.sx * w, sy: r.sy * d, lx: r.lx * w, ly: r.ly * d, surf: clamp(r.absorb - 25.0 * p.tone, 0.0, 100.0), spread: r.spread }
}

struct HallEff {
    t: f64,
    density: f64,
    motion: f64,
    low: f64,
    high: f64,
    build: f64,
    seed: u64,
}

fn hall_eff(p: &Params) -> HallEff {
    let h = p.hall;
    HallEff {
        t: clamp(h.decay * libm::pow(2.0, p.size), 0.3, 12.0),
        density: h.density,
        motion: h.motion,
        low: clamp(h.low * libm::pow(2.0, -0.5 * p.tone), 0.3, 3.0),
        high: clamp(h.high * libm::pow(2.0, p.tone), 0.15, 2.0),
        build: h.build_ms,
        seed: h.seed,
    }
}

fn plate_eff(p: &Params) -> Plate {
    let mut q = p.plate;
    q.decay = clamp(q.decay * libm::pow(2.0, 0.8 * p.size), 0.3, 8.0);
    q.tone = clamp(q.tone + 0.5 * p.tone, -1.0, 1.0);
    q
}

fn space_eff(p: &Params) -> Space {
    let mut s = p.space;
    s.stretch = clamp(s.stretch * libm::pow(2.0, 0.8 * p.size), 0.4, 3.0);
    s.tone = clamp(s.tone + 0.5 * p.tone, -1.0, 1.0);
    s
}

// ---------- shared steps ----------

/// A stereo response; `lead` samples of it come before the note (the Space's swell, an advance).
/// Both sides are the same length.
#[derive(Clone, Debug, PartialEq)]
pub struct Ir {
    pub l: Vec<f64>,
    pub r: Vec<f64>,
    pub lead: usize,
}

/// Scale to unit energy (the artifact's `unit`).
fn unit(a: &mut [f64]) {
    let mut e = 0.0;
    for &v in a.iter() {
        e += v * v;
    }
    let g = if e > 0.0 { 1.0 / libm::sqrt(e) } else { 1.0 };
    for v in a.iter_mut() {
        *v *= g;
    }
}

/// A raised-cosine fade over the last `sec`.
fn end_fade(l: &mut [f64], r: &mut [f64], fs: f64, sec: f64) {
    let n = l.len().min(jround(sec * fs) as usize);
    for i in 0..n {
        let u = i as f64 / n as f64;
        let g = 0.5 + 0.5 * libm::cos(PI * u);
        let j = l.len() - n + i;
        l[j] *= g;
        if j < r.len() {
            r[j] *= g;
        }
    }
}

/// Noise with a prescribed spectrogram: `mag(f, tau, bin)` per bin and frame, random phases where
/// the magnitude is above zero, Hann-windowed overlap-add at a quarter hop.
fn tf_synth(len: usize, fs: f64, seed: u64, mut mag: impl FnMut(f64, f64, usize) -> f64) -> Vec<f64> {
    let nw = win_len(1024, fs);
    let (hop, half) = (nw / 4, nw / 2);
    let mut r = Rng32::new(seed);
    let win = hann(nw);
    let fft = Fft::new(nw);
    let mut out = vec![0.0; len];
    let (mut re, mut im) = (vec![0.0; nw], vec![0.0; nw]);
    let frames = len.div_ceil(hop) + 1;
    for m in 0..frames {
        let tau = (m * hop) as f64 / fs;
        re.fill(0.0);
        im.fill(0.0);
        for k in 1..half {
            let a = mag(k as f64 * fs / nw as f64, tau, k);
            if !(a > 0.0) {
                continue;
            }
            let ph = TAU * r.next();
            let (c, s) = (a * libm::cos(ph), a * libm::sin(ph));
            re[k] = c;
            im[k] = s;
            re[nw - k] = c;
            im[nw - k] = -s;
        }
        fft.run(&mut re, &mut im, true);
        let base = (m * hop) as i64 - half as i64;
        for i in 0..nw {
            let j = base + i as i64;
            if j >= 0 && (j as usize) < len {
                out[j as usize] += re[i] * win[i];
            }
        }
    }
    out
}

// ---------- Room: image-source early reflections in a shoebox ----------

fn gen_room(p: &RoomEff, fs: f64) -> Ir {
    const C: f64 = 343.0;
    const SZ: f64 = 1.5;
    const LZ: f64 = 1.6;
    const ORDER: i64 = 5;
    let sp = p.spread / 100.0 * 0.5;
    let beta = 0.96 - 0.5 * p.surf / 100.0;
    let kap = 0.985 - 0.12 * p.surf / 100.0;
    let mm = (ORDER + 1).min(7);
    let ax = |lx: f64, s0: f64| -> Vec<(f64, i64)> {
        let mut a = Vec::new();
        for m in -mm..=mm {
            for q in 0..2i64 {
                let n = (2 * m - q).abs();
                if n > ORDER {
                    continue;
                }
                a.push(((2 * m) as f64 * lx + if q == 1 { -s0 } else { s0 }, n));
            }
        }
        a
    };
    let (xs, ys, zs) = (ax(p.w, p.sx), ax(p.d, p.sy), ax(p.h, SZ));
    let el = [p.lx - sp / 2.0, p.ly, LZ];
    let er = [p.lx + sp / 2.0, p.ly, LZ];
    let dir_l = hypot_js(&[p.sx - el[0], p.sy - el[1], SZ - el[2]]);
    let dir_r = hypot_js(&[p.sx - er[0], p.sy - er[1], SZ - er[2]]);
    let mut taps: Vec<(f64, f64, f64, f64, i64)> = Vec::new();
    let mut max_t = 0.0f64;
    for a in &xs {
        for b in &ys {
            if a.1 + b.1 > ORDER {
                continue;
            }
            for z in &zs {
                let n = a.1 + b.1 + z.1;
                if n == 0 || n > ORDER {
                    continue;
                }
                let dl = hypot_js(&[a.0 - el[0], b.0 - el[1], z.0 - el[2]]);
                let dr = hypot_js(&[a.0 - er[0], b.0 - er[1], z.0 - er[2]]);
                let g = libm::pow(beta, n as f64);
                let tl = ((dl - dir_l) / C * fs).max(0.0);
                let tr = ((dr - dir_r) / C * fs).max(0.0);
                taps.push((tl, tr, g * dir_l / dl.max(0.4), g * dir_r / dr.max(0.4), n));
                max_t = max_t.max(tl).max(tr);
            }
        }
    }
    let len = libm::ceil(max_t) as usize + 64;
    let (mut l, mut r) = (vec![0.0; len], vec![0.0; len]);
    const K: i64 = 16;
    let put = |a: &mut [f64], pos: f64, amp: f64, fc: f64| {
        let i0 = libm::floor(pos);
        let fr = pos - i0;
        let wc = 2.0 * fc / fs;
        let mut ks = [0.0f64; 2 * K as usize];
        let mut norm = 0.0;
        for k in -K + 1..=K {
            let x = k as f64 - fr;
            let v = (if x == 0.0 { wc } else { libm::sin(PI * wc * x) / (PI * x) }) * (0.5 + 0.5 * libm::cos(PI * x / (K + 1) as f64));
            ks[(k + K - 1) as usize] = v;
            norm += v;
        }
        if !(norm > 0.0) {
            return;
        }
        for k in -K + 1..=K {
            let j = i0 as i64 + k;
            if j >= 0 && (j as usize) < a.len() {
                a[j as usize] += amp * ks[(k + K - 1) as usize] / norm;
            }
        }
    };
    for &(tl, tr, gl, gr, n) in &taps {
        // Below 40 kHz the corner is held under the rate's Nyquist (docs/spec/gaps.md).
        let fc = (18000.0 * libm::pow(kap, n as f64)).max(1800.0).min(0.45 * fs);
        put(&mut l, tl, gl, fc);
        put(&mut r, tr, gr, fc);
    }
    unit(&mut l);
    unit(&mut r);
    Ir { l, r, lead: 0 }
}

// ---------- Hall: a feedback delay network with Householder mixing ----------

fn next_prime(mut n: i64) -> i64 {
    let ok = |x: i64| {
        if x < 2 {
            return false;
        }
        let mut i = 2;
        while i * i <= x {
            if x % i == 0 {
                return false;
            }
            i += 1;
        }
        true
    };
    while !ok(n) {
        n += 1;
    }
    n
}

/// The Hall's delay lines in samples: distinct primes spread geometrically by Density.
pub fn hall_lines(density: f64, fs: f64) -> [i64; 32] {
    const N: usize = 32;
    let ls = 1.6 - 0.9 * density;
    let (dmin, dmax) = (0.017 * ls, 0.083 * ls);
    let mut dl = [0i64; N];
    for i in 0..N {
        let mut t = next_prime(jround(fs * dmin * libm::pow(dmax / dmin, i as f64 / (N - 1) as f64)) as i64);
        while dl[..i].contains(&t) {
            t = next_prime(t + 1);
        }
        dl[i] = t;
    }
    dl
}

fn gen_hall(p: &HallEff, fs: f64) -> Ir {
    const N: usize = 32;
    let t = p.t;
    let len = jround(20f64.min(t * 1.2 + 0.25) * fs) as usize;
    let dl = hall_lines(p.density, fs);
    let dep = p.motion * 10.0 * fs / 48000.0;
    let mod_max = libm::ceil(dep) as i64 + 2;
    let mut bufs: Vec<Vec<f64>> = Vec::with_capacity(N);
    let mut mk = [0i64; N];
    let mut wp = [0i64; N];
    for i in 0..N {
        let mut sz = 1i64;
        while sz < dl[i] + mod_max + 8 {
            sz <<= 1;
        }
        bufs.push(vec![0.0; sz as usize]);
        mk[i] = sz - 1;
    }
    let mut r = Rng32::new(p.seed);
    let (mut rate, mut ph, mut sgn, mut gm, mut rl, mut rh) = ([0.0; N], [0.0; N], [0.0; N], [0.0; N], [0.0; N], [0.0; N]);
    for i in 0..N {
        rate[i] = (0.15 + 0.75 * r.next()) * TAU / fs;
        ph[i] = TAU * r.next();
        sgn[i] = if r.next() < 0.5 { -1.0 } else { 1.0 };
        let d = dl[i] as f64 / fs;
        gm[i] = libm::pow(10.0, -3.0 * d / t);
        rl[i] = libm::pow(10.0, -3.0 * d / (t * p.low)) / gm[i];
        rh[i] = libm::pow(10.0, -3.0 * d / (t * p.high)) / gm[i];
    }
    let a_lo = 1.0 - libm::exp(-TAU * 100.0 / fs);
    let a_hi = 1.0 - libm::exp(-TAU * 3000.0 / fs);
    let (mut lp_l, mut lp_h, mut fb) = ([0.0; N], [0.0; N], [0.0; N]);
    let ap_n: [usize; 4] = [142.0, 107.0, 379.0, 277.0].map(|v: f64| (jround(v * fs / 44100.0) as usize).max(8));
    let mut ap_b: Vec<Vec<f64>> = ap_n.iter().map(|&n| vec![0.0; n]).collect();
    let mut ap_p = [0usize; 4];
    let gap = 0.12 + 0.58 * p.density;
    let (mut l, mut rr) = (vec![0.0; len], vec![0.0; len]);
    let in_g = 1.0 / libm::sqrt(N as f64);
    let o_g = libm::sqrt(2.0 / N as f64);
    for n in 0..len {
        let mut x = if n == 0 { 1.0 } else { 0.0 };
        for s in 0..4 {
            let q = ap_p[s];
            let y0 = ap_b[s][q];
            let v = x - gap * y0;
            ap_b[s][q] = v;
            x = y0 + gap * v;
            ap_p[s] = if q + 1 == ap_b[s].len() { 0 } else { q + 1 };
        }
        let (mut sum, mut a_l, mut a_r) = (0.0, 0.0, 0.0);
        for i in 0..N {
            let d = dl[i] as f64 + if dep > 0.0 { dep * libm::sin(rate[i] * n as f64 + ph[i]) } else { 0.0 };
            let pr = wp[i] as f64 - d;
            let fl = libm::floor(pr);
            let fr = pr - fl;
            let i0 = fl as i64;
            let (b, m) = (&bufs[i], mk[i]);
            let ym1 = b[((i0 - 1) & m) as usize];
            let y0 = b[(i0 & m) as usize];
            let y1 = b[((i0 + 1) & m) as usize];
            let y2 = b[((i0 + 2) & m) as usize];
            let o = ym1 * (-fr * (fr - 1.0) * (fr - 2.0) / 6.0)
                + y0 * ((fr + 1.0) * (fr - 1.0) * (fr - 2.0) / 2.0)
                + y1 * (-(fr + 1.0) * fr * (fr - 2.0) / 2.0)
                + y2 * ((fr + 1.0) * fr * (fr - 1.0) / 6.0);
            if i & 1 == 0 {
                a_l += sgn[i] * o;
            } else {
                a_r += sgn[i] * o;
            }
            lp_l[i] += a_lo * (o - lp_l[i]);
            let a = o + (rl[i] - 1.0) * lp_l[i];
            lp_h[i] += a_hi * (a - lp_h[i]);
            fb[i] = gm[i] * (a + (rh[i] - 1.0) * (a - lp_h[i]));
            sum += fb[i];
        }
        let hs = 2.0 * sum / N as f64;
        for i in 0..N {
            let at = (wp[i] & mk[i]) as usize;
            bufs[i][at] = fb[i] - hs + in_g * x;
            wp[i] += 1;
        }
        l[n] = a_l * o_g;
        rr[n] = a_r * o_g;
    }
    let bn = jround(p.build / 1000.0 * fs) as usize;
    for n in 0..len.min(bn) {
        let u = n as f64 / bn as f64;
        let g = u * u * (3.0 - 2.0 * u);
        l[n] *= g;
        rr[n] *= g;
    }
    end_fade(&mut l, &mut rr, fs, 0.1);
    unit(&mut l);
    unit(&mut rr);
    Ir { l, r: rr, lead: 0 }
}

// ---------- Plate and Spring ----------

fn gen_plate(p: &Plate, fs: f64) -> Ir {
    let (t, tone) = (p.decay, p.tone);
    let len = jround(10f64.min(t * 1.25 + 0.1) * fs) as usize;
    let slope = 0.28 - 0.4 * tone;
    let dist = hypot_js(&[p.dx - p.px, p.dy - p.py]);
    let delta = (0.2 + 2.5 * dist) * 1e-3;
    let (col, spring, splash) = (p.colour, p.spring, p.splash);
    let half = win_len(1024, fs) / 2;
    let mk = |seed: u64| {
        let mut r = Rng32::new(seed);
        let jit: Vec<f64> = (0..half).map(|_| libm::pow(10.0, randn(&mut r) * 4.0 / 20.0)).collect();
        move |fq: f64, tau: f64, k: usize| -> f64 {
            let mut amp = 1.0 / libm::sqrt(1.0 + libm::pow(180.0 / fq, 4.0)) / libm::sqrt(1.0 + libm::pow(fq / 17000.0, 6.0));
            amp *= 8f64.min(libm::pow(fq / 3000.0, 0.45 * tone)) * (1.0 + 0.5 * col * libm::cos(TAU * fq * delta + 1.3)) * jit[k];
            if spring {
                let tr = 0.043;
                let rho = libm::pow(10.0, -3.0 * tr / t);
                let g = 0.028 * libm::pow(clamp(1.0 - fq / 4500.0, 0.0, 1.0), 1.5);
                let mut env = 0.15 * libm::exp(-6.9078 * tau / t);
                let q0 = libm::floor((tau - g) / tr) as i64;
                for q in q0 - 1..=q0 + 1 {
                    if q < 0 {
                        continue;
                    }
                    let d = (tau - g - q as f64 * tr) / 0.007;
                    env += libm::pow(rho, q as f64) * libm::exp(-d * d);
                }
                return amp * env;
            }
            let d = splash * 0.04 / libm::sqrt(fq.max(60.0) / 1000.0);
            let tt = tau - d;
            if tt < 0.0 {
                return 0.0;
            }
            let tf = 0.05f64.max(t * libm::exp(-slope * libm::log(fq.max(100.0) / 1000.0)));
            amp * 1f64.min(tt / 0.004) * libm::exp(-6.9078 * tt / tf)
        }
    };
    let s = p.seed;
    let mut l = tf_synth(len, fs, s * 2 + 1, mk(s * 2 + 11));
    let mut r = tf_synth(len, fs, s * 2 + 2, mk(s * 2 + 12));
    end_fade(&mut l, &mut r, fs, 0.08);
    unit(&mut l);
    unit(&mut r);
    Ir { l, r, lead: 0 }
}

// ---------- Space: the library of captured spaces, and the sculptor ----------

struct Lib {
    t: f64,
    slope: f64,
    pre: f64,
    build: f64,
    ds: f64,
    ne: i64,
    ea: f64,
    fl: f64,
    fh: f64,
}

const LIB: [Lib; 5] = [
    Lib { t: 4.2, slope: 0.18, pre: 0.012, build: 0.02, ds: 0.037, ne: 24, ea: 0.55, fl: 160.0, fh: 14000.0 },
    Lib { t: 7.0, slope: 0.5, pre: 0.045, build: 0.14, ds: 0.0, ne: 0, ea: 0.0, fl: 90.0, fh: 9000.0 },
    Lib { t: 3.3, slope: 0.28, pre: 0.02, build: 0.03, ds: 0.11, ne: 14, ea: 0.7, fl: 60.0, fh: 11000.0 },
    Lib { t: 1.7, slope: 0.0, pre: 0.005, build: 0.004, ds: 0.0, ne: 0, ea: 0.0, fl: 200.0, fh: 18000.0 },
    Lib { t: 9.0, slope: 0.75, pre: 0.08, build: 0.22, ds: 0.21, ne: 9, ea: 0.35, fl: 70.0, fh: 6000.0 },
];

/// A library space's stereo response, before sculpting (the artifact's `libIR`).
pub fn lib_ir(i: usize, fs: f64) -> (Vec<f64>, Vec<f64>) {
    let sp = &LIB[i];
    let len = jround(12f64.min(sp.t * 1.15) * fs) as usize;
    let half = win_len(1024, fs) / 2;
    let name_len = SPACES[i].len() as u64;
    let mut out: Vec<Vec<f64>> = Vec::with_capacity(2);
    for c in 0..2u64 {
        let seed = 101 + c * 17 + name_len;
        let mut r = Rng32::new(seed);
        let jit: Vec<f64> = (0..half).map(|_| libm::pow(10.0, randn(&mut r) * 3.0 / 20.0)).collect();
        out.push(tf_synth(len, fs, seed * 3, |fq, tau, k| {
            let t = tau - sp.pre;
            if t < 0.0 {
                return 0.0;
            }
            let a = jit[k] / libm::sqrt(1.0 + libm::pow(sp.fl / fq, 4.0)) / libm::sqrt(1.0 + libm::pow(fq / sp.fh, 4.0));
            let tf = 0.08f64.max(sp.t * libm::exp(-sp.slope * libm::log(fq.max(80.0) / 1000.0)));
            let mut env = libm::exp(-6.9078 * t / tf) * 1f64.min(t / sp.build + 0.02);
            if sp.ne != 0 {
                let k0 = jround(t / sp.ds) as i64;
                for q in k0 - 1..=k0 + 1 {
                    if q < 1 || q > sp.ne {
                        continue;
                    }
                    let d = (t - q as f64 * sp.ds) / 0.006;
                    env += sp.ea * libm::exp(-6.9078 * q as f64 * sp.ds / tf) * libm::exp(-d * d);
                }
            }
            a * env
        }));
    }
    let mut r = out.pop().unwrap_or_default();
    let mut l = out.pop().unwrap_or_default();
    end_fade(&mut l, &mut r, fs, 0.1);
    (l, r)
}

/// Cubic resampling by `ratio` (above 1 reads faster: higher and shorter).
fn resample(x: &[f64], ratio: f64) -> Vec<f64> {
    let n = (libm::floor(x.len() as f64 / ratio) as usize).max(8);
    let get = |i: i64| if i >= 0 && (i as usize) < x.len() { x[i as usize] } else { 0.0 };
    (0..n)
        .map(|i| {
            let p = i as f64 * ratio;
            let fl = libm::floor(p);
            let fr = p - fl;
            let i0 = fl as i64;
            let (a, b, c, d) = (get((i0 - 1).max(0)), get(i0), get(i0 + 1), get(i0 + 2));
            b + 0.5 * fr * (c - a + fr * (2.0 * a - 5.0 * b + 4.0 * c - d + fr * (3.0 * (b - c) + d - a)))
        })
        .collect()
}

/// Stretch in time keeping the spectrum: magnitudes interpolated between frames, random phases.
fn stretch_tf(x: Vec<f64>, s: f64, seed: u64, fs: f64) -> Vec<f64> {
    let nw = win_len(2048, fs);
    if x.len() < 2 * nw {
        return x;
    }
    let (hop, half) = (nw / 4, nw / 2);
    let frames = x.len().div_ceil(hop) + 1;
    let win = sqrt_hann(nw);
    let fft = Fft::new(nw);
    let mut mags = vec![0.0; frames * (half + 1)];
    let (mut re, mut im) = (vec![0.0; nw], vec![0.0; nw]);
    for m in 0..frames {
        let base = (m * hop) as i64 - half as i64;
        re.fill(0.0);
        im.fill(0.0);
        for i in 0..nw {
            let j = base + i as i64;
            if j >= 0 && (j as usize) < x.len() {
                re[i] = x[j as usize] * win[i];
            }
        }
        fft.run(&mut re, &mut im, false);
        for k in 0..=half {
            mags[m * (half + 1) + k] = hypot_js(&[re[k], im[k]]);
        }
    }
    let out_len = jround(x.len() as f64 * s) as usize;
    let frames_out = out_len.div_ceil(hop) + 1;
    let mut out = vec![0.0; out_len];
    let mut r = Rng32::new(seed);
    for m in 0..frames_out {
        let p = m as f64 / s;
        let fl = libm::floor(p);
        let i0 = (fl as usize).min(frames - 1);
        let i1 = (i0 + 1).min(frames - 1);
        let fr = p - fl;
        re.fill(0.0);
        im.fill(0.0);
        for k in 0..=half {
            let a = mags[i0 * (half + 1) + k] * (1.0 - fr) + mags[i1 * (half + 1) + k] * fr;
            let ph = if k == 0 || k == half { 0.0 } else { TAU * r.next() };
            re[k] = a * libm::cos(ph);
            im[k] = a * libm::sin(ph);
            if k > 0 && k < half {
                re[nw - k] = re[k];
                im[nw - k] = -im[k];
            }
        }
        fft.run(&mut re, &mut im, true);
        let base = (m * hop) as i64 - half as i64;
        for i in 0..nw {
            let j = base + i as i64;
            if j >= 0 && (j as usize) < out_len {
                out[j as usize] += re[i] * win[i] * 0.5;
            }
        }
    }
    out
}

/// Tilt the spectrum about 1 kHz: ±4.5 dB per octave at Tone ±1, held within ±24 dB.
fn tilt(x: Vec<f64>, tone: f64, fs: f64) -> Vec<f64> {
    if tone.abs() < 0.02 || x.is_empty() {
        return x;
    }
    let mut nf = 1;
    while nf < x.len() {
        nf <<= 1;
    }
    let (mut re, mut im) = (vec![0.0; nf], vec![0.0; nf]);
    re[..x.len()].copy_from_slice(&x);
    let fft = Fft::new(nf);
    fft.run(&mut re, &mut im, false);
    let h = nf >> 1;
    for k in 0..=h {
        let g = libm::pow(10.0, clamp(tone * 4.5 * libm::log2((k as f64 * fs / nf as f64).max(20.0) / 1000.0), -24.0, 24.0) / 20.0);
        re[k] *= g;
        im[k] *= g;
        if k > 0 && k < h {
            re[nf - k] *= g;
            im[nf - k] *= g;
        }
    }
    fft.run(&mut re, &mut im, true);
    re.truncate(x.len());
    re
}

/// Sculpt a captured space (the artifact's `shapeSpace`): trim, envelope, pitch, stretch, cap at
/// 20 s, tilt, swell (a reversed copy of the start rising before the note), fade and normalise.
fn shape_space(p: &Space, base_l: &[f64], base_r: &[f64], fs: f64) -> Ir {
    let n0 = base_l.len();
    let a = libm::floor(p.trim_s * n0 as f64) as usize;
    let b = (a + 256).max(libm::floor(p.trim_e * n0 as f64) as usize);
    let cut = |x: &[f64]| {
        let s = a.min(x.len());
        let e = b.min(x.len()).max(s);
        x[s..e].to_vec()
    };
    let mut ch = [cut(base_l), cut(base_r)];
    let nn = ch[0].len();
    let den = if nn > 1 { nn - 1 } else { 1 };
    for x in ch.iter_mut() {
        for i in 0..nn.min(x.len()) {
            let u = i as f64 / den as f64 * 3.0;
            let k = (libm::floor(u) as usize).min(2);
            let fr = u - k as f64;
            let s = 0.5 - 0.5 * libm::cos(PI * fr);
            x[i] *= libm::pow(10.0, (p.env[k] * (1.0 - s) + p.env[k + 1] * s) / 20.0);
        }
    }
    if p.pitch.abs() > 0.01 {
        let ratio = libm::pow(2.0, p.pitch / 12.0);
        ch = [resample(&ch[0], ratio), resample(&ch[1], ratio)];
    }
    if (p.stretch - 1.0).abs() > 0.02 {
        let [x0, x1] = ch;
        ch = [stretch_tf(x0, p.stretch, p.seed, fs), stretch_tf(x1, p.stretch, p.seed + 1, fs)];
    }
    let cap = jround(20.0 * fs) as usize;
    let [mut l, mut r] = ch;
    l.truncate(cap);
    r.truncate(cap);
    let mut l = tilt(l, p.tone, fs);
    let mut r = tilt(r, p.tone, fs);
    let mut lead = 0;
    if p.swell > 0.01 {
        lead = l.len().min(jround(2.5 * fs) as usize);
        let ph = p.swell * PI / 2.0;
        let (cn, sn) = (libm::cos(ph), libm::sin(ph));
        let (mut ol, mut or) = (vec![0.0; lead + l.len()], vec![0.0; lead + r.len()]);
        for i in 0..l.len() {
            ol[lead + i] = cn * l[i];
        }
        for i in 0..r.len() {
            or[lead + i] = cn * r[i];
        }
        for i in 0..lead {
            ol[i] += sn * l[lead - 1 - i];
            if lead - 1 - i < r.len() {
                or[i] += sn * r[lead - 1 - i];
            }
        }
        l = ol;
        r = or;
    }
    end_fade(&mut l, &mut r, fs, 0.05);
    unit(&mut l);
    unit(&mut r);
    Ir { l, r, lead }
}

/// One engine's response (0 Room, 1 Hall, 2 Plate, 3 Space) at the settings, macros applied. A
/// Space made from a file takes `file` (only its first 12 s, over the shorter side, are used);
/// None when it is missing or empty, or the engine is not one of the four.
pub fn engine_ir(p: &Params, e: usize, fs: f64, file: Option<(&[f32], &[f32])>) -> Option<Ir> {
    match e {
        0 => Some(gen_room(&room_eff(p), fs)),
        1 => Some(gen_hall(&hall_eff(p), fs)),
        2 => Some(gen_plate(&plate_eff(p), fs)),
        3 => {
            let sp = space_eff(p);
            if sp.lib == FILE {
                let (l, r) = file?;
                let n = l.len().min(r.len()).min(jround(MAX_FILE_S * fs) as usize);
                if n == 0 {
                    return None;
                }
                // A sample that is not a number is silence, as in the render.
                let wide = |x: &[f32]| -> Vec<f64> { x[..n].iter().map(|&v| if v.is_finite() { v as f64 } else { 0.0 }).collect() };
                Some(shape_space(&sp, &wide(l), &wide(r), fs))
            } else {
                let (l, r) = lib_ir(sp.lib, fs);
                Some(shape_space(&sp, &l, &r, fs))
            }
        }
        _ => None,
    }
}

// ---------- Territory ----------

/// Each engine's gain over a graph's 129 points: the nodes' shares stacked in the priority
/// order, boundaries through monotone cubics, gains at equal power (√(4·share), 1 at an even
/// share).
pub fn terr_gains(sh: &[[f64; 4]; NODES], order: &[usize; 4]) -> [[f64; TERR]; 4] {
    let mut c = [[0.0; NODES]; 3];
    for j in 0..NODES {
        let mut a = 0.0;
        for k in 0..3 {
            a += sh[j][order[k]];
            c[k][j] = a;
        }
    }
    let (f0, f1, f2) = (pchip(&c[0]), pchip(&c[1]), pchip(&c[2]));
    let mut g = [[0.0; TERR]; 4];
    for i in 0..TERR {
        let u = i as f64 / 128.0;
        let c1 = clamp(f0(u), 0.0, 1.0);
        let c2 = clamp(f1(u).max(c1), 0.0, 1.0);
        let c3 = clamp(f2(u).max(c2), 0.0, 1.0);
        let mut s = [0.0; 4];
        s[order[0]] = c1;
        s[order[1]] = c2 - c1;
        s[order[2]] = c3 - c2;
        s[order[3]] = 1.0 - c3;
        for e in 0..4 {
            g[e][i] = libm::sqrt(4.0 * s[e]);
        }
    }
    g
}

/// Shape a response by its age share: 5 ms to 20 s on a log scale, measured from the note.
fn age_win(ir: &mut Ir, fs: f64, gains: &[f64; TERR]) {
    let la = libm::log(4000.0);
    for i in 0..ir.l.len() {
        let age = (i.abs_diff(ir.lead) as f64 / fs).max(0.005);
        let u = clamp(libm::log(age / 0.005) / la, 0.0, 1.0) * 128.0;
        let k = (libm::floor(u) as usize).min(127);
        let g = gains[k] * (1.0 - (u - k as f64)) + gains[k + 1] * (u - k as f64);
        ir.l[i] *= g;
        ir.r[i] *= g;
    }
}

/// A frequency share's gain at `hz`: 20 Hz to 20 kHz on a log scale, held beyond.
pub fn freq_gain_at(fg: &[f64; TERR], hz: f64) -> f64 {
    let u = clamp(libm::log(hz.max(20.0) / 20.0) / libm::log(1000.0), 0.0, 1.0) * 128.0;
    let k = (libm::floor(u) as usize).min(127);
    fg[k] * (1.0 - (u - k as f64)) + fg[k + 1] * (u - k as f64)
}

fn flat(g: &[f64; TERR]) -> bool {
    g.iter().all(|&v| v == 1.0)
}

/// Filter a response by its frequency share, zero-phase: the response padded `pad` samples each
/// side (where the filter rings), its spectrum scaled bin by bin, as the artifact scales the
/// source's whole spectrum.
fn freq_filter(ir: &Ir, fg: &[f64; TERR], fs: f64, pad: usize) -> Ir {
    let n = ir.l.len() + 2 * pad;
    let mut nf = 1;
    while nf < n {
        nf <<= 1;
    }
    let (mut re, mut im) = (vec![0.0; nf], vec![0.0; nf]);
    re[pad..pad + ir.l.len()].copy_from_slice(&ir.l);
    im[pad..pad + ir.r.len()].copy_from_slice(&ir.r);
    let fft = Fft::new(nf);
    fft.run(&mut re, &mut im, false);
    let h = nf >> 1;
    for k in 0..=h {
        let g = freq_gain_at(fg, k as f64 * fs / nf as f64);
        re[k] *= g;
        im[k] *= g;
        if k > 0 && k < h {
            re[nf - k] *= g;
            im[nf - k] *= g;
        }
    }
    fft.run(&mut re, &mut im, true);
    re.truncate(n);
    im.truncate(n);
    Ir { l: re, r: im, lead: ir.lead + pad }
}

// ---------- Carve: lookahead spectral masking between the engines ----------

/// Duck each engine after the first in `order` where the engines before it are louder (smoothed
/// over ±2 bins and ±1 frame): by up to 12 dB × depth, from 6 dB quieter to 6 dB louder.
fn carve(irs: &mut [Ir; 4], order: &[usize; 4], depth: f64, fs: f64) {
    let nw = win_len(1024, fs);
    let (hop, half) = (nw / 4, nw / 2);
    let nb = half + 1;
    let win = sqrt_hann(nw);
    let fft = Fft::new(nw);
    let max_lead = irs.iter().map(|i| i.lead).max().unwrap_or(0);
    let max_len = irs.iter().map(|i| i.l.len() - i.lead.min(i.l.len())).max().unwrap_or(0);
    let frames = (max_lead + max_len).div_ceil(hop) + 6;
    let (mut re, mut im) = (vec![0.0; nw], vec![0.0; nw]);
    // Fill the frame starting at `base` from a response; whether any of it was there.
    let frame = |ir: &Ir, base: i64, re: &mut [f64], im: &mut [f64]| -> bool {
        let mut any = false;
        for i in 0..nw {
            let j = base + i as i64;
            if j >= 0 && (j as usize) < ir.l.len() {
                re[i] = ir.l[j as usize] * win[i];
                im[i] = ir.r[j as usize] * win[i];
                any = true;
            } else {
                re[i] = 0.0;
                im[i] = 0.0;
            }
        }
        any
    };
    let mut maps: Vec<Vec<f64>> = Vec::with_capacity(4);
    let mut t = vec![0.0; frames * nb];
    for ir in irs.iter() {
        let off = ir.lead as i64 - max_lead as i64;
        let mut s = vec![0.0; frames * nb];
        for m in 0..frames {
            let base = (m as i64 - 3) * hop as i64 - half as i64 + off;
            frame(ir, base, &mut re, &mut im);
            fft.run(&mut re, &mut im, false);
            for k in 0..nb {
                let k2 = (nw - k) & (nw - 1);
                s[m * nb + k] = 0.5 * (re[k] * re[k] + im[k] * im[k] + re[k2] * re[k2] + im[k2] * im[k2]);
            }
        }
        for m in 0..frames {
            for k in 0..nb {
                let (mut a, mut c) = (0.0, 0.0);
                for d in -2i64..=2 {
                    let kk = k as i64 + d;
                    if kk >= 0 && kk < nb as i64 {
                        a += s[m * nb + kk as usize];
                        c += 1.0;
                    }
                }
                t[m * nb + k] = a / c;
            }
        }
        for m in 0..frames {
            for k in 0..nb {
                let (mut a, mut c) = (0.0, 0.0);
                for d in -1i64..=1 {
                    let mm = m as i64 + d;
                    if mm >= 0 && mm < frames as i64 {
                        a += t[mm as usize * nb + k];
                        c += 1.0;
                    }
                }
                s[m * nb + k] = a / c;
            }
        }
        maps.push(s);
    }
    drop(t);
    let mut carved: [Option<Ir>; 4] = [None, None, None, None];
    for pos in 1..4 {
        let e = order[pos];
        let ir = &irs[e];
        let off = ir.lead as i64 - max_lead as i64;
        let (mut ol, mut or) = (vec![0.0; ir.l.len()], vec![0.0; ir.r.len()]);
        for m in 0..frames {
            let base = (m as i64 - 3) * hop as i64 - half as i64 + off;
            if !frame(ir, base, &mut re, &mut im) {
                continue;
            }
            fft.run(&mut re, &mut im, false);
            for k in 0..nb {
                let mut mk = 0.0;
                for q in 0..pos {
                    mk += maps[order[q]][m * nb + k];
                }
                let ratio = 10.0 * libm::log10((mk + 1e-18) / (maps[e][m * nb + k] + 1e-18));
                let g = libm::pow(10.0, -12.0 * depth * clamp((ratio + 6.0) / 12.0, 0.0, 1.0) / 20.0);
                re[k] *= g;
                im[k] *= g;
                if k > 0 && k < half {
                    re[nw - k] *= g;
                    im[nw - k] *= g;
                }
            }
            fft.run(&mut re, &mut im, true);
            for i in 0..nw {
                let j = base + i as i64;
                if j >= 0 && (j as usize) < ir.l.len() {
                    ol[j as usize] += re[i] * win[i] * 0.5;
                    or[j as usize] += im[i] * win[i] * 0.5;
                }
            }
        }
        carved[e] = Some(Ir { l: ol, r: or, lead: ir.lead });
    }
    for (e, c) in carved.into_iter().enumerate() {
        if let Some(c) = c {
            irs[e] = c;
        }
    }
}

// ---------- Agreement between the engines, and Align ----------

/// How each pair of engines agrees over its first 0.4 s, 100–800 Hz: the strongest normalised
/// correlation within ±1 ms, its lag (samples) and its polarity.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Agreement {
    pub rho: [[f64; 4]; 4],
    pub lag: [[i64; 4]; 4],
    pub pol: [[f64; 4]; 4],
}

/// A biquad's state, run on across calls (direct form I).
struct Run {
    c: [f64; 5],
    x1: f64,
    x2: f64,
    y1: f64,
    y2: f64,
}

impl Run {
    fn new(c: &Bq) -> Run {
        Run { c: c.0, x1: 0.0, x2: 0.0, y1: 0.0, y2: 0.0 }
    }

    fn step(&mut self, v: &mut f64) {
        let c = self.c;
        let xi = *v;
        let y = c[0] * xi + c[1] * self.x1 + c[2] * self.x2 - c[3] * self.y1 - c[4] * self.y2;
        self.x2 = self.x1;
        self.x1 = xi;
        self.y2 = self.y1;
        self.y1 = y;
        *v = y;
    }
}

fn bq_run(x: &mut [f64], c: &Bq) {
    let mut s = Run::new(c);
    x.iter_mut().for_each(|v| s.step(v));
}

/// Forward, then backward: no phase shift (the artifact's `zeroPhase`).
fn zero_phase(x: &mut [f64], c: &Bq) {
    bq_run(x, c);
    let mut s = Run::new(c);
    x.iter_mut().rev().for_each(|v| s.step(v));
}

fn agreement(irs: &[Ir; 4], fs: f64) -> Agreement {
    let n = jround(0.4 * fs) as usize;
    let (hp, lp) = (biquad(false, 100.0, fs, 0.707), biquad(true, 800.0, fs, 0.707));
    let sig: Vec<Vec<f64>> = irs
        .iter()
        .map(|ir| {
            let mut s = vec![0.0; n];
            for i in 0..n {
                let j = ir.lead + i;
                if j < ir.l.len() {
                    s[i] = 0.5 * (ir.l[j] + ir.r[j]);
                }
            }
            bq_run(&mut s, &hp);
            bq_run(&mut s, &lp);
            s
        })
        .collect();
    let reach = jround(0.001 * fs) as i64;
    let mut ag = Agreement { rho: [[1.0; 4]; 4], lag: [[0; 4]; 4], pol: [[1.0; 4]; 4] };
    for a in 0..4 {
        for b in 0..4 {
            if a == b {
                continue;
            }
            let (mut ea, mut eb) = (0.0, 0.0);
            for i in 0..n {
                ea += sig[a][i] * sig[a][i];
                eb += sig[b][i] * sig[b][i];
            }
            let den = libm::sqrt(ea * eb);
            let den = if den > 0.0 { den } else { 1.0 };
            let (mut best, mut bl) = (0.0f64, 0i64);
            for l in -reach..=reach {
                let mut c = 0.0;
                for i in l.max(0)..(n as i64).min(n as i64 + l) {
                    c += sig[a][i as usize] * sig[b][(i - l) as usize];
                }
                if c.abs() > best.abs() {
                    best = c;
                    bl = l;
                }
            }
            ag.rho[a][b] = best.abs() / den;
            ag.lag[a][b] = bl;
            ag.pol[a][b] = if best < 0.0 { -1.0 } else { 1.0 };
        }
    }
    ag
}

/// Turn a response over and move it by `lag` samples (later when positive).
fn shift_ir(ir: Ir, lag: i64, pol: f64) -> Ir {
    let Ir { mut l, mut r, mut lead } = ir;
    if pol < 0.0 {
        l.iter_mut().for_each(|v| *v = -*v);
        r.iter_mut().for_each(|v| *v = -*v);
    }
    if lag > 0 {
        let z = vec![0.0; lag as usize];
        l.splice(0..0, z.iter().copied());
        r.splice(0..0, z.iter().copied());
    } else if lag < 0 {
        lead = (l.len() - 1).min((lead as i64 - lag) as usize);
    }
    Ir { l, r, lead }
}

/// Each engine's energy over age, per second (the Impulse view).
fn impulse_curves(fin: &[Ir; 4], fs: f64) -> [[f64; AGE_BINS]; 4] {
    let la = libm::log(4000.0);
    let mut out = [[0.0; AGE_BINS]; 4];
    for (e, ir) in fin.iter().enumerate() {
        let mut ev = [0.0f64; AGE_BINS];
        for i in 0..ir.l.len() {
            let age = ((i as f64 - ir.lead as f64).abs() / fs).max(0.005);
            let u = libm::log(age / 0.005) / la;
            if u >= 1.0 {
                continue;
            }
            let b = libm::floor(u * AGE_BINS as f64) as usize;
            ev[b] += 0.5 * (ir.l[i] * ir.l[i] + ir.r[i] * ir.r[i]);
        }
        for b in 0..AGE_BINS {
            let t0 = 0.005 * libm::pow(4000.0, b as f64 / AGE_BINS as f64);
            let t1 = 0.005 * libm::pow(4000.0, (b + 1) as f64 / AGE_BINS as f64);
            out[e][b] = ev[b] / (t1 - t0);
        }
    }
    out
}

/// Each engine's weight: the Balance pad's corner (equal power), its trim, mute and solo.
pub fn weights(p: &Params) -> [f64; 4] {
    let (x, y) = (p.bal[0], p.bal[1]);
    let w = [libm::sqrt((1.0 - x) * (1.0 - y)), libm::sqrt(x * (1.0 - y)), libm::sqrt((1.0 - x) * y), libm::sqrt(x * y)];
    let any = p.solo.iter().any(|&s| s);
    let mut out = [0.0; 4];
    for e in 0..4 {
        out[e] = if p.mute[e] || (any && !p.solo[e]) { 0.0 } else { w[e] * libm::pow(10.0, p.trim[e] / 20.0) };
    }
    out
}

// ---------- the blended response ----------

/// The four engines negotiated and blended into one stereo response, ready to convolve.
pub struct Prepared {
    pub ir: Ir,
    pub agree: Agreement,
    pub impulse: [[f64; AGE_BINS]; 4],
    /// Each heard engine's response, negotiated and given its frequency share but not weighed, as
    /// the stage's band energies (`STAGE_BANDS` a frame, frames half the stage's window apart);
    /// empty for an engine not heard. Display only (the window's Song view).
    pub bands: [Vec<f64>; 4],
    /// Where each of those responses' notes fall: samples of it before the note (a swell's).
    pub band_lead: [usize; 4],
    pub fs: f64,
    /// The settings it was made from (the first `IR_PARAMS`).
    pub key: Vec<f64>,
}

/// Negotiate the engines' responses (made by `engine_ir` from the same settings) and blend them:
/// age shares, Carve, the agreement, Align, the Impulse view's curves, frequency shares and the
/// weights.
pub fn prepare(p: &Params, raw: [&Ir; 4], fs: f64, key: &[f64]) -> Prepared {
    let age = terr_gains(&p.age, &p.order);
    let freq = terr_gains(&p.freq, &p.order);
    let mut fin: [Ir; 4] = [raw[0].clone(), raw[1].clone(), raw[2].clone(), raw[3].clone()];
    for e in 0..4 {
        age_win(&mut fin[e], fs, &age[e]);
    }
    if p.neg.carve > 0.004 {
        carve(&mut fin, &p.order, p.neg.carve, fs);
    }
    let agree = agreement(&fin, fs);
    let rf = p.order[0];
    if p.neg.align {
        for e in 0..4 {
            if e == rf {
                continue;
            }
            let (rho, lag, pol) = (agree.rho[rf][e], agree.lag[rf][e], agree.pol[rf][e]);
            if rho >= 0.2 && (lag != 0 || pol < 0.0) && !fin[e].l.is_empty() {
                let ir = core::mem::replace(&mut fin[e], Ir { l: Vec::new(), r: Vec::new(), lead: 0 });
                fin[e] = shift_ir(ir, lag, pol);
            }
        }
    }
    let impulse = impulse_curves(&fin, fs);
    let w = weights(p);
    let pad = jround(FREQ_PAD_S * fs) as usize;
    let mut parts: Vec<(usize, f64, Ir)> = Vec::new();
    for (e, ir) in fin.into_iter().enumerate() {
        if !(w[e] > 1e-5) || ir.l.is_empty() {
            continue;
        }
        parts.push((e, w[e], if flat(&freq[e]) { ir } else { freq_filter(&ir, &freq[e], fs, pad) }));
    }
    let lead = parts.iter().map(|q| q.2.lead).max().unwrap_or(0);
    let len = parts.iter().map(|q| lead - q.2.lead + q.2.l.len()).max().unwrap_or(0);
    let mut ir = Ir { l: vec![0.0; len], r: vec![0.0; len], lead };
    for (_, w, part) in &parts {
        let off = lead - part.lead;
        for i in 0..part.l.len() {
            ir.l[off + i] += w * part.l[i];
            ir.r[off + i] += w * part.r[i];
        }
    }
    let mut bands: [Vec<f64>; 4] = [Vec::new(), Vec::new(), Vec::new(), Vec::new()];
    let mut band_lead = [0usize; 4];
    if !parts.is_empty() {
        let sb = StageBands::new(fs);
        for (e, _, part) in &parts {
            bands[*e] = sb.map(&part.l, &part.r);
            band_lead[*e] = part.lead;
        }
    }
    Prepared { ir, agree, impulse, bands, band_lead, fs, key: key.to_vec() }
}

/// The report `md_reverb_quad_report` writes: strengths, lags and polarities (each 4×4, row by
/// row), then each engine's energy curve.
pub fn report(pr: &Prepared) -> Vec<f64> {
    let mut out = Vec::with_capacity(REPORT);
    for a in 0..4 {
        out.extend_from_slice(&pr.agree.rho[a]);
    }
    for a in 0..4 {
        out.extend(pr.agree.lag[a].iter().map(|&v| v as f64));
    }
    for a in 0..4 {
        out.extend_from_slice(&pr.agree.pol[a]);
    }
    for e in 0..4 {
        out.extend_from_slice(&pr.impulse[e]);
    }
    out
}

// ---------- the stage (the window's Song view: display only, never heard) ----------

/// The stage's bands (the artifact's `NB`): 40 Hz to 16 kHz, evenly spaced in pitch.
pub const STAGE_BANDS: usize = 64;
/// The stage's columns at most: the window draws them at its own width.
pub const STAGE_COLS: usize = 1600;
/// The Space view's peaks (the artifact's `PK`).
pub const SPACE_PEAKS: usize = 300;

/// The artifact's `bandMap` window and bands: a 4096-sample Hann window at 44.1 and 48 kHz
/// (scaled at other rates), each band the mean power of its bins.
struct StageBands {
    fft: Fft,
    w: Vec<f64>,
    edge: [usize; STAGE_BANDS + 1],
}

impl StageBands {
    fn new(fs: f64) -> StageBands {
        let nw = win_len(4096, fs);
        let mut edge = [0usize; STAGE_BANDS + 1];
        for (b, x) in edge.iter_mut().enumerate() {
            *x = (jround(40.0 * libm::pow(400.0, b as f64 / STAGE_BANDS as f64) * nw as f64 / fs) as usize).max(1);
        }
        StageBands { fft: Fft::new(nw), w: hann(nw), edge }
    }

    fn nw(&self) -> usize {
        self.w.len()
    }

    /// One frame's band powers: `x(i)` is the frame's i-th sample, already the mono sum.
    fn frame(&self, x: impl Fn(usize) -> f64, re: &mut [f64], im: &mut [f64], out: &mut [f64]) {
        let nw = self.nw();
        for i in 0..nw {
            re[i] = x(i) * self.w[i];
            im[i] = 0.0;
        }
        self.fft.run(re, im, false);
        for b in 0..STAGE_BANDS {
            let a = self.edge[b];
            let e = (a + 1).max(self.edge[b + 1]);
            let (mut s, mut c) = (0.0, 0usize);
            let mut k = a;
            while k < e && k < nw / 2 {
                s += re[k] * re[k] + im[k] * im[k];
                c += 1;
                k += 1;
            }
            out[b] = if c > 0 { s / c as f64 } else { 0.0 };
        }
    }

    /// A stereo response's band powers over its mono sum (the artifact's `bandMap`), frame by
    /// frame half a window apart, each frame centred on its sample (the first on sample 0), so
    /// that every sample is heard by two frames, the first and last included.
    fn map(&self, l: &[f64], r: &[f64]) -> Vec<f64> {
        let nw = self.nw();
        let hop = nw / 2;
        let n = l.len().min(r.len());
        let frames = n.div_ceil(hop) + 1;
        let mut out = vec![0.0; frames * STAGE_BANDS];
        let (mut re, mut im) = (vec![0.0; nw], vec![0.0; nw]);
        for m in 0..frames {
            let o = (m * hop) as i64 - hop as i64;
            let x = |i: usize| {
                let k = o + i as i64;
                if k >= 0 && (k as usize) < n { 0.5 * (l[k as usize] + r[k as usize]) } else { 0.0 }
            };
            self.frame(x, &mut re, &mut im, &mut out[m * STAGE_BANDS..(m + 1) * STAGE_BANDS]);
        }
        out
    }
}

/// The stage's grid over a span of samples: its columns, and the samples from one to the next
/// (half the window, or more so that there are no more than `STAGE_COLS`).
pub fn stage_grid(span: usize, fs: f64) -> (usize, usize) {
    let step = (win_len(4096, fs) / 2).max(span.div_ceil(STAGE_COLS));
    (span.div_ceil(step).max(1), step)
}

/// The stage (the artifact's Song view) over `span` samples from the input's start: the
/// input's band powers column by column (column `c` centred on sample `c × step`), then each
/// engine's reverb (Room, Hall, Plate, Space), each `cols × STAGE_BANDS` into `out`. An engine's
/// reverb is the input's band powers convolved with its response's: an estimate in power, as the
/// render convolves once, with the blend. Not weighed, so the window can weigh it as the Balance
/// pad moves. False when `out` is too short.
pub fn stage(pr: &Prepared, in_l: &[f32], in_r: &[f32], span: usize, out: &mut [f32]) -> bool {
    let fs = pr.fs;
    let (cols, step) = stage_grid(span, fs);
    let nb = STAGE_BANDS;
    let plane = cols * nb;
    if out.len() < 5 * plane {
        return false;
    }
    let sb = StageBands::new(fs);
    let nw = sb.nw();
    let hop = nw / 2;
    let n = in_l.len().min(in_r.len());
    let fin = |v: f32| if v.is_finite() { v as f64 } else { 0.0 };
    let mut dry = vec![0.0; plane];
    let (mut re, mut im) = (vec![0.0; nw], vec![0.0; nw]);
    for c in 0..cols {
        let o = (c * step) as i64 - hop as i64;
        let x = |i: usize| {
            let k = o + i as i64;
            if k >= 0 && (k as usize) < n { 0.5 * (fin(in_l[k as usize]) + fin(in_r[k as usize])) } else { 0.0 }
        };
        sb.frame(x, &mut re, &mut im, &mut dry[c * nb..(c + 1) * nb]);
    }
    for i in 0..plane {
        out[i] = dry[i] as f32;
    }
    // A frame's power over the window's energy, by the hop it stands for: the response's frames
    // summed in power give its energy (periodic Hann: Σw² = 3/8 of its length).
    let k = hop as f64 / (0.375 * nw as f64);
    let mut acc = [0.0f64; STAGE_BANDS];
    for e in 0..4 {
        let o = &mut out[(1 + e) * plane..(2 + e) * plane];
        let bm = &pr.bands[e];
        let frames = bm.len() / nb;
        if frames == 0 {
            o.fill(0.0);
            continue;
        }
        // The response's frames gathered onto the stage's columns by where they sit after the
        // note (before it for a swell's lead).
        let lead = pr.band_lead[e] as f64;
        let at = |j: usize| jround((j as f64 * hop as f64 - lead) / step as f64) as i64;
        let (d0, d1) = (at(0), at(frames - 1));
        let span_d = (d1 - d0 + 1) as usize;
        let mut pooled = vec![0.0; span_d * nb];
        for j in 0..frames {
            let d = (at(j) - d0) as usize;
            for b in 0..nb {
                pooled[d * nb + b] += bm[j * nb + b];
            }
        }
        for c in 0..cols {
            acc.fill(0.0);
            for di in 0..span_d {
                let src = c as i64 - (d0 + di as i64);
                if src < 0 || src >= cols as i64 {
                    continue;
                }
                let x = &dry[src as usize * nb..(src as usize + 1) * nb];
                let h = &pooled[di * nb..(di + 1) * nb];
                for b in 0..nb {
                    acc[b] += x[b] * h[b];
                }
            }
            for b in 0..nb {
                o[c * nb + b] = (k * acc[b]) as f32;
            }
        }
    }
    true
}

/// The Space's captured response as its view draws it (the artifact's `basePeaks`): into `out`,
/// `SPACE_PEAKS` peaks of the louder side, the loudest 1; returns the response's length in
/// seconds. A library space (0 to 4) is made at the rate; a file (`FILE`) is its first 12 s.
/// None when the space is not one of these, or the file is missing or empty.
pub fn space_peaks(lib: usize, fs: f64, file: Option<(&[f32], &[f32])>, out: &mut [f64]) -> Option<f64> {
    if out.len() < SPACE_PEAKS {
        return None;
    }
    let (l, r) = if lib < SPACES.len() {
        lib_ir(lib, fs)
    } else if lib == FILE {
        let (l, r) = file?;
        let n = l.len().min(r.len()).min(jround(MAX_FILE_S * fs) as usize);
        let wide = |x: &[f32]| -> Vec<f64> { x[..n].iter().map(|&v| if v.is_finite() { v as f64 } else { 0.0 }).collect() };
        (wide(l), wide(r))
    } else {
        return None;
    };
    let n = l.len().min(r.len());
    if n == 0 {
        return None;
    }
    let mut mx = 0.0f64;
    for i in 0..SPACE_PEAKS {
        let mut m = 0.0f64;
        for j in i * n / SPACE_PEAKS..(i + 1) * n / SPACE_PEAKS {
            let v = l[j].abs().max(r[j].abs());
            if v > m {
                m = v;
            }
        }
        out[i] = m;
        if m > mx {
            mx = m;
        }
    }
    if mx > 0.0 {
        for v in out[..SPACE_PEAKS].iter_mut() {
            *v /= mx;
        }
    }
    Some(n as f64 / fs)
}

// ---------- the output stage ----------

fn pre_shift(neg: &Neg, fs: f64) -> i64 {
    jround(neg.pre_ms * fs / 1000.0) as i64
}

/// `n` zeros, or None when the memory cannot be had.
fn zeros(n: usize) -> Option<Vec<f64>> {
    let mut v = Vec::new();
    v.try_reserve_exact(n).ok()?;
    v.resize(n, 0.0);
    Some(v)
}

/// The response the output stage hears: the blend cut (low and high, zero-phase, with room to
/// ring either side) and widened. Linear, so this is the artifact's cutting and widening of the
/// reverb itself. None when the memory for it cannot be had.
fn shaped(pr: &Prepared, neg: &Neg) -> Option<Ir> {
    let fs = pr.fs;
    let src = &pr.ir;
    let ring = if neg.hp > 22.0 || neg.lp < 19500.0 { jround(RING_S * fs) as usize } else { 0 };
    let n = src.l.len().max(src.r.len()) + 2 * ring;
    let (mut l, mut r) = (zeros(n)?, zeros(n)?);
    l[ring..ring + src.l.len()].copy_from_slice(&src.l);
    r[ring..ring + src.r.len()].copy_from_slice(&src.r);
    if neg.hp > 22.0 {
        let c = biquad(false, neg.hp, fs, 0.707);
        zero_phase(&mut l, &c);
        zero_phase(&mut r, &c);
    }
    if neg.lp < 19500.0 {
        let c = biquad(true, neg.lp, fs, 0.707);
        zero_phase(&mut l, &c);
        zero_phase(&mut r, &c);
    }
    if (neg.width - 1.0).abs() > 0.01 {
        for i in 0..n {
            let m = 0.5 * (l[i] + r[i]);
            let s = 0.5 * (l[i] - r[i]) * neg.width;
            l[i] = m + s;
            r[i] = m - s;
        }
    }
    Some(Ir { l, r, lead: src.lead + ring })
}

/// Samples the reverb adds after its input: the response after the note, moved by the
/// pre-delay, and room for the cuts to ring out.
pub fn tail(pr: &Prepared, neg: &Neg) -> usize {
    if pr.ir.l.is_empty() {
        return 0;
    }
    let ring = if neg.hp > 22.0 || neg.lp < 19500.0 { jround(RING_S * pr.fs) as i64 } else { 0 };
    (pr.ir.l.len() as i64 - 1 - pr.ir.lead as i64 + ring + pre_shift(neg, pr.fs)).max(0) as usize
}

/// A stereo response made ready to convolve: overlap-add with one transform per block, the
/// response's sides packed as real and imaginary.
struct Conv {
    fft: Fft,
    b: usize,
    lh: usize,
    zr: Vec<f64>,
    zi: Vec<f64>,
    re: Vec<f64>,
    im: Vec<f64>,
    /// What the blocks so far add from the current block on.
    al: Vec<f64>,
    ar: Vec<f64>,
}

impl Conv {
    /// None when the memory for the transforms cannot be had.
    fn new(hl: &[f64], hr: &[f64]) -> Option<Conv> {
        let lh = hl.len().max(hr.len());
        let mut b = 8192;
        while b < lh {
            b <<= 1;
        }
        let nf = 2 * b;
        let fft = Fft::try_new(nf)?;
        let (mut zr, mut zi) = (zeros(nf)?, zeros(nf)?);
        zr[..hl.len()].copy_from_slice(hl);
        zi[..hr.len()].copy_from_slice(hr);
        fft.run(&mut zr, &mut zi, false);
        Some(Conv { fft, b, lh, zr, zi, re: zeros(nf)?, im: zeros(nf)?, al: zeros(nf)?, ar: zeros(nf)? })
    }

    /// Convolve `x` (`n` samples), handing each finished sample to `emit` in order, from the
    /// first.
    fn run(&mut self, n: usize, x: impl Fn(usize) -> f64, mut emit: impl FnMut(usize, f64, f64)) {
        let (b, lh) = (self.b, self.lh);
        if lh == 0 || n == 0 {
            return;
        }
        let nf = 2 * b;
        let Conv { fft, zr, zi, re, im, al, ar, .. } = self;
        let mut at = 0;
        while at < n {
            let m = b.min(n - at);
            re.fill(0.0);
            im.fill(0.0);
            for i in 0..m {
                re[i] = x(at + i);
            }
            fft.run(re, im, false);
            // Y = X·HL + i·X·HR: the inverse's real part is the left, its imaginary the right.
            for k in 0..nf {
                let k2 = (nf - k) & (nf - 1);
                let (ar0, ai0, br0, bi0) = (zr[k], zi[k], zr[k2], zi[k2]);
                let (lr, li, rr, ri) = ((ar0 + br0) / 2.0, (ai0 - bi0) / 2.0, (ai0 + bi0) / 2.0, -(ar0 - br0) / 2.0);
                let (xr, xi) = (re[k], im[k]);
                let (ylr, yli) = (xr * lr - xi * li, xr * li + xi * lr);
                let (yrr, yri) = (xr * rr - xi * ri, xr * ri + xi * rr);
                re[k] = ylr - yri;
                im[k] = yli + yrr;
            }
            fft.run(re, im, true);
            for t in 0..m + lh - 1 {
                al[t] += re[t];
                ar[t] += im[t];
            }
            // Later blocks start past these.
            for t in 0..m {
                emit(at + t, al[t], ar[t]);
            }
            al.copy_within(m.., 0);
            ar.copy_within(m.., 0);
            al[nf - m..].fill(0.0);
            ar[nf - m..].fill(0.0);
            at += m;
        }
        for t in 0..lh - 1 {
            emit(at + t, al[t], ar[t]);
        }
    }
}

/// Clarity's gain at each 2 ms block's start (one more for the last block's end): the dry's
/// level (10 ms RMS) against its 95th percentile, ducking up to `amount` dB from 35 dB below it
/// to 10 dB below, looking 16 ms ahead, held `hold_ms`, released over 120 ms.
fn clarity_gains(n: usize, dry: &[f64], amount: f64, hold_ms: f64, blk: usize) -> Vec<f64> {
    let nb = n.div_ceil(blk);
    let nb_in = dry.len().div_ceil(blk).clamp(1, nb.max(1));
    let sq: Vec<f64> = (0..nb).map(|b| (b * blk..((b + 1) * blk).min(dry.len())).map(|i| dry[i] * dry[i]).sum::<f64>() / blk as f64).collect();
    let lvl: Vec<f64> = (0..nb)
        .map(|b| {
            let mut s = 0.0;
            for d in -2i64..=2 {
                let k = b as i64 + d;
                if k >= 0 && (k as usize) < nb {
                    s += sq[k as usize];
                }
            }
            10.0 * libm::log10(s / 5.0 + 1e-12)
        })
        .collect();
    let mut srt: Vec<f64> = lvl[..nb_in.min(nb)].to_vec();
    srt.sort_by(|a, b| a.total_cmp(b));
    let rf = srt.get(libm::floor(srt.len() as f64 * 0.95) as usize).copied().unwrap_or(-120.0);
    let tg: Vec<f64> = lvl
        .iter()
        .map(|&v| {
            let u = clamp((v - (rf - 35.0)) / 25.0, 0.0, 1.0);
            amount * u * u * (3.0 - 2.0 * u)
        })
        .collect();
    let rel = libm::exp(-2.0 / 120.0);
    let hold = jround(hold_ms / 2.0) as i64;
    let (mut d, mut hc) = (0.0f64, 0i64);
    (0..=nb)
        .map(|b| {
            let v = (b..b + 9).filter_map(|k| tg.get(k).copied()).fold(0.0, f64::max);
            if v >= d {
                d = v;
                hc = hold;
            } else if hc > 0 {
                hc -= 1;
            } else {
                d *= rel;
            }
            libm::pow(10.0, -d / 20.0)
        })
        .collect()
}

/// Why a render could not be made. Nothing is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    /// The inputs and outputs are not the lengths the render needs.
    Lengths,
    /// The memory for the response and its transforms could not be had.
    Memory,
}

/// Render a stereo input (the reverb hears its mono sum) into `out`, the input plus `tail` long.
/// `wet`, when given, receives the reverb alone, at its level in the mix. Everything the render
/// needs is had before anything is written, so a refusal writes nothing.
pub fn render(pr: &Prepared, neg: &Neg, in_l: &[f32], in_r: &[f32], out_l: &mut [f32], out_r: &mut [f32], wet: Option<(&mut [f32], &mut [f32])>) -> Result<(), Refused> {
    let fs = pr.fs;
    let n_in = in_l.len();
    let n = n_in + tail(pr, neg);
    if n_in == 0 || in_r.len() != n_in || out_l.len() != n || out_r.len() != n || wet.as_ref().is_some_and(|(a, b)| a.len() != n || b.len() != n) {
        return Err(Refused::Lengths);
    }
    // A sample that is not a number is heard as silence: through the transform it would spoil
    // the whole block's reverb.
    let fin = |v: f32| if v.is_finite() { v as f64 } else { 0.0 };
    let mono = |i: usize| 0.5 * (fin(in_l[i]) + fin(in_r[i]));
    let blk = (jround(0.002 * fs) as usize).max(1);
    let gains = if neg.clarity > 0.05 {
        let mut dry = zeros(n_in).ok_or(Refused::Memory)?;
        for (i, d) in dry.iter_mut().enumerate() {
            *d = mono(i);
        }
        Some(clarity_gains(n, &dry, neg.clarity, neg.hold_ms, blk))
    } else {
        None
    };
    let ir = shaped(pr, neg).ok_or(Refused::Memory)?;
    let mut conv = if ir.l.is_empty() { None } else { Some(Conv::new(&ir.l, &ir.r).ok_or(Refused::Memory)?) };
    // Within block b the gain ramps from its start to the next block's.
    let duck = |i: usize| match &gains {
        Some(g) => {
            let b = i / blk;
            g[b] + (g[b + 1] - g[b]) / blk as f64 * (i - b * blk) as f64
        }
        None => 1.0,
    };
    let at0 = pre_shift(neg, fs) - ir.lead as i64;
    // A response that reaches before the clip (a swell, a pre-delay below zero, the cuts' and the
    // territory's ringing) is cut there; the reverb then comes in over the clip's first 5 ms, as
    // Chorus's wet does, so the cut makes no click.
    let fade = if at0 < 0 { (jround(0.005 * fs) as usize).clamp(1, n) } else { 0 };
    let a = neg.mix * PI / 2.0;
    let (dg, wg) = (libm::cos(a), libm::sin(a));
    let dry = |i: usize| if i < n_in { (in_l[i] as f64, in_r[i] as f64) } else { (0.0, 0.0) };
    for i in 0..n {
        let (xl, xr) = dry(i);
        out_l[i] = (dg * xl) as f32;
        out_r[i] = (dg * xr) as f32;
    }
    let mut wet = wet;
    if let Some((wl, wr)) = wet.as_mut() {
        wl.fill(0.0);
        wr.fill(0.0);
    }
    if let Some(c) = conv.as_mut() {
        c.run(n_in, mono, |t, yl, yr| {
            let idx = t as i64 + at0;
            if idx < 0 || idx >= n as i64 {
                return;
            }
            let i = idx as usize;
            let g = wg * duck(i) * if i < fade { i as f64 / fade as f64 } else { 1.0 };
            let (xl, xr) = dry(i);
            out_l[i] = (dg * xl + g * yl) as f32;
            out_r[i] = (dg * xr + g * yr) as f32;
            if let Some((wl, wr)) = wet.as_mut() {
                wl[i] = (g * yl) as f32;
                wr[i] = (g * yr) as f32;
            }
        });
    }
    Ok(())
}


#[cfg(test)]
mod tests {
    use super::*;

    /// The artifact's starting state with its boot preset, Warm hall, in `from_params` order.
    pub(crate) fn warm_hall() -> Vec<f64> {
        let mut v = vec![
            0.5, 45.0, 50.0, 0.25, 0.5, 0.72, 0.5, // room
            2.8, 0.7, 0.35, 1.3, 0.5, 30.0, 7.0, // hall (Warm hall)
            0.0, 1.7, 0.2, 0.3, 0.4, 0.3, 0.35, 0.7, 0.65, 3.0, // plate
            1.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 5.0, // space: church
            0.62, 0.5, // balance
            0.0, 0.0, 0.0, 0.0, // trims
            0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, // mutes, solos
            0.0, 1.0, 2.0, 3.0, // order
        ];
        let age = [[0.55, 0.05, 0.30, 0.10], [0.40, 0.15, 0.30, 0.15], [0.15, 0.30, 0.30, 0.25], [0.05, 0.40, 0.20, 0.35], [0.02, 0.45, 0.13, 0.40], [0.01, 0.47, 0.12, 0.40]];
        for n in age {
            v.extend_from_slice(&n);
        }
        for _ in 0..NODES {
            v.extend_from_slice(&[0.25; 4]);
        }
        v.extend_from_slice(&[0.0, 0.0]); // macros
        v.extend_from_slice(&[0.35, 0.0, 3.0, 90.0, 20.0, 20000.0, 1.0, 0.0, 0.3]); // negotiate, output
        assert_eq!(v.len(), PARAMS);
        v
    }

    /// Shorter responses for quick tests: a short hall and plate, the tiled room.
    fn short() -> Vec<f64> {
        let mut v = warm_hall();
        v[7] = 0.6;
        v[15] = 0.5;
        v[24] = 3.0;
        v
    }

    fn all(p: &Params, fs: f64) -> [Ir; 4] {
        [0, 1, 2, 3].map(|e| engine_ir(p, e, fs, None).unwrap())
    }

    fn energy(x: &[f64]) -> f64 {
        x.iter().map(|v| v * v).sum()
    }

    fn energy32(x: &[f32]) -> f64 {
        x.iter().map(|&v| v as f64 * v as f64).sum()
    }

    fn prepared(v: &[f64], fs: f64) -> (Params, Prepared) {
        let p = from_params(v).unwrap();
        let raw = all(&p, fs);
        let pr = prepare(&p, [&raw[0], &raw[1], &raw[2], &raw[3]], fs, &v[..IR_PARAMS]);
        (p, pr)
    }

    /// Half a second of a decaying tone, then silence; the right side at half the left's level.
    fn input(n: usize) -> (Vec<f32>, Vec<f32>) {
        let l: Vec<f32> = (0..n).map(|i| if i < n / 2 { (0.3 * libm::sin(i as f64 * 0.05) * libm::exp(-(i as f64) / 4000.0)) as f32 } else { 0.0 }).collect();
        let r: Vec<f32> = l.iter().map(|v| v * 0.5).collect();
        (l, r)
    }

    fn run(pr: &Prepared, neg: &Neg, l: &[f32], r: &[f32]) -> (Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>) {
        let n = l.len() + tail(pr, neg);
        let (mut a, mut b, mut wl, mut wr) = (vec![0f32; n], vec![0f32; n], vec![0f32; n], vec![0f32; n]);
        assert_eq!(render(pr, neg, l, r, &mut a, &mut b, Some((&mut wl, &mut wr))), Ok(()));
        (a, b, wl, wr)
    }

    #[test]
    fn rounds_and_measures_as_javascript_does() {
        assert_eq!(jround(2.5), 3.0);
        assert_eq!(jround(-2.5), -2.0);
        assert_eq!(jround(0.49999999999999994), 0.0);
        assert_eq!(jround(-0.6), -1.0);
        assert_eq!(hypot_js(&[3.0, 4.0]), 5.0);
        assert_eq!(hypot_js(&[0.0, 0.0, 0.0]), 0.0);
    }

    #[test]
    fn settings_read_in_range_and_are_refused_outside_it() {
        let v = warm_hall();
        let p = from_params(&v).unwrap();
        assert_eq!(p.hall.decay, 2.8);
        assert_eq!(p.space.lib, 1);
        assert_eq!(p.order, [0, 1, 2, 3]);
        assert_eq!(p.neg.mix, 0.3);
        for (i, bad) in [(0, 1.5), (7, 0.3), (13, 0.5), (14, 0.5), (24, 6.0), (26, 0.02), (32, 13.0), (50, 1.0), (105, 0.5), (111, 301.0), (112, -0.1), (36, f64::NAN), (13, 4_294_967_296.0)] {
            let mut w = v.clone();
            w[i] = bad;
            assert!(from_params(&w).is_none(), "value {i} = {bad}");
        }
        assert!(from_params(&v[..PARAMS - 1]).is_none());
    }

    #[test]
    fn each_engine_makes_a_unit_response_and_the_same_one_twice() {
        let p = from_params(&short()).unwrap();
        for fs in [44_100.0, 48_000.0] {
            let a = all(&p, fs);
            let b = all(&p, fs);
            for e in 0..4 {
                assert_eq!(a[e], b[e], "engine {e} at {fs}");
                assert_eq!(a[e].l.len(), a[e].r.len());
                assert!((energy(&a[e].l) - 1.0).abs() < 1e-9 && (energy(&a[e].r) - 1.0).abs() < 1e-9, "engine {e}");
                assert_eq!(a[e].lead, 0);
            }
            // Hall: 0.6 s × 1.2 + 0.25 s; Plate: 0.5 s × 1.25 + 0.1 s; tiled: 1.7 s × 1.15.
            assert_eq!(a[1].l.len(), jround(0.97 * fs) as usize);
            assert_eq!(a[2].l.len(), jround(0.725 * fs) as usize);
            assert_eq!(a[3].l.len(), jround(1.955 * fs) as usize);
        }
    }

    #[test]
    fn the_hall_runs_on_distinct_prime_lines() {
        for (d, fs) in [(0.0, 44_100.0), (0.7, 48_000.0), (1.0, 96_000.0)] {
            let l = hall_lines(d, fs);
            for i in 0..32 {
                assert_eq!(next_prime(l[i]), l[i]);
                assert!(!l[..i].contains(&l[i]));
            }
        }
    }

    #[test]
    fn the_swell_puts_a_reversed_start_before_the_note() {
        let mut v = short();
        v[34] = 0.55;
        let p = from_params(&v).unwrap();
        let ir = engine_ir(&p, 3, 48_000.0, None).unwrap();
        // The tiled room is shorter than the swell's 2.5 s: the whole of it, reversed.
        assert_eq!(ir.lead, jround(1.955 * 48_000.0) as usize);
        let before = energy(&ir.l[..ir.lead]);
        assert!(before > 0.05 && before < 0.8, "{before}");
    }

    #[test]
    fn a_file_space_needs_its_file() {
        let mut v = warm_hall();
        v[24] = FILE as f64;
        let p = from_params(&v).unwrap();
        assert!(engine_ir(&p, 3, 48_000.0, None).is_none());
        assert!(engine_ir(&p, 3, 48_000.0, Some((&[], &[]))).is_none());
        let x: Vec<f32> = (0..24_000).map(|i| if i % 997 == 0 { 0.5 } else { 0.0 }).collect();
        let ir = engine_ir(&p, 3, 48_000.0, Some((&x, &x))).unwrap();
        assert!((energy(&ir.l) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn carve_leaves_the_first_engine_and_ducks_the_others_where_it_is_loud() {
        let p = from_params(&short()).unwrap();
        let raw = all(&p, 48_000.0);
        let mut c = raw.clone();
        carve(&mut c, &[1, 0, 2, 3], 1.0, 48_000.0);
        assert_eq!(c[1], raw[1]);
        for e in [0, 2, 3] {
            assert_eq!(c[e].l.len(), raw[e].l.len());
            let (a, b) = (energy(&raw[e].l), energy(&c[e].l));
            assert!(b < a && b > 0.01 * a, "engine {e}: {a} → {b}");
        }
        // No depth, no change but the window's own rounding.
        let mut z = raw.clone();
        carve(&mut z, &[0, 1, 2, 3], 0.0, 48_000.0);
        let worst = z[2].l.iter().zip(&raw[2].l).map(|(a, b)| (a - b).abs()).fold(0.0, f64::max);
        assert!(worst < 1e-12, "{worst}");
    }

    #[test]
    fn agreement_finds_a_moved_and_turned_copy_and_align_undoes_it() {
        let p = from_params(&short()).unwrap();
        let raw = all(&p, 48_000.0);
        let mut set = raw.clone();
        // The Plate as a copy of the Room 20 samples later, turned over.
        let mut moved = raw[0].clone();
        moved.l.splice(0..0, [0.0; 20]);
        moved.r.splice(0..0, [0.0; 20]);
        moved.l.iter_mut().chain(moved.r.iter_mut()).for_each(|x| *x = -*x);
        set[2] = moved;
        let ag = agreement(&set, 48_000.0);
        assert!(ag.rho[0][2] > 0.99, "{}", ag.rho[0][2]);
        assert_eq!(ag.lag[0][2], -20);
        assert_eq!(ag.pol[0][2], -1.0);
        assert_eq!((ag.rho[1][1], ag.lag[1][1], ag.pol[1][1]), (1.0, 0, 1.0));
        let back = shift_ir(set[2].clone(), ag.lag[0][2], ag.pol[0][2]);
        assert_eq!(back.lead, 20);
        assert_eq!(&back.l[20..20 + raw[0].l.len()], &raw[0].l[..]);
        // At 44.1 kHz the reach is 44 samples: a copy 46 later is not found at its lag.
        let mut far = raw[0].clone();
        far.l.splice(0..0, [0.0; 46]);
        far.r.splice(0..0, [0.0; 46]);
        set[2] = far;
        assert_ne!(agreement(&set, 44_100.0).lag[0][2], -46);
    }

    #[test]
    fn territory_shares_stack_in_the_priority_order_at_equal_power() {
        let even = [[0.25; 4]; NODES];
        let g = terr_gains(&even, &[2, 0, 3, 1]);
        assert!(g.iter().all(flat));
        let p = from_params(&warm_hall()).unwrap();
        let g = terr_gains(&p.age, &p.order);
        // Early on the Room leads (0.55), late the Hall (0.47): squared gains are shares × 4.
        assert!((g[0][0] * g[0][0] / 4.0 - 0.55).abs() < 1e-12);
        assert!((g[1][128] * g[1][128] / 4.0 - 0.47).abs() < 1e-12);
        for i in 0..TERR {
            let s: f64 = (0..4).map(|e| g[e][i] * g[e][i] / 4.0).sum();
            assert!((s - 1.0).abs() < 1e-12);
        }
    }

    #[test]
    fn the_render_is_the_same_twice_and_dry_at_no_mix() {
        let (p, pr) = prepared(&short(), 48_000.0);
        let (l, r) = input(24_000);
        let one = run(&pr, &p.neg, &l, &r);
        assert_eq!(one, run(&pr, &p.neg, &l, &r));
        assert!(one.2.iter().any(|&x| x != 0.0));
        // The mix is the dry at cos and the wet as written.
        let a = p.neg.mix * PI / 2.0;
        for i in (0..one.0.len()).step_by(97) {
            let x = if i < l.len() { l[i] as f64 } else { 0.0 };
            assert!((one.0[i] as f64 - (libm::cos(a) * x + one.2[i] as f64)).abs() < 1e-6, "{i}");
        }
        let dry = run(&pr, &Neg { mix: 0.0, ..p.neg }, &l, &r);
        assert_eq!(&dry.0[..l.len()], &l[..]);
        assert_eq!(&dry.1[..r.len()], &r[..]);
        assert!(dry.0[l.len()..].iter().all(|&x| x == 0.0));
        // The lengths must fit; nothing is written when they do not.
        let n = one.0.len();
        let (mut a, mut b) = (vec![7f32; n + 1], vec![7f32; n + 1]);
        assert_eq!(render(&pr, &p.neg, &l, &r, &mut a, &mut b, None), Err(Refused::Lengths));
        assert!(a.iter().all(|&x| x == 7.0));
    }

    #[test]
    fn the_reverb_hears_the_mono_sum_and_starts_with_its_pre_delay() {
        let mut v = short();
        v[104] = 0.0; // no carve
        v[106] = 0.0; // no clarity
        v[112] = 1.0; // all wet
        let (p, pr) = prepared(&v, 48_000.0);
        let mut l = vec![0f32; 4800];
        l[100] = 1.0;
        let r = vec![0f32; 4800];
        let one = run(&pr, &p.neg, &l, &r);
        // The reverb is the same as from a centred impulse of half the height.
        let (mut l2, mut r2) = (vec![0f32; 4800], vec![0f32; 4800]);
        l2[100] = 0.5;
        r2[100] = 0.5;
        let two = run(&pr, &p.neg, &l2, &r2);
        assert_eq!((&one.2, &one.3), (&two.2, &two.3));
        // The response itself, from the note on.
        for i in 0..2000 {
            assert!((one.0[100 + i] as f64 - 0.5 * pr.ir.l[i]).abs() < 1e-7, "{i}");
        }
        // With 50 ms of pre-delay nothing arrives before it.
        let late = Neg { pre_ms: 50.0, ..p.neg };
        assert_eq!(tail(&pr, &late), tail(&pr, &p.neg) + 2400);
        let two = run(&pr, &late, &l, &r);
        // (Before the onset the transform leaves only its rounding.)
        assert!(two.2[..2500].iter().all(|&x| x.abs() < 1e-12));
        assert!(two.2[2500..2600].iter().any(|&x| x.abs() > 1e-4));
        // A negative one starts the reverb before the note; what would come before the clip is
        // cut, and the reverb comes in over the clip's first 5 ms.
        let early = Neg { pre_ms: -200.0, ..p.neg };
        let three = run(&pr, &early, &l, &r);
        assert_eq!(three.0.len(), (l.len() + tail(&pr, &p.neg)).saturating_sub(9600).max(l.len()));
        for i in [0usize, 60, 120, 239, 240, 1000] {
            let g = (i as f64 / 240.0).min(1.0);
            assert!((three.2[i] as f64 - g * 0.5 * pr.ir.l[9600 - 100 + i]).abs() < 1e-7, "{i}");
        }
    }

    #[test]
    fn clarity_ducks_the_reverb_while_the_dry_plays() {
        let mut v = short();
        v[104] = 0.0;
        v[112] = 1.0;
        v[106] = 9.0;
        let (p, pr) = prepared(&v, 48_000.0);
        let (l, r) = input(48_000);
        let on = run(&pr, &p.neg, &l, &r);
        let off = run(&pr, &Neg { clarity: 0.0, ..p.neg }, &l, &r);
        let e = |x: &[f32], s: usize, t: usize| energy32(&x[s..t]);
        // Under the loud start: ducked by most of 9 dB; long after the dry ends: untouched.
        let duck = 10.0 * libm::log10(e(&on.0, 2400, 4800) / e(&off.0, 2400, 4800));
        assert!(duck < -6.0 && duck > -9.5, "{duck}");
        let late = 10.0 * libm::log10(e(&on.0, 100_000, 110_000) / e(&off.0, 100_000, 110_000));
        assert!(late.abs() < 0.001, "{late}");
    }

    #[test]
    fn the_cuts_and_the_width_shape_only_the_reverb() {
        let mut v = short();
        v[104] = 0.0;
        v[106] = 0.0;
        v[112] = 1.0;
        let (p, pr) = prepared(&v, 44_100.0);
        let (l, r) = input(22_050);
        let base = Neg { hp: 20.0, lp: 20000.0, width: 1.0, ..p.neg };
        let wide = run(&pr, &base, &l, &r);
        // Mono width: the reverb's sides are equal.
        let mono = run(&pr, &Neg { width: 0.0, ..base }, &l, &r);
        assert!(mono.2.iter().zip(&mono.3).all(|(a, b)| (a - b).abs() < 1e-12));
        // Cuts ring out in the extra 0.3 s and take energy away.
        let cut = Neg { hp: 600.0, lp: 3000.0, ..base };
        assert_eq!(tail(&pr, &cut), tail(&pr, &base) + 13_230);
        let c = run(&pr, &cut, &l, &r);
        assert!(energy32(&c.0) < 0.5 * energy32(&wide.0));
        let n = c.0.len();
        assert!(c.0[n - 10..].iter().all(|&x| x.abs() < 1e-7));
        // With no reverb in the mix the cuts change nothing.
        let dry = run(&pr, &Neg { mix: 0.0, ..cut }, &l, &r);
        assert_eq!(&dry.0[..l.len()], &l[..]);
    }

    #[test]
    fn rates_keep_the_artifacts_windows_at_44_1_and_48_khz_and_scale_elsewhere() {
        assert_eq!(win_len(1024, 44_100.0), 1024);
        assert_eq!(win_len(1024, 48_000.0), 1024);
        assert_eq!(win_len(1024, 96_000.0), 2048);
        assert_eq!(win_len(2048, 48_000.0), 2048);
        let p = from_params(&short()).unwrap();
        for fs in [8_000.0, 96_000.0] {
            for e in 0..4 {
                let ir = engine_ir(&p, e, fs, None).unwrap();
                assert!((energy(&ir.l) - 1.0).abs() < 1e-9, "engine {e} at {fs}");
            }
        }
    }

    #[test]
    fn weights_follow_the_pad_trims_mutes_and_solos() {
        let mut v = warm_hall();
        v[36] = 0.0;
        v[37] = 0.0;
        let p = from_params(&v).unwrap();
        assert_eq!(weights(&p), [1.0, 0.0, 0.0, 0.0]);
        v[36] = 0.5;
        v[37] = 0.5;
        v[38] = -6.0;
        v[43] = 1.0; // Hall muted
        let w = weights(&from_params(&v).unwrap());
        assert!((w[0] - 0.5 * libm::pow(10.0, -0.3)).abs() < 1e-12 && w[1] == 0.0 && w[2] == 0.5);
        v[49] = 1.0; // Space soloed
        let w = weights(&from_params(&v).unwrap());
        assert_eq!(w, [0.0, 0.0, 0.0, 0.5]);
        // Everything muted: no reverb at all, and no tail.
        for e in 0..4 {
            v[42 + e] = 1.0;
        }
        v[49] = 0.0;
        let (p, pr) = prepared(&v, 48_000.0);
        assert!(pr.ir.l.is_empty());
        assert_eq!(tail(&pr, &p.neg), 0);
        let (l, r) = input(4_800);
        let out = run(&pr, &p.neg, &l, &r);
        assert!(out.2.iter().all(|&x| x == 0.0));
    }

    #[test]
    fn a_frequency_share_filters_around_the_response_without_moving_it() {
        let mut v = short();
        // Room owns the lows, Hall the highs.
        for j in 0..NODES {
            let u = j as f64 / 5.0;
            let s = [0.25 + 0.2 * (1.0 - u), 0.25 + 0.2 * u, 0.15, 0.15];
            v[78 + 4 * j..82 + 4 * j].copy_from_slice(&s);
        }
        let (_, pr) = prepared(&v, 48_000.0);
        let (_, even) = prepared(&short(), 48_000.0);
        let pad = jround(FREQ_PAD_S * 48_000.0) as usize;
        assert_eq!(even.ir.lead, 0);
        assert_eq!(pr.ir.lead, pad);
        assert_eq!(pr.ir.l.len(), even.ir.l.len() + 2 * pad);
        // The energy around the note stays at the note.
        let peak = |x: &[f64]| x.iter().enumerate().fold((0, 0.0), |m, (i, &v)| if v.abs() > m.1 { (i, v.abs()) } else { m }).0;
        assert!((peak(&pr.ir.l) as i64 - (peak(&even.ir.l) + pad) as i64).abs() < 48);
    }

    #[test]
    fn a_reverb_that_starts_before_the_clip_comes_in_over_its_first_5_ms() {
        // Cinematic swell's Space and pre-delay: up to 2.5 s of reversed response before each note.
        let fs = 48_000.0;
        let mut v = short();
        v[24] = 4.0;
        v[34] = 0.55;
        v[111] = -80.0;
        v[112] = 0.45;
        let (p, pr) = prepared(&v, fs);
        // A dry rising from silence over 3 ms at the clip's start, and a note 0.3 s in.
        let n = 24_000;
        let l: Vec<f32> = (0..n)
            .map(|i| {
                let t = i as f64 / fs;
                let a = (t / 0.003).min(1.0) * libm::exp(-t * 20.0) * libm::sin(2.0 * PI * 220.0 * t);
                let b = if i >= 14_400 { libm::exp(-(i - 14_400) as f64 / 2000.0) * libm::sin(2.0 * PI * 330.0 * t) } else { 0.0 };
                (0.3 * (a + b)) as f32
            })
            .collect();
        let (a, b, wl, _) = run(&pr, &p.neg, &l, &l);
        // The reverb reaching before the clip is cut, and comes in from nothing.
        assert_eq!((a[0], b[0], wl[0]), (0.0, 0.0, 0.0));
        let fade = 240;
        let peak = wl.iter().fold(0f32, |m, &v| m.max(v.abs()));
        let step = |x: &[f32], from: usize, to: usize| (from..to).map(|i| (x[i + 1] - x[i]).abs()).fold(0f32, f32::max);
        // No step in the wet over its first 5 ms beyond what it makes on its own after them.
        assert!(step(&wl, 0, fade) <= 1.5 * step(&wl, fade, 4 * fade) + 1e-6 * peak, "{} {}", step(&wl, 0, fade), step(&wl, fade, 4 * fade));
        // Without it the first sample would be the swell's, mid-response.
        assert!(wl[fade].abs() > 1e-3 * peak);
        // A reverb that starts with its clip is not faded: pre-delay 0, no swell, no cuts, all wet
        // and no Clarity, so its first samples are the plain convolution's.
        let mut u = short();
        u[24] = 4.0;
        u[106] = 0.0;
        u[112] = 1.0;
        let (q, qr) = prepared(&u, fs);
        assert_eq!(qr.ir.lead, 0);
        let (_, _, w, _) = run(&qr, &q.neg, &l, &l);
        for i in 1..fade {
            let y: f64 = (0..=i).map(|k| qr.ir.l[k] * l[i - k] as f64).sum();
            assert!((w[i] as f64 - y).abs() < 1e-7, "{i}");
        }
        assert!(w[1..fade].iter().any(|&x| x != 0.0));
    }

    #[test]
    fn memory_that_cannot_be_had_is_refused_not_taken() {
        assert!(zeros(usize::MAX / 4).is_none());
        assert!(Fft::try_new(usize::MAX / 2 + 1).is_none());
        assert_eq!(zeros(3), Some(vec![0.0; 3]));
    }

    #[test]
    fn the_stage_spaces_its_columns_half_a_window_apart_up_to_its_columns() {
        assert_eq!(stage_grid(48_000, 48_000.0), (24, 2048));
        assert_eq!(stage_grid(44_100, 44_100.0), (22, 2048));
        assert_eq!(stage_grid(1, 48_000.0), (1, 2048));
        assert_eq!(stage_grid(0, 48_000.0), (1, 2048));
        // A long song: no more than 1600 columns.
        assert_eq!(stage_grid(10_000_000, 48_000.0), (1600, 6250));
        // At 96 kHz the window is twice as long, in samples.
        assert_eq!(stage_grid(96_000, 96_000.0).1, 4096);
    }

    /// How far the stage's estimate, weighed as the blend weighs the engines, is from the band
    /// powers of what the render makes, in dB over the columns within 50 dB of the loudest: on
    /// average and at worst. The input is `quiet` samples of silence, then a burst of noise.
    fn stage_error(v: &[f64], fs: f64, quiet: usize) -> (f64, f64, usize) {
        let (p, pr) = prepared(v, fs);
        let mut r = Rng32::new(11);
        let burst = 12_000;
        let l: Vec<f32> = (0..quiet + burst).map(|i| if i < quiet { 0.0 } else { (0.25 * randn(&mut r)) as f32 }).collect();
        let n = l.len() + tail(&pr, &p.neg);
        let (wl, wr, _, _) = run(&pr, &p.neg, &l, &l);
        let (cols, step) = stage_grid(n, fs);
        assert_eq!(step, win_len(4096, fs) / 2);
        let mut out = vec![0f32; 5 * cols * STAGE_BANDS];
        assert!(stage(&pr, &l, &l, n, &mut out));
        assert!(!stage(&pr, &l, &l, n, &mut out[1..]));
        let sb = StageBands::new(fs);
        let wide = |x: &[f32]| -> Vec<f64> { x.iter().map(|&v| v as f64).collect() };
        let actual = sb.map(&wide(&wl), &wide(&wr));
        let w = weights(&p);
        let plane = cols * STAGE_BANDS;
        let col = |c: usize| -> (f64, f64) {
            let (mut a, mut e) = (0.0, 0.0);
            for b in 0..STAGE_BANDS {
                a += actual[c * STAGE_BANDS + b];
                for k in 0..4 {
                    e += w[k] * w[k] * out[(1 + k) * plane + c * STAGE_BANDS + b] as f64;
                }
            }
            (a, e)
        };
        // The dry plane is the input's own band powers: silent before it and after it.
        let at = |c: usize| -> f64 { out[c * STAGE_BANDS..(c + 1) * STAGE_BANDS].iter().map(|&x| x as f64).sum() };
        assert!(at(quiet / step + 2) > 0.0 && at(cols - 1) == 0.0);
        if quiet > 2 * step {
            assert_eq!(at(0), 0.0);
        }
        let m = (actual.len() / STAGE_BANDS).min(cols);
        let top = (0..m).map(|c| col(c).0).fold(0.0, f64::max);
        let (mut worst, mut sum, mut k) = (0.0f64, 0.0, 0);
        for c in 0..m {
            let (a, e) = col(c);
            if a < top * 1e-5 {
                continue;
            }
            let d = (10.0 * libm::log10(e / a)).abs();
            worst = worst.max(d);
            sum += d;
            k += 1;
        }
        (sum / k as f64, worst, k)
    }

    #[test]
    fn the_stage_estimates_each_engines_reverb_from_the_input_and_its_response() {
        let mut v = short();
        v[104 + 2] = 0.0; // no Clarity
        v[104 + 8] = 1.0; // all reverb
        let (_, pr) = prepared(&v, 48_000.0);
        // Every heard engine's response is kept as band powers, a whole number of frames.
        for e in 0..4 {
            assert!(!pr.bands[e].is_empty() && pr.bands[e].len() % STAGE_BANDS == 0, "engine {e}");
        }
        // A muted engine is not heard, and has none.
        let mut m = v.clone();
        m[42] = 1.0;
        let (_, pm) = prepared(&m, 48_000.0);
        assert!(pm.bands[0].is_empty() && !pm.bands[1].is_empty());
        // All four engines, at 48 and 44.1 kHz: measured 0.39 and 0.40 dB off on average, 2.85
        // and 3.07 at worst (the onset); the swell 0.34 and 3.30.
        for fs in [48_000.0, 44_100.0] {
            let (mean, worst, k) = stage_error(&v, fs, 0);
            assert!(k > 20 && mean < 1.0 && worst < 4.0, "{fs}: {mean:.2} dB off on average, {worst:.2} at worst, over {k} columns");
        }
        // The Space alone, swelled: its reversed start lands before the note.
        let mut sw = v.clone();
        sw[49] = 1.0; // solo Space
        sw[34] = 0.55; // swell
        let (mean, worst, k) = stage_error(&sw, 48_000.0, 48_000);
        assert!(k > 20 && mean < 1.0 && worst < 4.0, "swell: {mean:.2} dB off on average, {worst:.2} at worst, over {k} columns");
    }

    #[test]
    fn the_space_view_draws_the_captured_responses_peaks() {
        let fs = 48_000.0;
        let mut out = vec![0.0; SPACE_PEAKS];
        // The church: 7 s × 1.15.
        let s = space_peaks(1, fs, None, &mut out).unwrap();
        assert!((s - 8.05).abs() < 1e-9, "{s}");
        assert_eq!(out.iter().cloned().fold(0.0, f64::max), 1.0);
        assert!(out.iter().all(|&v| (0.0..=1.0).contains(&v)));
        // The same twice.
        let mut again = vec![0.0; SPACE_PEAKS];
        space_peaks(1, fs, None, &mut again).unwrap();
        assert_eq!(out, again);
        // A file: its first 12 s, the louder side's peak in each of 300 stretches.
        let n = 15 * 48_000;
        let l: Vec<f32> = (0..n).map(|i| i as f32 / n as f32).collect();
        let r: Vec<f32> = l.iter().map(|v| -2.0 * v).collect();
        let s = space_peaks(FILE, fs, Some((&l, &r)), &mut out).unwrap();
        assert_eq!(s, 12.0);
        assert_eq!(out[299], 1.0);
        assert!(out.windows(2).all(|x| x[1] > x[0]));
        // Missing or empty, or no space at all.
        assert!(space_peaks(FILE, fs, None, &mut out).is_none());
        assert!(space_peaks(FILE, fs, Some((&[], &[])), &mut out).is_none());
        assert!(space_peaks(6, fs, None, &mut out).is_none());
        assert!(space_peaks(1, fs, None, &mut out[..10]).is_none());
    }
}
