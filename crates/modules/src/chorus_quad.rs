//! Chorus after the owner's Quad Chorus artifact (owner's notes, 2026-12-10: "All FX should
//! closely match their corresponding artifacts both in processing and interface"; the artifact is
//! `reference/demos/quad-chorus.html`; docs/spec/modules/chorus.md). Four engines copy the mono
//! sum of the clip and move it, each a pure function of the clip, the seeds and timeline time:
//!
//! - the Doubler: a second machine whose speed wows (Tape), or a second take retimed only in the
//!   gaps between phrases (Natural), with tape age and pan;
//! - the Choir: 2 to 24 singers drifting in pitch and time, each with vibrato, level, place and
//!   one of five formant shifts, plus Air;
//! - the Chorus: 1 to 4 swept delay voices, free in Hz or synced to the tempo map, with colour
//!   and feedback;
//! - the Leslie: a horn and a drum past two movable microphones, whose speed follows a drawn lane
//!   of Stop, Slow and Fast with rotor inertia.
//!
//! Each engine's stem is normalised to its input's level, filtered by its share of the frequency
//! territory, weighed by the Blend puck, trim, mute, solo and its level lane, optionally pulled
//! earlier by its mean delay (Centre), summed, checked and limited for mono, cut, widened and
//! mixed with the dry at equal power. Matching the loudness of the result is the Effects card's
//! auto-gain, outside this module.
//!
//! The artifact renders a loop: its reads wrap, its LFOs and rotors are rounded to whole turns of
//! the loop, and its territory filter pads circularly. Here a clip is not a loop: reads outside it
//! are silent, the wet rings on into a tail, LFOs and rotors run on timeline time (draft p. 63),
//! and the Chorus voices' rates differ by one cycle in the artifact's 19.2 s loop (8 bars at
//! 100 bpm) instead of one cycle in the clip. Signals are kept in 32-bit floats, as the
//! artifact's are; arithmetic is 64-bit.
#![allow(clippy::too_many_arguments, clippy::needless_range_loop, clippy::excessive_precision)]
extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;

use crate::noise::Fft;

const TAU: f64 = 2.0 * core::f64::consts::PI;
const PI: f64 = core::f64::consts::PI;
const C_AIR: f64 = 343.0;
/// Cents per unit of speed deviation, as the artifact writes it (1731 ≈ 1200 / ln 2).
const CENTS: f64 = 1731.0;
/// The artifact's demo loop: 8 bars at 100 bpm. Its Chorus voices differ by one cycle in it.
pub const LOOP_S: f64 = 19.2;
pub const LOOP_BEATS: f64 = 32.0;
/// How far the Doubler's and the Choir's wander may move a delay from its centre (the artifact
/// has no bound; one is needed for a tail of known length, and it is rarely reached).
pub const WANDER_MS: f64 = 100.0;
/// Five minutes at 48 kHz.
pub const MAX_SAMPLES: usize = 14_400_000;
/// Rotor speeds, turns per second (the artifact's `RPS`): horn and drum at Stop, Slow, Fast.
const RPS_H: [f64; 3] = [0.0, 0.8, 6.7];
const RPS_D: [f64; 3] = [0.0, 0.67, 5.7];
/// The frequency territory: six nodes of four shares, 20 Hz to 20 kHz.
pub const NODES: usize = 6;
/// Points of each engine's territory gain, as the artifact's `terrGains`.
pub const TERR: usize = 129;
pub const MAX_SEGS: usize = 64;
pub const MAX_LANE_NODES: usize = 64;
/// Columns of the waveform and stem pictures (the artifact's 1200).
pub const COLS: usize = 1200;
/// Samples between entries of the tempo array handed in for a synced Chorus.
pub const BEAT_HOP: usize = 64;
/// Trace rates of the window's pictures, per second: the Doubler's delay and pitch, the Choir's
/// cents, the Leslie's angles and speeds.
pub const DBL_TRACE_HZ: f64 = 200.0;
pub const CHO_TRACE_HZ: f64 = 50.0;
pub const LES_TRACE_HZ: f64 = 100.0;
/// The artifact's Leslie mean-delay estimate for Separate, in ms.
const LES_EST: f64 = 2.7;
pub const MAX_VOICES: u32 = 24;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Doubler {
    /// Natural (retimed in the gaps between phrases) rather than Tape.
    pub natural: bool,
    /// ms, −40 to 90.
    pub delay: f64,
    /// Tape: cents of wow (0 to 40) at `rate` Hz (0.1 to 2), cents of flutter (0 to 12).
    pub wow: f64,
    pub rate: f64,
    pub flutter: f64,
    /// 0 to 1.
    pub age: f64,
    /// Natural: ±ms each phrase may move (0 to 60), over `slew` ms (50 to 600).
    pub scatter: f64,
    pub slew: f64,
    /// −1 to 1.
    pub pan: f64,
    pub seed: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Choir {
    /// 2 to 24.
    pub voices: u32,
    /// Cents, 0 to 40.
    pub detune: f64,
    /// Timing spread, ms, 0 to 60.
    pub scatter: f64,
    /// Cents, 0 to 40, at about `vib_rate` Hz (3 to 8).
    pub vib: f64,
    pub vib_rate: f64,
    /// ± semitones of formant spread, 0 to 6.
    pub formant: f64,
    /// 0 to 1.
    pub width: f64,
    /// dB of air above 6 kHz, 0 to 6.
    pub air: f64,
    /// The take's seed.
    pub seed: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sweep {
    /// Hz, 0.05 to 8, when free.
    pub rate: f64,
    /// Beats per cycle when synced to the tempo map; 0 runs free.
    pub sync_beats: f64,
    /// ms, 0.2 to 8.
    pub depth: f64,
    /// ms, 3 to 30.
    pub delay: f64,
    /// 1 to 4.
    pub voices: u32,
    /// 0 to 1.
    pub stereo: f64,
    /// Colour, 0 clean to 1 bucket-brigade.
    pub colour: f64,
    /// −0.6 to 0.6.
    pub feedback: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Leslie {
    /// 0.3 to 3.
    pub inertia: f64,
    /// −1 drum to 1 horn, ±6 dB.
    pub balance: f64,
    /// 0 to 1.
    pub drive: f64,
    /// Hz, 400 to 1200.
    pub crossover: f64,
    /// The two microphones (left, right), in cabinet units: x −1.3 to 1.3, y 0.35 to 1.2.
    pub mics: [(f64, f64); 2],
}

/// A change of the Leslie's speed: from `u` (0 to 1 of the host's span) on, Stop, Slow or Fast.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Seg {
    pub u: f64,
    pub v: u32,
}

/// A node of a level lane: `u` 0 to 1 of the host's span, −24 to +6 dB.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Node {
    pub u: f64,
    pub db: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Neg {
    pub centre: bool,
    pub separate: bool,
    /// 0 to 1.
    pub mono_safe: f64,
    /// Low cut Hz (20 to 1000; 22 and below is off), high cut Hz (2000 to 20000; 19500 and above
    /// is off), width 0 to 2, mix 0 to 1.
    pub hp: f64,
    pub lp: f64,
    pub width: f64,
    pub mix: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Params {
    /// Doubler, Choir, Chorus, Leslie.
    pub pow: [bool; 4],
    pub mute: [bool; 4],
    pub solo: [bool; 4],
    /// Feed from the module before (the Doubler has none).
    pub feed: [bool; 4],
    /// dB, −24 to 6.
    pub trim: [f64; 4],
    /// The Blend puck, 0 to 1 across and down.
    pub bal: (f64, f64),
    /// Each territory node's four shares (they sum to 1).
    pub freq: [[f64; 4]; NODES],
    pub neg: Neg,
    pub dbl: Doubler,
    pub cho: Choir,
    pub chr: Sweep,
    pub les: Leslie,
    /// The Leslie's speed lane: the first change at 0, ascending.
    pub segs: Vec<Seg>,
    /// Each engine's level lane: from 0 to 1, ascending.
    pub lanes: [Vec<Node>; 4],
    /// Where the rendered buffer's first sample sits in the host's span, and the span's length,
    /// in samples: lanes and speed changes are placed along the span (a clip: itself; a set: its
    /// clips from the first start to the last end).
    pub span_from: u64,
    pub span_len: u64,
}

/// The artifact's "Everything": all four modules, gently.
pub fn defaults() -> Params {
    Params {
        pow: [true; 4],
        mute: [false; 4],
        solo: [false; 4],
        feed: [false; 4],
        trim: [0.0; 4],
        bal: (0.5, 0.5),
        freq: [[0.25; 4]; NODES],
        neg: Neg { centre: false, separate: false, mono_safe: 0.0, hp: 100.0, lp: 20_000.0, width: 1.0, mix: 0.45 },
        dbl: Doubler { natural: false, delay: 28.0, wow: 10.0, rate: 0.6, flutter: 2.0, age: 0.25, scatter: 25.0, slew: 200.0, pan: 0.6, seed: 1 },
        cho: Choir { voices: 8, detune: 12.0, scatter: 22.0, vib: 10.0, vib_rate: 5.6, formant: 1.5, width: 0.8, air: 1.0, seed: 1 },
        chr: Sweep { rate: 0.7, sync_beats: 0.0, depth: 2.5, delay: 13.0, voices: 2, stereo: 1.0, colour: 0.25, feedback: 0.0 },
        les: Leslie { inertia: 1.0, balance: 0.0, drive: 0.2, crossover: 800.0, mics: [(-0.6, 0.7), (0.6, 0.7)] },
        segs: vec![Seg { u: 0.0, v: 1 }, Seg { u: 0.375, v: 2 }, Seg { u: 0.75, v: 1 }],
        lanes: [vec![Node { u: 0.0, db: 0.0 }, Node { u: 1.0, db: 0.0 }], vec![Node { u: 0.0, db: 0.0 }, Node { u: 1.0, db: 0.0 }], vec![Node { u: 0.0, db: 0.0 }, Node { u: 1.0, db: 0.0 }], vec![Node { u: 0.0, db: 0.0 }, Node { u: 1.0, db: 0.0 }]],
        span_from: 0,
        span_len: 1,
    }
}

fn clamp(v: f64, a: f64, b: f64) -> f64 {
    if v < a { a } else if v > b { b } else { v }
}

/// The artifact's generator (mulberry32): a seed casts the same wobble, singers and hiss.
pub struct Rng32(u32);

impl Rng32 {
    /// As the artifact's `seed >>> 0`: the seed modulo 2³².
    pub fn new(seed: u64) -> Rng32 {
        Rng32((seed % 4_294_967_296) as u32)
    }

    pub fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6D2B_79F5);
        let a = self.0;
        let mut t = (a ^ (a >> 15)).wrapping_mul(1 | a);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        (t ^ (t >> 14)) as f64 / 4_294_967_296.0
    }
}

/// Gaussian noise, Box–Muller, as the artifact's `randn`.
pub(crate) fn randn(r: &mut Rng32) -> f64 {
    let mut u = 0.0;
    while u == 0.0 {
        u = r.next();
    }
    let v = r.next();
    libm::sqrt(-2.0 * libm::log(u)) * libm::cos(TAU * v)
}

/// The fractional read: an 8-point windowed sinc at 512 phases, its table held in 32 bits as the
/// artifact's is. Silent outside the buffer.
struct Sinc(Vec<f64>);
const TAPS: usize = 8;
const PH: usize = 512;

impl Sinc {
    fn new() -> Sinc {
        let mut t = vec![0.0; (PH + 1) * TAPS];
        for p in 0..=PH {
            let fr = p as f64 / PH as f64;
            let mut s = 0.0;
            for k in 0..TAPS {
                let x = (k as f64 - 3.0) - fr;
                let sc = if libm::fabs(x) < 1e-9 { 1.0 } else { libm::sin(PI * x) / (PI * x) };
                let v = sc * (0.5 + 0.5 * libm::cos(PI * x / 4.0));
                t[p * TAPS + k] = v as f32 as f64;
                s += v;
            }
            for k in 0..TAPS {
                t[p * TAPS + k] = (t[p * TAPS + k] / s) as f32 as f64;
            }
        }
        Sinc(t)
    }

    fn read(&self, x: &[f32], p: f64) -> f64 {
        let fl = libm::floor(p);
        let ph = (p - fl) * PH as f64;
        let ip = (ph as usize).min(PH - 1);
        let w = ph - ip as f64;
        let o = ip * TAPS;
        let n = x.len() as i64;
        let b = fl as i64 - 3;
        if b + 7 < 0 || b >= n {
            return 0.0;
        }
        let mut s = 0.0;
        if b >= 0 && b + 7 < n {
            for k in 0..TAPS {
                s += (self.0[o + k] * (1.0 - w) + self.0[o + TAPS + k] * w) * x[b as usize + k] as f64;
            }
        } else {
            for k in 0..TAPS {
                let j = b + k as i64;
                if j >= 0 && j < n {
                    s += (self.0[o + k] * (1.0 - w) + self.0[o + TAPS + k] * w) * x[j as usize] as f64;
                }
            }
        }
        s
    }
}

/// Linear read of a control-rate array, held at its ends (the artifact's wraps).
fn cr(a: &[f64], pos: f64) -> f64 {
    let last = a.len() - 1;
    if pos <= 0.0 {
        return a[0];
    }
    let i = libm::floor(pos) as usize;
    if i >= last {
        return a[last];
    }
    let f = pos - i as f64;
    a[i] * (1.0 - f) + a[i + 1] * f
}

/// Band-limited noise at a control rate, zero mean and unit RMS (the artifact's `bpNoise`).
fn bp_noise(len: usize, rate: f64, fc: f64, q: f64, seed: u64) -> Vec<f32> {
    let mut r = Rng32::new(seed);
    let x: Vec<f32> = (0..len).map(|_| randn(&mut r) as f32).collect();
    let w = TAU * clamp(fc, 0.02, rate * 0.4) / rate;
    let (sw, cw) = (libm::sin(w), libm::cos(w));
    let al = sw / (2.0 * q);
    let a0 = 1.0 + al;
    let (b0, b2, a1, a2) = (al / a0, -al / a0, -2.0 * cw / a0, (1.0 - al) / a0);
    let mut y = vec![0f32; len];
    let (mut x1, mut x2, mut y1, mut y2) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for pass in 0..3 {
        for i in 0..len {
            let xi = x[i] as f64;
            let yo = b0 * xi + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1;
            x1 = xi;
            y2 = y1;
            y1 = yo;
            if pass == 2 {
                y[i] = yo as f32;
            }
        }
    }
    let mut m = 0.0;
    for v in y.iter() {
        m += *v as f64;
    }
    m /= len.max(1) as f64;
    let mut e = 0.0;
    for v in y.iter_mut() {
        *v = (*v as f64 - m) as f32;
        e += *v as f64 * *v as f64;
    }
    let g = if e > 0.0 { 1.0 / libm::sqrt(e / len as f64) } else { 0.0 };
    for v in y.iter_mut() {
        *v = (*v as f64 * g) as f32;
    }
    y
}

/// A biquad as the artifact designs it (low or high pass) and runs it (direct form I, 64-bit
/// state, 32-bit samples).
#[derive(Clone, Copy)]
pub(crate) struct Bq(pub(crate) [f64; 5]);

pub(crate) fn biquad(lp: bool, fc: f64, fs: f64, q: f64) -> Bq {
    // A corner the rate cannot hold (the Leslie's 9.5 kHz at 16 kHz, say) sits at 0.45 of it:
    // past Nyquist the filter would not be stable. At 44.1 kHz and above nothing moves.
    let w = TAU * fc.min(0.45 * fs) / fs;
    let (cw, sw) = (libm::cos(w), libm::sin(w));
    let al = sw / (2.0 * q);
    let (b0, b1, b2) = if lp { ((1.0 - cw) / 2.0, 1.0 - cw, (1.0 - cw) / 2.0) } else { ((1.0 + cw) / 2.0, -(1.0 + cw), (1.0 + cw) / 2.0) };
    let a0 = 1.0 + al;
    Bq([b0 / a0, b1 / a0, b2 / a0, -2.0 * cw / a0, (1.0 - al) / a0])
}

fn bq_run(x: &mut [f32], c: &Bq) {
    let c = c.0;
    let (mut x1, mut x2, mut y1, mut y2) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for v in x.iter_mut() {
        let xi = *v as f64;
        let y = c[0] * xi + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
        x2 = x1;
        x1 = xi;
        y2 = y1;
        y1 = y;
        *v = y as f32;
    }
}

/// Forward, then backward: no phase shift (the artifact's `zeroPhase`).
fn zero_phase(x: &mut [f32], c: &Bq) {
    bq_run(x, c);
    x.reverse();
    bq_run(x, c);
    x.reverse();
}

fn rms2(l: &[f32], r: Option<&[f32]>) -> f64 {
    let n = l.len();
    if n == 0 {
        return 0.0;
    }
    let mut e = 0.0;
    for i in 0..n {
        e += l[i] as f64 * l[i] as f64;
        if let Some(r) = r {
            e += r[i] as f64 * r[i] as f64;
        }
    }
    libm::sqrt(e / (n * if r.is_some() { 2 } else { 1 }) as f64)
}

fn energy(x: &[f32]) -> f64 {
    x.iter().map(|v| *v as f64 * *v as f64).sum()
}

/// Scale a stem so it carries its input's energy (the artifact's `normTo(L, R, rmsOf(x))`, where
/// stem and input are the same loop; here the stem runs on into its tail, so energies are
/// matched rather than levels over different lengths).
fn norm_to(l: &mut [f32], r: &mut [f32], input: &[f32]) {
    let e = (energy(l) + energy(r)) / 2.0;
    let g = if e > 0.0 { libm::sqrt(energy(input) / e) } else { 1.0 };
    for x in l.iter_mut().chain(r.iter_mut()) {
        *x = (*x as f64 * g) as f32;
    }
}

fn sat(x: &mut [f32], drive: f64) {
    let g = 1.0 + drive;
    let n = 1.0 / libm::tanh(g);
    for v in x.iter_mut() {
        *v = (libm::tanh(g * *v as f64) * n) as f32;
    }
}

fn lfo(th: f64, shape: f64) -> f64 {
    let s = libm::sin(th);
    let u = th / TAU;
    let u = u - libm::floor(u);
    let t = if u < 0.25 { 4.0 * u } else if u < 0.75 { 2.0 - 4.0 * u } else { 4.0 * u - 4.0 };
    (1.0 - shape) * s + shape * t
}

/// The quiet stretches between phrases, in seconds: 10 ms blocks at least 38 dB under the loud
/// end (the 95th percentile), six or more in a row (the artifact's `phraseGaps`).
pub fn phrase_gaps(x: &[f32], rate: f64) -> Vec<(f64, f64)> {
    let blk = libm::round(0.01 * rate) as usize;
    let mut gaps = Vec::new();
    if blk == 0 {
        return gaps;
    }
    let nb = x.len() / blk;
    if nb == 0 {
        return gaps;
    }
    let lv: Vec<f32> = (0..nb)
        .map(|b| {
            let mut s = 0.0;
            for v in &x[b * blk..(b + 1) * blk] {
                s += *v as f64 * *v as f64;
            }
            // A block that does not read (NaN) counts as loud, as the artifact's sort and `<` take it.
            let db = (10.0 * libm::log10(s / blk as f64 + 1e-12)) as f32;
            if db.is_nan() { f32::INFINITY } else { db }
        })
        .collect();
    let mut srt = lv.clone();
    srt.sort_by(f32::total_cmp);
    let thr = srt[(srt.len() as f64 * 0.95) as usize] as f64 - 38.0;
    let mut a: Option<usize> = None;
    for b in 0..=nb {
        let q = b < nb && (lv[b] as f64) < thr;
        match (q, a) {
            (true, None) => a = Some(b),
            (false, Some(s)) => {
                if b - s >= 6 {
                    // Each block lasts its whole samples: 10 ms at 44.1 and 48 kHz, and within
                    // half a sample of it at any rate.
                    let bs = blk as f64 / rate;
                    gaps.push((s as f64 * bs, b as f64 * bs));
                }
                a = None;
            }
            _ => {}
        }
    }
    gaps
}

/// What one engine made: its stem, its mean delay (ms) and what the window draws of it.
struct Stem {
    l: Vec<f32>,
    r: Vec<f32>,
    mean: f64,
}

/// The window's pictures of the render: the Doubler's delay (ms) and pitch (cents) at 200 per
/// second, each Choir voice's cents at 50 per second with its place, and the Leslie's rotor
/// angles and speeds at 100 per second, all over the clip.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Traces {
    pub dly: Vec<f32>,
    pub pit: Vec<f32>,
    pub cents: Vec<Vec<f32>>,
    /// Per voice: pan, level, formant bin (−2 to 2), rank, base delay ms.
    pub voices: Vec<[f64; 5]>,
    pub ang_h: Vec<f32>,
    pub ang_d: Vec<f32>,
    pub rps_h: Vec<f32>,
    pub rps_d: Vec<f32>,
}

/// Entries of a trace over `n` samples at `per_second` (the artifact's `Math.ceil(dur * rate)`).
pub fn trace_len(n: usize, rate: f64, per_second: f64) -> usize {
    libm::ceil(n as f64 / rate * per_second) as usize
}

/// The Doubler (the artifact's `genDoubler`): a copy read along a delay curve, either a second
/// tape machine's wow and flutter or a second take retimed in the gaps between phrases.
fn doubler(sinc: &Sinc, x: &[f32], n: usize, m: usize, rate: f64, p: &Doubler, tr: &mut Traces) -> Stem {
    let dur = n as f64 / rate;
    let crate_ = 1000.0;
    let lc = (libm::ceil(dur * crate_) as usize).max(2);
    let base = p.delay * rate / 1000.0;
    let wander = WANDER_MS * rate / 1000.0;
    let k = rate / crate_;
    // The delay curve is held in single precision, as the artifact's is.
    let f32_ = |v: f64| v as f32 as f64;
    let mut d = vec![f32_(base); lc];
    let mut pitch_tape: Option<(Vec<f32>, Vec<f32>)> = None;
    if !p.natural {
        let w = bp_noise(lc, crate_, p.rate, 1.2, p.seed * 7 + 1);
        let f = bp_noise(lc, crate_, 7.5, 1.5, p.seed * 7 + 2);
        let mut integ = vec![0.0f64; lc];
        let (mut acc, mut mean) = (0.0, 0.0);
        for i in 0..lc {
            let s = (p.wow * w[i] as f64 + p.flutter * f[i] as f64) / CENTS;
            acc += s / crate_;
            integ[i] = acc;
            mean += acc;
        }
        mean /= lc as f64;
        for i in 0..lc {
            d[i] = f32_(clamp(base - (integ[i] - mean) * rate, base - wander, base + wander));
        }
        pitch_tape = Some((w, f));
    } else {
        // Each gap moves the take to its own offset, over the slew, starting 5 ms into the gap.
        // The artifact's loop starts with the last gap's offset; a clip is no loop, so its
        // opening phrase draws one of its own, after the gaps' draws.
        let gaps = phrase_gaps(&x[..n.min(x.len())], rate);
        let kk = gaps.len();
        if kk > 0 {
            let mut r = Rng32::new(p.seed * 13 + 5);
            let off: Vec<f64> = (0..=kk).map(|_| p.scatter * (2.0 * r.next() - 1.0) * rate / 1000.0).collect();
            let open = off[kk];
            for i in 0..lc {
                let t = i as f64 / crate_;
                let Some(ks) = gaps.iter().rposition(|g| g.0 <= t) else {
                    d[i] = f32_(base + open);
                    continue;
                };
                let g = gaps[ks];
                let prev = if ks == 0 { open } else { off[ks - 1] };
                let len = (p.slew / 1000.0).min(g.1 - g.0 - 0.01).max(0.02);
                let u = clamp((t - (g.0 + 0.005)) / len, 0.0, 1.0);
                let s = u * u * (3.0 - 2.0 * u);
                d[i] = f32_(base + prev * (1.0 - s) + off[ks] * s);
            }
        }
    }
    let mut y: Vec<f32> = (0..m).map(|i| sinc.read(x, i as f64 - cr(&d, i as f64 / k)) as f32).collect();
    if p.age > 0.01 {
        bq_run(&mut y, &biquad(true, 16_000.0 * libm::pow(0.3, p.age), rate, 0.707));
        sat(&mut y, p.age * 2.2);
        let mut r2 = Rng32::new(p.seed * 3 + 9);
        let amp = rms2(&x[..n.min(x.len())], None) * libm::pow(10.0, (-80.0 + 30.0 * p.age) / 20.0);
        let mut lp = 0.0;
        for v in y.iter_mut() {
            lp += 0.5 * (randn(&mut r2) - lp);
            *v = (*v as f64 + amp * lp) as f32;
        }
    }
    let a = (p.pan + 1.0) * PI / 4.0;
    let (gl, gr) = (libm::cos(a), libm::sin(a));
    let mut l: Vec<f32> = y.iter().map(|v| (*v as f64 * gl) as f32).collect();
    let mut r: Vec<f32> = y.iter().map(|v| (*v as f64 * gr) as f32).collect();
    drop(y);
    norm_to(&mut l, &mut r, &x[..n.min(x.len())]);
    // The traces (the artifact's `tr200`): delay in ms and pitch in cents, 200 per second.
    let nt = trace_len(n, rate, DBL_TRACE_HZ);
    let cs = lc as f64 / (dur * DBL_TRACE_HZ);
    tr.dly = vec![0.0; nt];
    tr.pit = vec![0.0; nt];
    for i in 0..nt {
        let q = i as f64 * cs;
        tr.dly[i] = (cr(&d, q) / rate * 1000.0) as f32;
        let j = libm::floor(q) as usize;
        tr.pit[i] = match &pitch_tape {
            Some((w, f)) => (p.wow * w[j % lc] as f64 + p.flutter * f[j % lc] as f64) as f32,
            None => {
                let j = j.min(lc - 1);
                let j2 = (j + 1).min(lc - 1);
                (-CENTS * (d[j2] - d[j]) / k) as f32
            }
        };
    }
    Stem { l, r, mean: p.delay }
}

/// The Chorus voices' LFOs: (cycles per second, or per beat when synced; start phase; centre ms).
/// The artifact gives voices one cycle more or fewer in its loop; here, in its 19.2 s (32 beats).
pub fn chorus_voices(p: &Sweep) -> Vec<(f64, f64, f64)> {
    let v = p.voices.clamp(1, 4) as usize;
    let mut r = Rng32::new(3 * 11 + 3);
    let ph0 = TAU * r.next();
    (0..v)
        .map(|i| {
            let off = if v > 1 { (i % 3) as f64 - 1.0 } else { 0.0 };
            let f = if p.sync_beats > 0.0 {
                (LOOP_BEATS / p.sync_beats + off).max(1.0) / LOOP_BEATS
            } else {
                let cyc = p.rate * LOOP_S;
                if cyc < 1.0 { p.rate } else { (cyc + off).max(1.0) / LOOP_S }
            };
            let centre = p.delay * if v > 1 { 1.0 + 0.18 * (i as f64 / (v - 1) as f64 - 0.5) } else { 1.0 };
            (f, ph0 + TAU * i as f64 / v as f64, centre)
        })
        .collect()
}

/// The Chorus (the artifact's `genChorus`): delay voices swept on timeline time, or on the tempo
/// map's beats (`beats`: the beat at every `BEAT_HOP` samples of the buffer) when synced.
fn sweep(sinc: &Sinc, x: &[f32], m: usize, rate: f64, t0: u64, p: &Sweep, beats: &[f64]) -> Stem {
    let vs = chorus_voices(p);
    let g = 1.0 / libm::sqrt(vs.len() as f64);
    let mn = 1.2 * rate / 1000.0;
    let synced = p.sync_beats > 0.0 && beats.len() >= 2;
    let (mut l, mut r) = (vec![0f32; m], vec![0f32; m]);
    let mut buf = if libm::fabs(p.feedback) < 0.01 { Vec::new() } else { vec![0f32; m] };
    for &(f, ph, centre) in vs.iter() {
        for ch in 0..2 {
            let ph = ph + ch as f64 * PI * p.stereo;
            let c = centre * rate / 1000.0;
            let dp = p.depth * rate / 1000.0;
            for b in buf.iter_mut() {
                *b = 0.0;
            }
            // Each voice adds into its side as the artifact's does, rounding to 32 bits each time.
            let out = if ch == 0 { &mut l } else { &mut r };
            for i in 0..m {
                let th = if synced { TAU * f * cr(beats, i as f64 / BEAT_HOP as f64) + ph } else { TAU * f * (t0 + i as u64) as f64 / rate + ph };
                let d = (c + dp * lfo(th, 0.25)).max(mn);
                let y = if buf.is_empty() {
                    sinc.read(x, i as f64 - d)
                } else {
                    // Causal: the read reaches 4 samples past i − d, and d is at least 1.2 ms.
                    let y = sinc.read(&buf[..i], i as f64 - d);
                    buf[i] = (x.get(i).copied().unwrap_or(0.0) as f64 + p.feedback * y) as f32;
                    y
                };
                out[i] = (out[i] as f64 + g * y) as f32;
            }
        }
    }
    drop(buf);
    let xr = rms2(x, None);
    if p.colour > 0.01 {
        let c = biquad(true, 19_000.0 * libm::pow(0.27, p.colour), rate, 0.707);
        bq_run(&mut l, &c);
        bq_run(&mut r, &c);
        sat(&mut l, p.colour * 1.6);
        sat(&mut r, p.colour * 1.6);
        let mut q = Rng32::new(3 + 77);
        let amp = xr * libm::pow(10.0, (-78.0 + 28.0 * p.colour) / 20.0);
        for i in 0..m {
            l[i] = (l[i] as f64 + amp * randn(&mut q)) as f32;
            r[i] = (r[i] as f64 + amp * randn(&mut q)) as f32;
        }
    }
    norm_to(&mut l, &mut r, x);
    Stem { l, r, mean: p.delay }
}

/// The analysis window of the formant bank: 2048 samples at 48 kHz, the nearest power of two to
/// the same 42.7 ms at other rates (engine rule 1).
pub fn formant_window(rate: f64) -> usize {
    let want = 2048.0 * rate / 48_000.0;
    let mut n = 256usize;
    while (n * 2) as f64 <= want * core::f64::consts::SQRT_2 {
        n *= 2;
    }
    n
}

/// Each formant shift of the Choir's input (the artifact's `formantBank`): the spectrum's smooth
/// envelope (a cepstral lifter) is read `semi` semitones away, so the singers' vowels differ
/// while their pitch stays. Frames overlap 4 times; a shift under 0.05 semitones is the input.
/// The outputs run one window past the input.
fn formant_bank(x: &[f32], rate: f64, semis: &[f64; 5], used: &[bool; 5]) -> [Vec<f32>; 5] {
    let nw = formant_window(rate);
    let hop = nw / 4;
    let half = nw / 2;
    let q = (48 * nw) / 2048;
    let len = x.len();
    let out_len = len + nw;
    let win: Vec<f64> = (0..nw).map(|i| libm::sqrt(0.5 - 0.5 * libm::cos(TAU * i as f64 / nw as f64))).collect();
    let shift = |s: f64, u: bool| u && libm::fabs(s) >= 0.05;
    let mut outs: [Vec<f32>; 5] = Default::default();
    for b in 0..5 {
        outs[b] = if shift(semis[b], used[b]) { vec![0f32; out_len] } else { Vec::new() };
    }
    if (0..5).all(|b| outs[b].is_empty()) {
        return outs;
    }
    let fft = Fft::new(nw);
    let (mut re, mut im) = (vec![0.0f64; nw], vec![0.0f64; nw]);
    let (mut r2, mut i2) = (vec![0.0f64; nw], vec![0.0f64; nw]);
    let (mut sr, mut si, mut le) = (vec![0.0f64; half + 1], vec![0.0f64; half + 1], vec![0.0f64; half + 1]);
    // Frames from one hop before the input to where none reaches it any more.
    let first: i64 = -1;
    let last: i64 = ((len + half) / hop) as i64 + 1;
    for fm in first..=last {
        let base = fm * hop as i64 - half as i64;
        if base + nw as i64 <= 0 || base >= len as i64 {
            continue;
        }
        for i in 0..nw {
            let j = base + i as i64;
            re[i] = if j >= 0 && (j as usize) < len { x[j as usize] as f64 * win[i] } else { 0.0 };
            re[i] = re[i] as f32 as f64;
            im[i] = 0.0;
        }
        fft.run(&mut re, &mut im, false);
        for k in 0..=half {
            sr[k] = re[k] as f32 as f64;
            si[k] = im[k] as f32 as f64;
            let lm = libm::log(libm::hypot(re[k], im[k]) + 1e-5);
            r2[k] = lm;
            if k > 0 && k < half {
                r2[nw - k] = lm;
            }
            i2[k] = 0.0;
            if k > 0 && k < half {
                i2[nw - k] = 0.0;
            }
        }
        fft.run(&mut r2, &mut i2, true);
        for v in r2[q + 1..nw - q].iter_mut() {
            *v = 0.0;
        }
        for v in i2.iter_mut() {
            *v = 0.0;
        }
        fft.run(&mut r2, &mut i2, false);
        for k in 0..=half {
            le[k] = r2[k] as f32 as f64;
        }
        for b in 0..5 {
            if outs[b].is_empty() {
                continue;
            }
            let ratio = libm::pow(2.0, semis[b] / 12.0);
            for k in 0..=half {
                let qk = k as f64 / ratio;
                let i0 = (libm::floor(qk) as usize).min(half - 1);
                let fr = (qk - i0 as f64).min(1.0);
                let w = le[i0] * (1.0 - fr) + le[i0 + 1] * fr;
                let gn = libm::exp(clamp(w - le[k], -2.3, 2.3));
                re[k] = sr[k] * gn;
                im[k] = si[k] * gn;
                if k > 0 && k < half {
                    re[nw - k] = re[k];
                    im[nw - k] = -im[k];
                }
            }
            im[0] = 0.0;
            im[half] = 0.0;
            fft.run(&mut re, &mut im, true);
            let o = &mut outs[b];
            for i in 0..nw {
                let j = base + i as i64;
                if j >= 0 && (j as usize) < out_len {
                    o[j as usize] = (o[j as usize] as f64 + re[i] * win[i] * 0.5) as f32;
                }
            }
        }
    }
    outs
}

/// The Choir's singers (the artifact's `choirVoices`), in voice order: (pan, level, bin, rank,
/// base delay ms, drift rate Hz, vibrato rate Hz, vibrato phase, the voice's seed).
pub fn choir_voices(p: &Choir, shift: f64) -> Vec<(f64, f64, i32, usize, f64, f64, f64, f64, u64)> {
    let v = p.voices.clamp(2, MAX_VOICES) as usize;
    let mut r = Rng32::new(p.seed * 101 + 7);
    let mut order: Vec<(usize, f64)> = Vec::with_capacity(v);
    let mut o2: Vec<(usize, f64)> = Vec::with_capacity(v);
    for i in 0..v {
        order.push((i, r.next()));
        o2.push((i, r.next()));
    }
    order.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(core::cmp::Ordering::Equal));
    o2.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(core::cmp::Ordering::Equal));
    let mut bin_of = vec![0i32; v];
    for (i, e) in o2.iter().enumerate() {
        // As the artifact's Math.round: halves go up (−1.5 to −1), not away from zero.
        bin_of[e.0] = libm::floor(((i as f64 / (v - 1).max(1) as f64) * 2.0 - 1.0) * 2.0 + 0.5) as i32;
    }
    let mut out = vec![(0.0, 0.0, 0, 0, 0.0, 0.0, 0.0, 0.0, 0u64); v];
    for (rank, e) in order.iter().enumerate() {
        let vi = e.0;
        let mut rr = Rng32::new(p.seed * 1000 + vi as u64 * 17 + 1);
        let pan = p.width * ((rank as f64 / (v - 1).max(1) as f64) * 2.0 - 1.0) * (0.85 + 0.15 * rr.next());
        let lvl = libm::pow(10.0, (rr.next() - 0.5) * 3.0 / 20.0);
        let base = 12.0 + shift + p.scatter * rr.next();
        let wf = 0.25 + 0.7 * rr.next();
        let vr = p.vib_rate * (0.9 + 0.2 * rr.next());
        let ph = TAU * rr.next();
        out[vi] = (pan, lvl, bin_of[vi], rank, base, wf, vr, ph, p.seed * 1000 + vi as u64);
    }
    out
}

/// The Choir (the artifact's `genChoir`): each singer reads its formant shift of the input along
/// its own delay curve (drift, timing, vibrato), placed and levelled; then Air.
fn choir(sinc: &Sinc, x: &[f32], n: usize, m: usize, rate: f64, t0: u64, p: &Choir, shift: f64, tr: &mut Traces) -> Stem {
    let dur = n as f64 / rate;
    let vs = choir_voices(p, shift);
    let v = vs.len();
    let crate_ = 500.0;
    let lc = (libm::ceil(dur * crate_) as usize).max(2);
    let k = rate / crate_;
    let g = 1.0 / libm::sqrt(v as f64);
    let step = p.formant / 2.0;
    let semis = [-2.0 * step, -step, 0.0, step, 2.0 * step];
    let mut used = [false; 5];
    for s in vs.iter() {
        used[(s.2 + 2) as usize] = true;
    }
    let warped = formant_bank(x, rate, &semis, &used);
    // Single-precision sums and delay curves, as the artifact's Float32Arrays.
    let (mut lf, mut rf) = (vec![0f32; m], vec![0f32; m]);
    let wander = WANDER_MS * rate / 1000.0;
    let nt = trace_len(n, rate, CHO_TRACE_HZ);
    tr.cents = Vec::with_capacity(v);
    tr.voices = Vec::with_capacity(v);
    let t0c = t0 as f64 / k;
    for o in vs.iter() {
        let (pan, lvl, bin, rank, base_ms, wf, vr, ph, seed) = *o;
        let bi = (bin + 2) as usize;
        let src: &[f32] = if warped[bi].is_empty() { x } else { &warped[bi] };
        let wn = bp_noise(lc, crate_, wf, 1.0, seed + 3);
        let en = bp_noise(lc, crate_, 0.4, 1.0, seed + 5);
        let mut integ = vec![0.0f64; lc];
        let (mut acc, mut mi) = (0.0, 0.0);
        for i in 0..lc {
            acc += p.detune * wn[i] as f64 / CENTS / crate_;
            integ[i] = acc;
            mi += acc;
        }
        mi /= lc as f64;
        let amp = p.vib / CENTS / (TAU * vr) * rate;
        let w = TAU * vr / crate_;
        let base = base_ms * rate / 1000.0;
        let d: Vec<f64> = (0..lc).map(|i| (clamp(base - (integ[i] - mi) * rate, base - wander, base + wander) + amp * (0.9 + 0.3 * en[i] as f64) * libm::sin(w * (t0c + i as f64) + ph)) as f32 as f64).collect();
        let a = (pan + 1.0) * PI / 4.0;
        let (gl, gr) = (libm::cos(a) * lvl * g, libm::sin(a) * lvl * g);
        for i in 0..m {
            let y = sinc.read(src, i as f64 - cr(&d, i as f64 / k));
            lf[i] = (lf[i] as f64 + y * gl) as f32;
            rf[i] = (rf[i] as f64 + y * gr) as f32;
        }
        let cs = lc as f64 / nt.max(1) as f64;
        tr.cents.push(
            (0..nt)
                .map(|i| {
                    let q = (libm::floor(i as f64 * cs) as usize).min(lc - 1);
                    let j = (q + 1).min(lc - 1);
                    (-CENTS * (d[j] - d[q]) / k) as f32
                })
                .collect(),
        );
        tr.voices.push([pan, lvl, bin as f64, rank as f64, base_ms]);
    }
    drop(warped);
    if p.air > 0.1 {
        let c = biquad(false, 6000.0, rate, 0.707);
        let gn = libm::pow(10.0, p.air / 20.0) - 1.0;
        for side in [&mut lf, &mut rf] {
            let mut h = side.clone();
            bq_run(&mut h, &c);
            for i in 0..m {
                side[i] = (side[i] as f64 + h[i] as f64 * gn) as f32;
            }
        }
    }
    norm_to(&mut lf, &mut rf, x);
    Stem { l: lf, r: rf, mean: 12.0 + shift + p.scatter / 2.0 }
}

/// Drive before the cabinet: tanh at twice the rate, then a half-band filter back down (the
/// artifact's `overdrive2`).
fn overdrive2(sinc: &Sinc, x: &[f32], amount: f64) -> Vec<f32> {
    let n = x.len();
    let g = 1.0 + 7.0 * amount;
    let nrm = 1.0 / libm::tanh(g);
    let mut z = vec![0f32; 2 * n];
    for i in 0..n {
        z[2 * i] = (libm::tanh(g * x[i] as f64) * nrm) as f32;
        z[2 * i + 1] = (libm::tanh(g * sinc.read(x, i as f64 + 0.5)) * nrm) as f32;
    }
    const K: i64 = 15;
    let mut h = [0.0f64; (2 * K + 1) as usize];
    let mut s = 0.0;
    for k in -K..=K {
        let v = (if k == 0 { 0.5 } else { libm::sin(PI * k as f64 / 2.0) / (PI * k as f64) }) * (0.5 + 0.5 * libm::cos(PI * k as f64 / (K + 1) as f64));
        h[(k + K) as usize] = v as f32 as f64;
        s += v;
    }
    for v in h.iter_mut() {
        *v = (*v / s) as f32 as f64;
    }
    (0..n)
        .map(|i| {
            let mut a = 0.0;
            for k in -K..=K {
                let j = 2 * i as i64 - k;
                if j >= 0 && (j as usize) < 2 * n {
                    a += h[(k + K) as usize] * z[j as usize] as f64;
                }
            }
            a as f32
        })
        .collect()
}

/// The Leslie (the artifact's `genLeslie`): drive, a crossover, the horn and the drum turning at
/// the speed lane's pace with inertia, heard by two microphones with Doppler and beaming.
fn leslie(sinc: &Sinc, x: &[f32], n: usize, m: usize, rate: f64, t0: u64, p: &Leslie, segs: &[Seg], span_from: u64, span_len: u64, tr: &mut Traces) -> Stem {
    let src: Vec<f32> = if p.drive > 0.01 { overdrive2(sinc, x, p.drive) } else { x.to_vec() };
    let mut lo = src.clone();
    let c1 = biquad(true, p.crossover, rate, 0.707);
    bq_run(&mut lo, &c1);
    bq_run(&mut lo, &c1);
    let hi: Vec<f32> = src.iter().zip(lo.iter()).map(|(a, b)| (*a as f64 - *b as f64) as f32).collect();
    drop(src);
    // Each speed change at its whole sample of the span, counted from the buffer's start, so a
    // set's clips all change at the same sample of the timeline.
    let ts: Vec<i64> = segs.iter().map(|s| libm::round(s.u * span_len as f64) as i64 - span_from as i64).collect();
    let tgt = |v: u32, t: &[f64; 3]| t[v.min(2) as usize];
    let mut si = 0;
    while si + 1 < segs.len() && ts[si + 1] <= 0 {
        si += 1;
    }
    let (th_t, td_t) = (0.35 * p.inertia, 1.6 * p.inertia);
    let (ah, ad) = (1.0 - libm::exp(-1.0 / (rate * th_t)), 1.0 - libm::exp(-1.0 / (rate * td_t)));
    let mut h = tgt(segs[si].v, &RPS_H);
    let mut dd = tgt(segs[si].v, &RPS_D);
    let mut q = Rng32::new(5 * 31 + 2);
    let (th0, td0) = (TAU * q.next(), TAU * q.next());
    // Timeline time: the rotors have turned since the song began at the speed they start at.
    let turned = |rps: f64| {
        let a = rps * t0 as f64 / rate;
        a - libm::floor(a)
    };
    let mut th = th0 + TAU * turned(h);
    let mut td = td0 + TAU * turned(dd);
    let (rh, rd) = (0.2, 0.18);
    let hg = libm::pow(10.0, p.balance * 6.0 / 20.0);
    let dg = libm::pow(10.0, -p.balance * 6.0 / 20.0);
    let kfs = rate / C_AIR;
    let sm = TAU / rate;
    let (mut l, mut r) = (vec![0f32; m], vec![0f32; m]);
    let mut lps = [0.0f64; 2];
    let mut dsum = 0.0;
    let nt = trace_len(n, rate, LES_TRACE_HZ);
    // Trace entry j sits at sample round(j × rate / 100): 100 a second at any rate.
    let mut next = 0usize;
    tr.ang_h = vec![0.0; nt];
    tr.ang_d = vec![0.0; nt];
    tr.rps_h = vec![0.0; nt];
    tr.rps_d = vec![0.0; nt];
    for i in 0..m {
        while si + 1 < segs.len() && ts[si + 1] <= i as i64 {
            si += 1;
        }
        let v = segs[si].v;
        h += (tgt(v, &RPS_H) - h) * ah;
        dd += (tgt(v, &RPS_D) - dd) * ad;
        let (ch, sh, cd, sd) = (libm::cos(th), libm::sin(th), libm::cos(td), libm::sin(td));
        if next < nt && i == libm::round(next as f64 * rate / 100.0) as usize {
            tr.ang_h[next] = th as f32;
            tr.ang_d[next] = td as f32;
            tr.rps_h[next] = h as f32;
            tr.rps_d[next] = dd as f32;
            next += 1;
        }
        for (mi, &(mx, my)) in p.mics.iter().enumerate() {
            let (hx, hy) = (rh * ch, rh * sh);
            let (ex, ey) = (mx - hx, my - hy);
            let dist = libm::sqrt(ex * ex + ey * ey);
            let u = (1.0 + (ex * ch + ey * sh) / dist) / 2.0;
            let d_h = dist * kfs;
            let g_h = (0.18 + 0.82 * libm::pow(u, 1.5)) / dist.max(0.3);
            let fc = 2800.0 + 9000.0 * u;
            let a = 1.0 - libm::exp(-TAU * fc / rate);
            let y = sinc.read(&hi, i as f64 - d_h) * g_h * hg;
            lps[mi] += a * (y - lps[mi]);
            let mut y = lps[mi];
            let (dx, dy) = (rd * cd, rd * sd);
            let (ex, ey) = (mx - dx, my - dy);
            let dist2 = libm::sqrt(ex * ex + ey * ey);
            let u2 = (1.0 + (ex * cd + ey * sd) / dist2) / 2.0;
            let d_d = dist2 * kfs;
            let g_d = (0.55 + 0.45 * u2) / dist2.max(0.3);
            y += sinc.read(&lo, i as f64 - d_d) * g_d * dg;
            if mi == 0 {
                l[i] = (l[i] as f64 + y) as f32;
            } else {
                r[i] = (r[i] as f64 + y) as f32;
            }
            if i < n {
                dsum += d_h + d_d;
            }
        }
        th += h * sm;
        td += dd * sm;
        // Whole turns are taken out, so a long song keeps full precision.
        if th > TAU {
            th -= TAU;
        }
        if td > TAU {
            td -= TAU;
        }
    }
    drop(lo);
    drop(hi);
    let hp = biquad(false, 70.0, rate, 0.707);
    let lq = biquad(true, 9500.0, rate, 0.707);
    for o in [&mut l, &mut r] {
        bq_run(o, &hp);
        bq_run(o, &lq);
    }
    norm_to(&mut l, &mut r, x);
    Stem { l, r, mean: dsum / (n.max(1) * 4) as f64 / rate * 1000.0 }
}

/// A monotone cubic through evenly spaced values over 0 to 1 (the artifact's `pchip`).
pub(crate) fn pchip(y: &[f64]) -> impl Fn(f64) -> f64 + '_ {
    let n = y.len();
    let d: Vec<f64> = (0..n - 1).map(|i| y[i + 1] - y[i]).collect();
    let mut mm = vec![0.0; n];
    mm[0] = d[0];
    mm[n - 1] = d[n - 2];
    for i in 1..n - 1 {
        mm[i] = if d[i - 1] * d[i] <= 0.0 { 0.0 } else { 2.0 / (1.0 / d[i - 1] + 1.0 / d[i]) };
    }
    move |u: f64| {
        let x = clamp(u, 0.0, 1.0) * (n - 1) as f64;
        let i = (libm::floor(x) as usize).min(n - 2);
        let t = x - i as f64;
        let (t2, t3) = (t * t, t * t * t);
        (2.0 * t3 - 3.0 * t2 + 1.0) * y[i] + (t3 - 2.0 * t2 + t) * mm[i] + (-2.0 * t3 + 3.0 * t2) * y[i + 1] + (t3 - t2) * mm[i + 1]
    }
}

/// A monotone cubic through (x, y) nodes, held at the ends (the artifact's `pchipN`).
pub fn pchip_n(nodes: &[Node]) -> impl Fn(f64) -> f64 + '_ {
    let n = nodes.len();
    let h: Vec<f64> = (0..n.saturating_sub(1)).map(|i| (nodes[i + 1].u - nodes[i].u).max(1e-9)).collect();
    let d: Vec<f64> = (0..n.saturating_sub(1)).map(|i| (nodes[i + 1].db - nodes[i].db) / h[i]).collect();
    let mut mm = vec![0.0; n];
    if n >= 2 {
        mm[0] = d[0];
        mm[n - 1] = d[n - 2];
        for i in 1..n - 1 {
            if d[i - 1] * d[i] <= 0.0 {
                mm[i] = 0.0;
            } else {
                let w1 = 2.0 * h[i] + h[i - 1];
                let w2 = h[i] + 2.0 * h[i - 1];
                mm[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
            }
        }
    }
    move |x: f64| {
        if n == 1 || x <= nodes[0].u {
            return nodes[0].db;
        }
        if x >= nodes[n - 1].u {
            return nodes[n - 1].db;
        }
        let mut i = 0;
        while i < n - 2 && x > nodes[i + 1].u {
            i += 1;
        }
        let t = (x - nodes[i].u) / h[i];
        let (t2, t3) = (t * t, t * t * t);
        (2.0 * t3 - 3.0 * t2 + 1.0) * nodes[i].db + (t3 - 2.0 * t2 + t) * h[i] * mm[i] + (-2.0 * t3 + 3.0 * t2) * nodes[i + 1].db + (t3 - t2) * h[i] * mm[i + 1]
    }
}

/// Each engine's territory gain at 129 points from 20 Hz to 20 kHz (the artifact's `terrGains`:
/// the stacked shares through monotone cubics, the square root of four times each share).
pub fn terr_gains(freq: &[[f64; 4]; NODES]) -> [[f64; TERR]; 4] {
    let mut cum = [[0.0; NODES]; 3];
    for j in 0..NODES {
        let mut a = 0.0;
        for k in 0..3 {
            a += freq[j][k];
            cum[k][j] = a;
        }
    }
    let f0 = pchip(&cum[0]);
    let f1 = pchip(&cum[1]);
    let f2 = pchip(&cum[2]);
    let mut g = [[0.0; TERR]; 4];
    for i in 0..TERR {
        let u = i as f64 / (TERR - 1) as f64;
        let c1 = clamp(f0(u), 0.0, 1.0);
        let c2 = clamp(f1(u).max(c1), 0.0, 1.0);
        let c3 = clamp(f2(u).max(c2), 0.0, 1.0);
        let s = [c1, c2 - c1, c3 - c2, 1.0 - c3];
        for e in 0..4 {
            g[e][i] = (libm::sqrt(4.0 * s[e]) as f32) as f64;
        }
    }
    g
}

fn flat(g: &[f64; TERR]) -> bool {
    g.iter().all(|v| libm::fabs(v - 1.0) < 0.002)
}

/// The territory gain at `f` Hz (the artifact's `freqGainAt`).
fn gain_at(g: &[f64; TERR], f: f64) -> f64 {
    let u = clamp(libm::log(f.max(20.0) / 20.0) / libm::log(1000.0), 0.0, 1.0) * (TERR - 1) as f64;
    let k = (libm::floor(u) as usize).min(TERR - 2);
    g[k] * (1.0 - (u - k as f64)) + g[k + 1] * (u - k as f64)
}

/// A stem through its territory, with no phase shift (the artifact's `applyFG`): the gain curve
/// as a zero-phase response 0.6 s long or more, applied by overlap-add, so any length fits.
fn territory(l: &mut [f32], r: &mut [f32], g: &[f64; TERR], rate: f64) {
    let m = l.len();
    let p = libm::round(0.3 * rate) as usize;
    let mut nh = 1usize;
    while nh < 2 * p {
        nh <<= 1;
    }
    let nf = 2 * nh;
    // The response: the gains at nh bins, back to time; centred, so it is causal by nh / 2.
    let fh = Fft::new(nh);
    let (mut re, mut im) = (vec![0.0f64; nh], vec![0.0f64; nh]);
    for k in 0..=nh / 2 {
        let gk = gain_at(g, k as f64 * rate / nh as f64);
        re[k] = gk;
        if k > 0 && k < nh / 2 {
            re[nh - k] = gk;
        }
    }
    fh.run(&mut re, &mut im, true);
    let ff = Fft::new(nf);
    let (mut hr, mut hi) = (vec![0.0f64; nf], vec![0.0f64; nf]);
    for t in 0..nh {
        hr[t] = re[(t + nh / 2) % nh];
    }
    ff.run(&mut hr, &mut hi, false);
    drop(re);
    drop(im);
    let (mut br, mut bi) = (vec![0.0f64; nf], vec![0.0f64; nf]);
    let (mut tl, mut tr) = (vec![0.0f64; nh], vec![0.0f64; nh]);
    let lag = nh / 2;
    let mut start = 0usize;
    while start < m + lag {
        // The left side real, the right imaginary: one transform filters both.
        for t in 0..nf {
            let j = start + t;
            if t < nh && j < m {
                br[t] = l[j] as f64;
                bi[t] = r[j] as f64;
            } else {
                br[t] = 0.0;
                bi[t] = 0.0;
            }
        }
        ff.run(&mut br, &mut bi, false);
        for k in 0..nf {
            let (a, b) = (br[k], bi[k]);
            br[k] = a * hr[k] - b * hi[k];
            bi[k] = a * hi[k] + b * hr[k];
        }
        ff.run(&mut br, &mut bi, true);
        for t in 0..nh {
            let i = start + t;
            if i >= lag && i - lag < m {
                l[i - lag] = (br[t] + tl[t]) as f32;
                r[i - lag] = (bi[t] + tr[t]) as f32;
            }
            tl[t] = br[nh + t];
            tr[t] = bi[nh + t];
        }
        start += nh;
    }
}

/// Which module feeds `e`: the nearest powered one before it, when its feed is on.
pub fn src_of(p: &Params, e: usize) -> Option<usize> {
    if e == 0 || !p.feed[e] {
        return None;
    }
    (0..e).rev().find(|&j| p.pow[j])
}

/// The artifact's centre (ms) and spread (ms) of each module's delay, for Separate and the
/// collision matrix.
fn centres(p: &Params) -> ([f64; 4], [f64; 4]) {
    let c = [p.dbl.delay, 12.0 + p.cho.scatter / 2.0, p.chr.delay, LES_EST];
    let sp = [if p.dbl.natural { p.dbl.scatter / 2.0 } else { 2.0 + p.dbl.wow * 0.25 }, 2.0 + p.cho.scatter / 2.0, p.chr.depth, 0.6];
    (c, sp)
}

/// Separate (the artifact's `sepOffsets`): the Choir and the Chorus moved, by whole ms, until
/// their delays sit apart from the Doubler's, the Leslie's and each other's.
pub fn sep_offsets(p: &Params) -> [f64; 4] {
    let mut off = [0.0; 4];
    if !p.neg.separate {
        return off;
    }
    let (c, sp) = centres(p);
    let need = |a: usize, b: usize| (1.18 * libm::sqrt(sp[a] * sp[a] + sp[b] * sp[b] + 2.25)).max(5.0);
    let mut placed: Vec<(usize, f64)> = Vec::new();
    for e in [0usize, 3] {
        if p.pow[e] {
            placed.push((e, c[e]));
        }
    }
    let mut todo: Vec<usize> = [2usize, 1].iter().copied().filter(|&e| p.pow[e]).collect();
    todo.sort_by(|a, b| c[*a].partial_cmp(&c[*b]).unwrap_or(core::cmp::Ordering::Equal));
    for e in todo {
        let (lo, hi) = if e == 2 { (3.0 - c[e], 38.0 - c[e]) } else { (-9.0, 26.0) };
        let mut pick = 0.0;
        'search: for d in 0..=26i32 {
            let tries: &[i32] = if d == 0 { &[0] } else { &[d, -d] };
            for &o in tries {
                let o = o as f64;
                if o < lo || o > hi {
                    continue;
                }
                if placed.iter().all(|&(q, pc)| libm::fabs(c[e] + o - pc) >= need(e, q)) {
                    pick = o;
                    break 'search;
                }
            }
        }
        off[e] = pick;
        placed.push((e, c[e] + pick));
    }
    off
}

/// How much each pair of powered modules overlaps in delay, 0 to 1 (the artifact's `collision`).
pub fn collision(p: &Params) -> [[f64; 4]; 4] {
    let (c, sp) = centres(p);
    let off = sep_offsets(p);
    let mut m = [[0.0; 4]; 4];
    for a in 0..4 {
        for b in 0..4 {
            if a == b || !p.pow[a] || !p.pow[b] {
                continue;
            }
            let dd = (c[a] + off[a]) - (c[b] + off[b]);
            let v = sp[a] * sp[a] + sp[b] * sp[b] + 2.25;
            m[a][b] = libm::exp(-dd * dd / (2.0 * v));
        }
    }
    m
}

/// The Blend puck's equal-power weights over the modules heard (power, mute, solo), times each
/// module's trim (the artifact's `weights`).
pub fn weights(p: &Params) -> [f64; 4] {
    let (x, y) = p.bal;
    let raw = [libm::sqrt((1.0 - x) * (1.0 - y)), libm::sqrt(x * (1.0 - y)), libm::sqrt((1.0 - x) * y), libm::sqrt(x * y)];
    let any = (0..4).any(|e| p.pow[e] && p.solo[e]);
    let act: [bool; 4] = core::array::from_fn(|e| p.pow[e] && !p.mute[e] && (!any || p.solo[e]));
    let mut e = 0.0;
    for k in 0..4 {
        if act[k] {
            e += raw[k] * raw[k];
        }
    }
    let count = act.iter().filter(|a| **a).count();
    core::array::from_fn(|k| {
        if !act[k] {
            return 0.0;
        }
        (if e > 1e-6 { raw[k] / libm::sqrt(e) } else { 1.0 / libm::sqrt(count as f64) }) * libm::pow(10.0, p.trim[k] / 20.0)
    })
}

/// The mono fold-down per band (below 300 Hz, to 3 kHz, above) and overall, in dB (0 loses
/// nothing); with `amount` above 0.01 the side is first limited per band so the fold-down loses
/// at most 12 − 11 × amount dB (the artifact's `monoCheck`).
fn mono_check(wl: &mut [f32], wr: &mut [f32], amount: f64, rate: f64) -> [f64; 4] {
    let n = wl.len();
    let a1 = 1.0 - libm::exp(-2.0 * PI * 300.0 / rate);
    let a2 = 1.0 - libm::exp(-2.0 * PI * 3000.0 / rate);
    let (mut em, mut es) = ([0.0f64; 3], [0.0f64; 3]);
    let (mut lm1, mut lm2, mut ls1, mut ls2) = (0.0, 0.0, 0.0, 0.0);
    for i in 0..n {
        let m = 0.5 * (wl[i] as f64 + wr[i] as f64);
        let s = 0.5 * (wl[i] as f64 - wr[i] as f64);
        lm1 += a1 * (m - lm1);
        lm2 += a2 * (m - lm2);
        ls1 += a1 * (s - ls1);
        ls2 += a2 * (s - ls2);
        let (m0, m1, m2) = (lm1, lm2 - lm1, m - lm2);
        let (s0, s1, s2) = (ls1, ls2 - ls1, s - ls2);
        em[0] += m0 * m0;
        em[1] += m1 * m1;
        em[2] += m2 * m2;
        es[0] += s0 * s0;
        es[1] += s1 * s1;
        es[2] += s2 * s2;
    }
    let loss: [f64; 3] = core::array::from_fn(|b| 10.0 * libm::log10((em[b] + 1e-12) / (em[b] + es[b] + 1e-12)));
    if amount > 0.01 {
        let a = 12.0 - 11.0 * amount;
        let k = libm::pow(10.0, a / 10.0) - 1.0;
        let g: [f64; 3] = core::array::from_fn(|b| libm::sqrt(em[b] * k / (es[b] + 1e-12)).min(1.0));
        let (mut lm1, mut lm2, mut ls1, mut ls2) = (0.0, 0.0, 0.0, 0.0);
        for i in 0..n {
            let m = 0.5 * (wl[i] as f64 + wr[i] as f64);
            let s = 0.5 * (wl[i] as f64 - wr[i] as f64);
            lm1 += a1 * (m - lm1);
            lm2 += a2 * (m - lm2);
            ls1 += a1 * (s - ls1);
            ls2 += a2 * (s - ls2);
            let s2 = g[0] * ls1 + g[1] * (ls2 - ls1) + g[2] * (s - ls2);
            wl[i] = (m + s2) as f32;
            wr[i] = (m - s2) as f32;
        }
    }
    let tm = em[0] + em[1] + em[2];
    let ts = es[0] + es[1] + es[2];
    [loss[0], loss[1], loss[2], 10.0 * libm::log10((tm + 1e-12) / (tm + ts + 1e-12))]
}

/// The Chorus module's sweep as the render runs it: Separate's offset added to its delay, held at
/// 38 ms. One place, so the render, its reach and what the window draws agree.
pub fn separated_sweep(p: &Params, off: &[f64; 4]) -> Sweep {
    let mut s = p.chr;
    s.delay = (s.delay + off[2]).min(38.0);
    s
}

/// How far each engine can reach past its input, in ms (a bound for the tail).
fn reach_ms(p: &Params, e: usize, off: &[f64; 4], rate: f64) -> f64 {
    match e {
        0 => (p.dbl.delay + if p.dbl.natural { p.dbl.scatter } else { WANDER_MS }).max(0.0) + 1.0,
        1 => {
            let spill = if p.cho.formant >= 0.1 { formant_window(rate) as f64 * 1000.0 / rate } else { 0.0 };
            12.0 + off[1] + p.cho.scatter + WANDER_MS + 2.0 + spill
        }
        2 => {
            let delay = separated_sweep(p, off).delay;
            let fb = libm::fabs(p.chr.feedback);
            let ring = if fb >= 0.01 { (delay * 1.09 + p.chr.depth) * libm::log(1e-3) / libm::log(fb) } else { 0.0 };
            delay * 1.09 + p.chr.depth + 2.0 + ring
        }
        _ => 30.0,
    }
}

/// Samples the Chorus adds after its input: the longest chain of fed modules' reach, the
/// territory's ring when it is not flat (0.3 s), the low cut's ring, and 20 ms.
pub fn tail(p: &Params, rate: f64) -> usize {
    let off = sep_offsets(p);
    let mut chain = [0.0f64; 4];
    let mut most = 0.0f64;
    for e in 0..4 {
        if !p.pow[e] {
            continue;
        }
        chain[e] = reach_ms(p, e, &off, rate) + src_of(p, e).map_or(0.0, |j| chain[j]);
        most = most.max(chain[e]);
    }
    let g = terr_gains(&p.freq);
    let terr = if (0..4).any(|e| p.pow[e] && !flat(&g[e])) { 300.0 } else { 0.0 };
    let hp = if p.neg.hp > 22.0 { 7.0 / (0.707 * TAU * p.neg.hp) * 1000.0 } else { 0.0 };
    libm::round((most + terr + hp + 20.0) / 1000.0 * rate) as usize
}

/// What a render reports beside its audio.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Report {
    /// Each module's mean delay, ms (0 when off).
    pub mean_ms: [f64; 4],
    /// Separate's offsets, ms.
    pub sep: [f64; 4],
    /// The wet's level against the dry, dB.
    pub wet_db: f64,
    /// The mono fold-down (lows, mids, highs, overall, dB) after Mono-safe, and before it.
    pub mono: [f64; 4],
    pub mono_pre: [f64; 4],
    /// The clip's waveform (peaks of the mono sum) and each stem's (peaks of either side), in
    /// `COLS` columns over the clip.
    pub peaks_in: Vec<f32>,
    pub peaks: [Vec<f32>; 4],
    pub traces: Traces,
}

fn peaks(l: &[f32], r: Option<&[f32]>, n: usize) -> Vec<f32> {
    (0..COLS)
        .map(|i| {
            // In 64 bits: on wasm32, i × n passes 2^32 past 75 s at 48 kHz.
            let (a, b) = ((i as u64 * n as u64 / COLS as u64) as usize, ((i as u64 + 1) * n as u64 / COLS as u64) as usize);
            let mut mx = 0f32;
            for j in a..b.min(l.len()) {
                let v = match r {
                    Some(r) => l[j].abs().max(r[j].abs()),
                    None => l[j].abs(),
                };
                if v > mx {
                    mx = v;
                }
            }
            mx
        })
        .collect()
}

/// Render the clip (one or two channels of `n` samples starting at timeline sample `t0`): the
/// four engines on its mono sum, negotiated and mixed with the dry. Outputs are stereo,
/// `n + tail` long; `wet`, when asked for, is what the Chorus adds (the wet at its mix level),
/// for listening to the Chorus alone. `beats`: the tempo map's beat at every `BEAT_HOP` samples
/// from `t0`, for a synced Chorus.
pub fn render(l: &[f32], r: Option<&[f32]>, rate: f64, t0: u64, p: &Params, beats: &[f64], want_wet: bool) -> (Vec<f32>, Vec<f32>, Option<(Vec<f32>, Vec<f32>)>, Report) {
    let n = l.len();
    let m = n + tail(p, rate);
    let x: Vec<f32> = match r {
        Some(rr) => l.iter().zip(rr.iter()).map(|(a, b)| (0.5 * (*a as f64 + *b as f64)) as f32).collect(),
        None => l.to_vec(),
    };
    let xr = rms2(&x, None);
    let w = weights(p);
    let off = sep_offsets(p);
    let g = terr_gains(&p.freq);
    let sinc = Sinc::new();
    let mut rep = Report { sep: off, peaks_in: peaks(&x, None, n), ..Report::default() };
    let (mut wl, mut wr) = (vec![0f32; m], vec![0f32; m]);
    // The mono of each stem a later module is fed from, kept until it is used.
    let mut fed: [Option<Vec<f32>>; 4] = Default::default();
    let blk = (libm::round(0.002 * rate) as usize).max(1);
    for e in 0..4 {
        if !p.pow[e] || xr == 0.0 {
            rep.peaks[e] = vec![0.0; COLS];
            continue;
        }
        let input: &[f32] = match src_of(p, e) {
            Some(j) => fed[j].as_deref().unwrap_or(&x),
            None => &x,
        };
        let mut st = match e {
            0 => doubler(&sinc, input, n, m, rate, &p.dbl, &mut rep.traces),
            1 => choir(&sinc, input, n, m, rate, t0, &p.cho, off[1], &mut rep.traces),
            2 => sweep(&sinc, input, m, rate, t0, &separated_sweep(p, &off), beats),
            _ => leslie(&sinc, input, n, m, rate, t0, &p.les, &p.segs, p.span_from, p.span_len, &mut rep.traces),
        };
        rep.mean_ms[e] = st.mean;
        if (e + 1..4).any(|k| p.pow[k] && src_of(p, k) == Some(e)) {
            fed[e] = Some(st.l.iter().zip(st.r.iter()).map(|(a, b)| (0.5 * (*a as f64 + *b as f64)) as f32).collect());
        }
        if let Some(j) = src_of(p, e) {
            if !(e + 1..4).any(|k| p.pow[k] && src_of(p, k) == Some(j)) {
                fed[j] = None;
            }
        }
        if !flat(&g[e]) {
            territory(&mut st.l, &mut st.r, &g[e], rate);
        }
        rep.peaks[e] = peaks(&st.l, Some(&st.r), n);
        if w[e] < 1e-5 {
            continue;
        }
        // Centre: the Choir, the Chorus and the Leslie read ahead by their mean delay.
        let sh = if p.neg.centre && e != 0 { libm::round(st.mean * rate / 1000.0).max(0.0) as usize } else { 0 };
        let lane = &p.lanes[e];
        let flat_lane = lane.iter().all(|nd| libm::fabs(nd.db) < 0.05);
        let f = pchip_n(lane);
        let span = p.span_len.max(1) as f64;
        let gain_at_sample = |i: usize| libm::pow(10.0, f(clamp((p.span_from as f64 + i as f64) / span, 0.0, 1.0)) / 20.0);
        let mut b0 = 0usize;
        while b0 < m {
            let b1 = (b0 + blk).min(m);
            let (g0, g1) = if flat_lane { (w[e], w[e]) } else { (gain_at_sample(b0) * w[e], gain_at_sample(b0 + blk) * w[e]) };
            let stp = (g1 - g0) / blk as f64;
            let mut gg = g0;
            for i in b0..b1 {
                let j = i + sh;
                if j < m {
                    wl[i] = (wl[i] as f64 + st.l[j] as f64 * gg) as f32;
                    wr[i] = (wr[i] as f64 + st.r[j] as f64 * gg) as f32;
                }
                gg += stp;
            }
            b0 = b1;
        }
    }
    drop(fed);
    let n_ = &p.neg;
    rep.mono_pre = mono_check(&mut wl, &mut wr, n_.mono_safe, rate);
    rep.mono = if n_.mono_safe > 0.01 { mono_check(&mut wl, &mut wr, 0.0, rate) } else { rep.mono_pre };
    if n_.hp > 22.0 {
        let c = biquad(false, n_.hp, rate, 0.707);
        zero_phase(&mut wl, &c);
        zero_phase(&mut wr, &c);
    }
    if n_.lp < 19_500.0 {
        let c = biquad(true, n_.lp.min(rate * 0.45), rate, 0.707);
        zero_phase(&mut wl, &c);
        zero_phase(&mut wr, &c);
    }
    if libm::fabs(n_.width - 1.0) > 0.01 {
        for i in 0..m {
            let mid = 0.5 * (wl[i] as f64 + wr[i] as f64);
            let s = 0.5 * (wl[i] as f64 - wr[i] as f64) * n_.width;
            wl[i] = (mid + s) as f32;
            wr[i] = (mid - s) as f32;
        }
    }
    // The wet comes in over its first 5 ms: a Doubler ahead of the lead (or Centre) reads the
    // clip from inside it, and its first sample would otherwise land mid-waveform.
    let fade_in = (libm::round(0.005 * rate) as usize).min(m);
    for i in 0..fade_in {
        let g = i as f64 / fade_in as f64;
        wl[i] = (wl[i] as f64 * g) as f32;
        wr[i] = (wr[i] as f64 * g) as f32;
    }
    let a = n_.mix * PI / 2.0;
    let (dg, wg) = (libm::cos(a), libm::sin(a));
    let rs = r.unwrap_or(l);
    let mut ew = 0.0;
    let mut ol = vec![0f32; m];
    let mut or = vec![0f32; m];
    // The render ends on silence: its last 20 ms, the tail's margin past every module's reach
    // where only a noise floor (tape hiss, the bucket brigade's) still runs, fade out.
    let fade = (libm::round(0.02 * rate) as usize).min(m - n.min(m)).max(1);
    let fade_at = |i: usize| if i + fade >= m { (m - 1 - i) as f64 / fade as f64 } else { 1.0 };
    for i in 0..m {
        let (dl, dr) = if i < n { (l[i] as f64, rs[i] as f64) } else { (0.0, 0.0) };
        ew += wl[i] as f64 * wl[i] as f64 + wr[i] as f64 * wr[i] as f64;
        let fg = fade_at(i);
        ol[i] = ((dg * dl + wg * wl[i] as f64) * fg) as f32;
        or[i] = ((dg * dr + wg * wr[i] as f64) * fg) as f32;
    }
    let we = libm::sqrt(ew / (2 * m.max(1)) as f64) * wg;
    let de = xr * dg;
    rep.wet_db = if we > 0.0 && de > 0.0 { 20.0 * libm::log10(we / de) } else if we > 0.0 { 120.0 } else { -120.0 };
    let wet = if want_wet {
        for (i, (a, b)) in wl.iter_mut().zip(wr.iter_mut()).enumerate() {
            let g = wg * fade_at(i);
            *a = (*a as f64 * g) as f32;
            *b = (*b as f64 * g) as f32;
        }
        Some((wl, wr))
    } else {
        None
    };
    (ol, or, wet, rep)
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec::Vec as V;

    fn sine(f: f64, amp: f64, n: usize, rate: f64) -> V<f32> {
        (0..n).map(|i| (amp * libm::sin(TAU * f * i as f64 / rate)) as f32).collect()
    }

    fn only(k: usize) -> Params {
        let mut p = defaults();
        p.pow = [k == 0, k == 1, k == 2, k == 3];
        p.neg.mix = 1.0;
        p.neg.hp = 20.0;
        p
    }

    fn rms(x: &[f32]) -> f64 {
        rms2(x, None)
    }

    #[test]
    fn the_generator_is_mulberry32() {
        // The artifact's rng(1), rng(36) and rng(4294967297 >>> 0 = 1), first draws.
        let mut r = Rng32::new(1);
        let a = r.next();
        assert!((a - 0.6270739405881613).abs() < 1e-15, "{a}");
        let mut r = Rng32::new(4_294_967_297);
        assert_eq!(r.next(), a);
        assert_eq!(Rng32::new(36).next(), 0.9561584684997797);
        let mut r = Rng32::new(12_345);
        assert_eq!([r.next(), r.next(), r.next()], [0.9797282677609473, 0.3067522644996643, 0.484205421525985]);
    }

    #[test]
    fn mix_zero_is_the_clip_exactly_and_the_tail_is_silent() {
        for rate in [44_100.0, 48_000.0] {
            let x = sine(220.0, 0.3, 9_000, rate);
            let mut p = defaults();
            p.neg.mix = 0.0;
            p.span_len = x.len() as u64;
            let (l, r, _, _) = render(&x, None, rate, 12_345, &p, &[], false);
            assert_eq!(&l[..x.len()], &x[..]);
            assert_eq!(&r[..x.len()], &x[..]);
            assert!(l[x.len()..].iter().all(|v| *v == 0.0));
            assert_eq!(l.len(), x.len() + tail(&p, rate));
        }
    }

    #[test]
    fn every_project_rate_renders_finite_and_mix_zero_is_still_the_clip() {
        // Corners past Nyquist (the Leslie's 9.5 kHz, the Choir's Air at 6 kHz, Age and Colour)
        // sit at 0.45 of the rate instead of blowing up.
        for rate in [8_000.0, 11_025.0, 16_000.0, 22_050.0, 32_000.0] {
            let n = (rate * 0.5) as usize;
            let x = sine(180.0, 0.3, n, rate);
            let mut p = defaults();
            p.span_len = n as u64;
            p.chr.colour = 0.05;
            let (l, r, _, _) = render(&x, None, rate, 0, &p, &[], false);
            assert!(l.iter().chain(r.iter()).all(|v| v.is_finite()), "{rate} Hz");
            assert!(l.iter().any(|v| v.abs() > 0.05), "{rate} Hz");
            p.neg.mix = 0.0;
            let (l, _, _, _) = render(&x, None, rate, 0, &p, &[], false);
            assert_eq!(&l[..n], &x[..], "{rate} Hz");
        }
    }

    #[test]
    fn a_double_ahead_of_the_lead_comes_in_without_a_click() {
        let rate = 48_000.0;
        let n = 24_000;
        // A tone already sounding at the clip's first sample, as a cut clip has it.
        let x: V<f32> = (0..n).map(|i| (0.3 * libm::cos(TAU * 220.0 * i as f64 / rate)) as f32).collect();
        let mut p = only(0);
        p.span_len = n as u64;
        p.dbl.delay = -40.0;
        p.dbl.age = 0.0;
        let (_, _, wet, _) = render(&x, None, rate, 0, &p, &[], true);
        let (wl, _) = wet.unwrap();
        // Silent at the first sample, then up over 5 ms with no step larger than the tone's own.
        assert_eq!(wl[0], 0.0);
        let fade = 240;
        let step = TAU * 220.0 / rate * 0.3 * 1.5;
        assert!((1..fade + 10).all(|i| (wl[i] - wl[i - 1]).abs() as f64 <= step), "a step at the start");
    }

    #[test]
    fn gaps_are_timed_by_their_whole_blocks_at_any_rate() {
        // 20 s in, where 10 ms per block would be 45 ms off at 22.05 kHz (221-sample blocks).
        for rate in [11_025.0, 22_050.0, 44_100.0, 48_000.0] {
            let n = (rate * 22.0) as usize;
            let mut x = sine(200.0, 0.3, n, rate);
            let (a, b) = ((rate * 20.0) as usize, (rate * 20.3) as usize);
            for v in x[a..b].iter_mut() {
                *v = 0.0;
            }
            let g = phrase_gaps(&x, rate);
            assert_eq!(g.len(), 1, "{rate} Hz");
            // Within a block of where the silence is.
            assert!(g[0].0 >= 20.0 - 1e-9 && g[0].0 <= 20.0 + 0.0101, "{rate} Hz: {:?}", g[0]);
            assert!(g[0].1 <= 20.3 + 1e-9 && g[0].1 >= 20.3 - 0.0101, "{rate} Hz: {:?}", g[0]);
        }
        // A sample that does not read is loud, not a gap, and never stops the render.
        let rate = 48_000.0;
        let mut x = sine(200.0, 0.3, 48_000, rate);
        x[1_000] = f32::NAN;
        for v in x[20_000..30_000].iter_mut() {
            *v = 0.0;
        }
        assert_eq!(phrase_gaps(&x, rate).len(), 1);
        let mut p = only(0);
        p.dbl.natural = true;
        p.span_len = x.len() as u64;
        let _ = render(&x, None, rate, 0, &p, &[], false);
    }

    #[test]
    fn the_choir_spreads_formants_as_the_artifact_rounds_them() {
        // Nine singers: bins −2, −1.5, −1, −0.5, 0, 0.5, 1, 1.5, 2 round half up, as Math.round.
        let p = Choir { voices: 9, ..defaults().cho };
        let mut bins: V<i32> = choir_voices(&p, 0.0).iter().map(|v| v.2).collect();
        bins.sort();
        assert_eq!(bins, [-2, -1, -1, 0, 0, 1, 1, 2, 2]);
    }

    #[test]
    fn each_engine_keeps_the_level_and_renders_the_same_bits_twice() {
        for rate in [44_100.0, 48_000.0] {
            let n = (rate * 0.6) as usize;
            let x = sine(330.0, 0.25, n, rate);
            let xr = rms(&x);
            for k in 0..4 {
                let mut p = only(k);
                p.span_len = n as u64;
                p.neg.hp = 20.0;
                let (l, r, _, _) = render(&x, Some(&x), rate, 777, &p, &[], false);
                let (l2, r2, _, _) = render(&x, Some(&x), rate, 777, &p, &[], false);
                assert_eq!(l, l2);
                assert_eq!(r, r2);
                let e = libm::sqrt((l.iter().chain(r.iter()).map(|v| (*v as f64) * (*v as f64)).sum::<f64>()) / (2 * l.len()) as f64);
                // The stem carries the clip's energy, now spread over the clip and its tail.
                let db = 20.0 * libm::log10(e / xr * libm::sqrt(l.len() as f64 / n as f64));
                assert!(db.abs() < 1.0, "engine {k} at {rate}: {db} dB");
            }
        }
    }

    #[test]
    fn the_doubler_sits_at_its_delay_and_natural_moves_only_in_the_gaps() {
        let rate = 48_000.0;
        let mut q = Rng32::new(9);
        // Two phrases of noise with a 300 ms gap between them.
        let n = 48_000;
        let x: V<f32> = (0..n).map(|i| if (19_200..33_600).contains(&i) { 0.0 } else { (0.6 * q.next() - 0.3) as f32 }).collect();
        for delay in [-20.0, 10.0, 45.0] {
            let mut p = only(0);
            p.dbl = Doubler { delay, wow: 0.0, flutter: 0.0, age: 0.0, pan: 0.0, ..defaults().dbl };
            p.span_len = n as u64;
            let (l, _, _, rep) = render(&x, None, rate, 0, &p, &[], false);
            let lag = best_lag(&x, &l, delay * rate / 1000.0);
            assert!((lag - libm::round(delay * 48.0)).abs() <= 1.0, "delay {delay}: lag {lag}");
            assert_eq!(rep.mean_ms[0], delay);
        }
        let gaps = phrase_gaps(&x, rate);
        assert_eq!(gaps.len(), 1);
        assert!((gaps[0].0 - 0.4).abs() < 0.011 && (gaps[0].1 - 0.7).abs() < 0.011, "{gaps:?}");
        // Natural: the delay holds through each phrase and moves only inside the gap.
        let mut p = only(0);
        p.dbl = Doubler { natural: true, delay: 28.0, scatter: 40.0, slew: 200.0, age: 0.0, pan: 0.0, ..defaults().dbl };
        p.span_len = n as u64;
        let (_, _, _, rep) = render(&x, None, rate, 0, &p, &[], false);
        let d = &rep.traces.dly;
        let at = |s: f64| d[(s * 200.0) as usize];
        assert!((at(0.1) - at(0.35)).abs() < 1e-3, "first phrase holds");
        assert!((at(0.75) - at(0.95)).abs() < 1e-3, "second phrase holds");
        assert!((at(0.35) - at(0.75)).abs() > 0.5, "the gap retimes: {} to {}", at(0.35), at(0.75));
    }

    /// The lag (in samples, from `want − 200`) where `y` best matches `x`.
    fn best_lag(x: &[f32], y: &[f32], want: f64) -> f64 {
        let w = libm::round(want) as i64;
        let mut best = (0i64, f64::MIN);
        for lag in w - 200..w + 200 {
            let mut s = 0.0;
            for i in 3_000..x.len() - 3_000 {
                let j = i as i64 + lag;
                if j >= 0 && (j as usize) < y.len() {
                    s += x[i] as f64 * y[j as usize] as f64;
                }
            }
            if s > best.1 {
                best = (lag, s);
            }
        }
        best.0 as f64
    }

    #[test]
    fn the_chorus_sweeps_its_delay_by_its_depth() {
        let rate = 48_000.0;
        let mut x = vec![0f32; 96_000];
        for k in (1_000..95_000).step_by(2_000) {
            x[k] = 0.9;
        }
        let mut p = only(2);
        p.chr = Sweep { rate: 1.0, depth: 4.0, delay: 15.0, voices: 1, stereo: 0.0, colour: 0.0, feedback: 0.0, sync_beats: 0.0 };
        p.neg.hp = 20.0;
        p.span_len = x.len() as u64;
        let (l, _, _, _) = render(&x, None, rate, 0, &p, &[], false);
        let (mut lo, mut hi) = (f64::MAX, 0f64);
        for k in (1_000..90_000).step_by(2_000) {
            let seg = &l[k..k + 1_500];
            let at = seg.iter().enumerate().fold((0, 0f32), |b, (i, v)| if v.abs() > b.1 { (i, v.abs()) } else { b }).0;
            let ms = at as f64 / 48.0;
            lo = lo.min(ms);
            hi = hi.max(ms);
        }
        assert!((lo - 11.0).abs() < 0.3 && (hi - 19.0).abs() < 0.3, "swept {lo}..{hi} ms, want 11..19");
    }

    #[test]
    fn voices_differ_by_one_cycle_in_the_loop() {
        let p = Sweep { rate: 0.7, voices: 3, ..defaults().chr };
        let v = chorus_voices(&p);
        assert!((v[0].0 - (0.7 - 1.0 / LOOP_S)).abs() < 1e-12 && (v[1].0 - 0.7).abs() < 1e-12 && (v[2].0 - (0.7 + 1.0 / LOOP_S)).abs() < 1e-12);
        let p = Sweep { rate: 0.7, voices: 1, ..defaults().chr };
        assert_eq!(chorus_voices(&p)[0].0, 0.7);
        let p = Sweep { rate: 0.7, voices: 2, sync_beats: 4.0, ..defaults().chr };
        let v = chorus_voices(&p);
        assert!((v[0].0 - (8.0 - 1.0) / 32.0).abs() < 1e-12 && (v[1].0 - 0.25).abs() < 1e-12);
    }

    #[test]
    fn the_leslie_follows_its_speed_lane_with_inertia() {
        let rate = 8_000.0;
        let n = 8 * 8_000;
        let x = sine(500.0, 0.3, n, rate);
        let mut p = only(3);
        p.segs = vec![Seg { u: 0.0, v: 1 }, Seg { u: 0.5, v: 2 }];
        p.span_len = n as u64;
        let (_, _, _, rep) = render(&x, None, rate, 0, &p, &[], false);
        let h = &rep.traces.rps_h;
        let d = &rep.traces.rps_d;
        // Slow until 4 s, then the horn spins up in about a second and the drum takes several.
        assert!((h[390] - 0.8).abs() < 1e-3 && (d[390] - 0.67).abs() < 1e-3);
        let horn_63 = h.iter().position(|v| *v as f64 >= 0.8 + 0.632 * (6.7 - 0.8)).unwrap() as f64 / 100.0 - 4.0;
        let drum_63 = d.iter().position(|v| *v as f64 >= 0.67 + 0.632 * (5.7 - 0.67)).unwrap() as f64 / 100.0 - 4.0;
        assert!((horn_63 - 0.35).abs() < 0.02, "horn {horn_63} s");
        assert!((drum_63 - 1.6).abs() < 0.03, "drum {drum_63} s");
    }

    #[test]
    fn territory_lets_each_engine_speak_only_in_its_share() {
        let rate = 48_000.0;
        let mut f = [[0.25; 4]; NODES];
        // The Doubler takes everything below about 300 Hz, nothing above.
        for (j, node) in f.iter_mut().enumerate() {
            *node = if j < 2 { [1.0, 0.0, 0.0, 0.0] } else { [0.0, 1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0] };
        }
        let g = terr_gains(&f);
        assert!((g[0][0] - 2.0).abs() < 1e-6 && g[0][128] < 1e-6);
        let n = 48_000;
        let lo = sine(60.0, 0.3, n, rate);
        let hi = sine(5_000.0, 0.3, n, rate);
        for (x, want) in [(lo, 2.0), (hi, 0.0)] {
            let (mut l, mut r) = (x.clone(), x.clone());
            territory(&mut l, &mut r, &g[0], rate);
            let ratio = rms(&l[10_000..40_000]) / rms(&x[10_000..40_000]);
            assert!((ratio - want).abs() < 0.02, "{ratio} against {want}");
            assert!(l.iter().zip(r.iter()).all(|(a, b)| (a - b).abs() < 1e-6));
        }
    }

    #[test]
    fn mono_safe_limits_what_the_fold_down_loses() {
        let rate = 48_000.0;
        let n = 48_000;
        let mut wl = sine(1_000.0, 0.3, n, rate);
        let mut wr: V<f32> = wl.iter().map(|v| -v * 0.9).collect();
        let before = mono_check(&mut wl.clone(), &mut wr.clone(), 0.0, rate);
        assert!(before[3] < -15.0, "{before:?}");
        mono_check(&mut wl, &mut wr, 1.0, rate);
        let after = mono_check(&mut wl, &mut wr, 0.0, rate);
        assert!(after[3] > -1.2 && after[3] < -0.8, "{after:?}");
    }

    #[test]
    fn separate_pulls_the_choir_and_the_chorus_apart() {
        let mut p = defaults();
        p.neg.separate = true;
        p.chr.delay = 28.0;
        let off = sep_offsets(&p);
        assert_eq!(off[0], 0.0);
        assert_eq!(off[3], 0.0);
        let c = collision(&p);
        let mut q = p.clone();
        q.neg.separate = false;
        let c0 = collision(&q);
        assert!(c0[0][2] > 0.9 && c[0][2] <= 0.5, "{} then {}", c0[0][2], c[0][2]);
    }

    #[test]
    fn feed_runs_a_module_on_the_one_before() {
        let rate = 48_000.0;
        let n = 24_000;
        let x = sine(440.0, 0.3, n, rate);
        let mut p = defaults();
        p.pow = [false, false, true, true];
        p.bal = (1.0, 1.0);
        p.neg.mix = 1.0;
        p.span_len = n as u64;
        let (a, _, _, _) = render(&x, None, rate, 0, &p, &[], false);
        p.feed[3] = true;
        let (b, _, _, _) = render(&x, None, rate, 0, &p, &[], false);
        assert_ne!(a, b);
        assert!(tail(&p, rate) > tail(&{ let mut q = p.clone(); q.feed[3] = false; q }, rate));
    }
}
