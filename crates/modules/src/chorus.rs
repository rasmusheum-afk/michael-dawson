//! Chorus (docs/spec/modules/chorus.md; draft pp. 61–63): four engines that copy the signal and
//! move it, each a pure function of the clip, the seeds and absolute time, ported from the Quad
//! Chorus demo. Top row adds copies: the Doubler (a second tape machine whose speed wows) and the
//! Choir (many singers drifting in pitch and time). Bottom row adds motion: the Chorus (modulated
//! delay voices) and the Leslie (a horn and a drum spinning past two microphones). The Blend puck
//! weighs the four with equal power; Mix is the equal-power dry/wet.
//!
//! Rendered path: the whole clip at once, so delays may be read with high-order interpolation and
//! every module is normalised to the clip's level. Modulators run on timeline time (`t0`): moving
//! or cutting a clip never resets an LFO phase or a rotor angle. The noise-like modulators (wow,
//! drift) are seeded per clip. Mix 0 is the clip exactly.

extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;

use dsp_core::biquad::{Coeffs, Kind, Params as BqParams, State};
use dsp_core::signal::Rng;

const TAU: f64 = 2.0 * core::f64::consts::PI;
/// The fractional read: an 8-point windowed sinc at 512 phases (the demo's).
const TAPS: usize = 8;
const PH: usize = 512;
/// Cents per unit of speed deviation, as the demo writes it (1731 ≈ 1200 / ln 2).
const CENTS: f64 = 1731.0;
const C_AIR: f64 = 343.0;
/// Samples the wet runs on after the clip: the longest delay any engine reaches (the Choir's
/// 12 + 60 ms plus its drift bound), rescaled per rate; feedback adds its own decay.
pub const TAIL_MS: f64 = 120.0;
/// How far the Doubler's and the Choir's wander may move a delay from its centre.
pub const WANDER_MS: f64 = 25.0;
/// A clip up to ten minutes at 48 kHz.
pub const MAX_SAMPLES: usize = 28_800_000;
/// Rotor speeds, turns per second: horn slow and fast, drum slow and fast (p. 62: about 40 and
/// 48 rpm slow, 340 and 400 rpm fast).
const HORN: [f64; 3] = [0.0, 0.8, 6.7];
const DRUM: [f64; 3] = [0.0, 0.67, 5.7];
/// Samples between entries of the tempo array handed in for a synced Chorus.
pub const BEAT_HOP: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Doubler {
    /// ms, −20 to 60: how late the double sits (ahead of the lead when negative, p. 62).
    pub delay_ms: f64,
    /// cents of slow speed wander, 0 to 40, and its rate in Hz (0.1 to 4).
    pub wow: f64,
    pub wow_rate: f64,
    /// cents of fast wander, 0 to 10.
    pub flutter: f64,
    /// 0 to 1: saturation, high-frequency loss and hiss of an older tape.
    pub age: f64,
    /// −1 left to 1 right.
    pub pan: f64,
    pub seed: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Choir {
    /// 2 to 32 singers.
    pub voices: u32,
    /// cents of pitch drift, 0 to 40.
    pub detune: f64,
    /// ms of timing spread, 0 to 60.
    pub scatter: f64,
    /// cents of vibrato, 0 to 40, at about `vib_rate` Hz (3 to 8).
    pub vib: f64,
    pub vib_rate: f64,
    /// 0 to 1: how far the singers spread across the stereo field.
    pub width: f64,
    pub seed: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sweep {
    /// Hz, 0.05 to 10, when not synced.
    pub rate_hz: f64,
    /// Beats per LFO cycle when synced to the tempo map (0 = free).
    pub sync_beats: f64,
    /// ms of sweep, 0 to 10, around `delay_ms` (3 to 40).
    pub depth_ms: f64,
    pub delay_ms: f64,
    /// 1 to 4 voices.
    pub voices: u32,
    /// 0 to 1: how far the right side's LFO is turned from the left's (1 = opposite).
    pub stereo: f64,
    /// 0 clean to 1 bucket-brigade: band limiting, drive and hiss.
    pub character: f64,
    /// −0.9 to 0.9.
    pub feedback: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Leslie {
    /// 0 stop, 1 slow, 2 fast.
    pub speed: u32,
    /// −1 drum only to 1 horn only, in ±6 dB.
    pub balance: f64,
    /// 0 to 1: the amplifier's drive before the cabinet.
    pub drive: f64,
    /// Hz, 200 to 3000: where the drum hands over to the horn.
    pub crossover: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    /// Doubler, Choir, Chorus, Leslie.
    pub power: [bool; 4],
    /// The Blend puck, 0 to 1 across (left column to right) and down (top row to bottom).
    pub blend_x: f64,
    pub blend_y: f64,
    /// 0 dry to 1 wet, equal power.
    pub mix: f64,
    pub doubler: Doubler,
    pub choir: Choir,
    pub sweep: Sweep,
    pub leslie: Leslie,
}

/// The demo's "Everything" state (all four modules, gently).
pub const DEFAULTS: Params = Params {
    power: [true, true, true, true],
    blend_x: 0.5,
    blend_y: 0.5,
    mix: 0.45,
    doubler: Doubler { delay_ms: 28.0, wow: 10.0, wow_rate: 0.6, flutter: 2.0, age: 0.25, pan: 0.6, seed: 1 },
    choir: Choir { voices: 8, detune: 12.0, scatter: 22.0, vib: 10.0, vib_rate: 5.6, width: 0.8, seed: 1 },
    sweep: Sweep { rate_hz: 0.7, sync_beats: 0.0, depth_ms: 2.5, delay_ms: 13.0, voices: 2, stereo: 1.0, character: 0.25, feedback: 0.0 },
    leslie: Leslie { speed: 1, balance: 0.0, drive: 0.2, crossover: 800.0 },
};

/// The tail for these settings: 120 ms, plus, when the Chorus engine is on with feedback, the
/// time its repeats take to fall 60 dB.
pub fn tail(p: &Params, rate: f64) -> usize {
    tail_for(rate, if p.power[2] { p.sweep.feedback } else { 0.0 }, p.sweep.delay_ms, p.sweep.depth_ms)
}

/// The tail from the Chorus engine's feedback, delay and depth (0 feedback: 120 ms).
pub fn tail_for(rate: f64, feedback: f64, delay_ms: f64, depth_ms: f64) -> usize {
    let fb = libm::fabs(feedback);
    let ring = if fb >= 0.01 { (delay_ms * 1.09 + depth_ms) * libm::log(1e-3) / libm::log(fb) } else { 0.0 };
    libm::round((TAIL_MS + ring) / 1000.0 * rate) as usize
}

/// The four modules' weights from the puck (equal power over those powered on), the demo's.
pub fn weights(p: &Params) -> [f64; 4] {
    let (x, y) = (p.blend_x, p.blend_y);
    let raw = [libm::sqrt((1.0 - x) * (1.0 - y)), libm::sqrt(x * (1.0 - y)), libm::sqrt((1.0 - x) * y), libm::sqrt(x * y)];
    let on = p.power.iter().filter(|b| **b).count();
    let mut e = 0.0;
    for m in 0..4 {
        if p.power[m] {
            e += raw[m] * raw[m];
        }
    }
    let mut w = [0.0; 4];
    for m in 0..4 {
        if p.power[m] {
            w[m] = if e > 1e-6 { raw[m] / libm::sqrt(e) } else { 1.0 / libm::sqrt(on as f64) };
        }
    }
    w
}

/// What a render reports: each module's mean delay in ms and the wet's level against the dry.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Report {
    pub mean_ms: [f64; 4],
    pub wet_db: f64,
}

pub(crate) struct Sinc(Vec<f64>);

impl Sinc {
    pub(crate) fn new() -> Sinc {
        let mut t = vec![0.0; (PH + 1) * TAPS];
        for p in 0..=PH {
            let fr = p as f64 / PH as f64;
            let mut s = 0.0;
            for k in 0..TAPS {
                let x = (k as f64 - 3.0) - fr;
                let sc = if libm::fabs(x) < 1e-9 { 1.0 } else { libm::sin(core::f64::consts::PI * x) / (core::f64::consts::PI * x) };
                let v = sc * (0.5 + 0.5 * libm::cos(core::f64::consts::PI * x / 4.0));
                t[p * TAPS + k] = v;
                s += v;
            }
            for k in 0..TAPS {
                t[p * TAPS + k] /= s;
            }
        }
        Sinc(t)
    }

    /// `x` at fractional position `p`, silent outside the buffer.
    pub(crate) fn read(&self, x: &[f64], p: f64) -> f64 {
        let fl = libm::floor(p);
        let ph = (p - fl) * PH as f64;
        let ip = (ph as usize).min(PH - 1);
        let w = ph - ip as f64;
        let o = ip * TAPS;
        let b = fl as i64 - 3;
        let n = x.len() as i64;
        if b + 7 < 0 || b >= n {
            return 0.0;
        }
        let mut s = 0.0;
        for k in 0..TAPS {
            let j = b + k as i64;
            if j >= 0 && j < n {
                s += (self.0[o + k] * (1.0 - w) + self.0[o + TAPS + k] * w) * x[j as usize];
            }
        }
        s
    }
}

/// Linear read of a control-rate array, held at its ends.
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

/// Gaussian noise from the seeded generator (Box–Muller).
fn randn(r: &mut Rng) -> f64 {
    let mut u = (r.next_f64() + 1.0) / 2.0;
    if u <= 0.0 {
        u = 1e-12;
    }
    let v = (r.next_f64() + 1.0) / 2.0;
    libm::sqrt(-2.0 * libm::log(u)) * libm::cos(TAU * v)
}

fn uni(r: &mut Rng) -> f64 {
    (r.next_f64() + 1.0) / 2.0
}

/// Band-limited noise at a control rate: zero mean, unit RMS (the demo's `bpNoise`).
fn bp_noise(len: usize, rate: f64, fc: f64, q: f64, seed: u64) -> Vec<f64> {
    let mut r = Rng::new(seed.wrapping_mul(0x9E37_79B9).wrapping_add(17));
    let x: Vec<f64> = (0..len).map(|_| randn(&mut r)).collect();
    let w = TAU * fc.clamp(0.02, rate * 0.4) / rate;
    let (sw, cw) = (libm::sin(w), libm::cos(w));
    let al = sw / (2.0 * q);
    let a0 = 1.0 + al;
    let (b0, b2, a1, a2) = (al / a0, -al / a0, -2.0 * cw / a0, (1.0 - al) / a0);
    let mut y = vec![0.0; len];
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    for pass in 0..3 {
        for i in 0..len {
            let xi = x[i];
            let yo = b0 * xi + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1;
            x1 = xi;
            y2 = y1;
            y1 = yo;
            if pass == 2 {
                y[i] = yo;
            }
        }
    }
    let m = y.iter().sum::<f64>() / len.max(1) as f64;
    let mut e = 0.0;
    for v in y.iter_mut() {
        *v -= m;
        e += *v * *v;
    }
    let g = if e > 0.0 { 1.0 / libm::sqrt(e / len as f64) } else { 0.0 };
    for v in y.iter_mut() {
        *v *= g;
    }
    y
}

fn filt(x: &mut [f64], kind: Kind, freq: f64, rate: f64) {
    let c = Coeffs::new(BqParams { kind, freq: freq.min(rate * 0.45), q: core::f64::consts::FRAC_1_SQRT_2, gain_db: 0.0 }, rate);
    let mut s = State::default();
    for v in x.iter_mut() {
        *v = s.step(&c, *v);
    }
}

fn sat(x: &mut [f64], drive: f64) {
    let g = 1.0 + drive;
    let n = 1.0 / libm::tanh(g);
    for v in x.iter_mut() {
        *v = libm::tanh(g * *v) * n;
    }
}

fn rms(x: &[f64]) -> f64 {
    if x.is_empty() {
        return 0.0;
    }
    libm::sqrt(x.iter().map(|v| v * v).sum::<f64>() / x.len() as f64)
}

/// Scale a stereo pair so its level (both sides together) is `target`.
fn norm_to(l: &mut [f64], r: &mut [f64], target: f64) {
    let e = (l.iter().map(|v| v * v).sum::<f64>() + r.iter().map(|v| v * v).sum::<f64>()) / (2 * l.len().max(1)) as f64;
    let g = if e > 0.0 { target / libm::sqrt(e) } else { 1.0 };
    for v in l.iter_mut().chain(r.iter_mut()) {
        *v *= g;
    }
}

/// The Doubler in Tape mode: a copy read from a machine whose speed wows, so pitch follows the
/// slope of the delay curve.
fn doubler(sinc: &Sinc, x: &[f64], m: usize, rate: f64, p: &Doubler, xr: f64) -> (Vec<f64>, Vec<f64>, f64) {
    let cr_rate = 1000.0;
    let k = rate / cr_rate;
    let lc = (m as f64 / k) as usize + 2;
    let base = p.delay_ms * rate / 1000.0;
    let w = bp_noise(lc, cr_rate, p.wow_rate, 1.2, p.seed * 7 + 1);
    let f = bp_noise(lc, cr_rate, 7.5, 1.5, p.seed * 7 + 2);
    let mut integ = vec![0.0; lc];
    let (mut acc, mut mean) = (0.0, 0.0);
    for i in 0..lc {
        acc += (p.wow * w[i] + p.flutter * f[i]) / CENTS / cr_rate;
        integ[i] = acc;
        mean += acc;
    }
    mean /= lc as f64;
    let wander = WANDER_MS * rate / 1000.0;
    let d: Vec<f64> = integ.iter().map(|v| (base - (v - mean) * rate).clamp(base - wander, base + wander)).collect();
    let mut y: Vec<f64> = (0..m).map(|n| sinc.read(x, n as f64 - cr(&d, n as f64 / k))).collect();
    if p.age > 0.01 {
        filt(&mut y, Kind::LowPass, 16_000.0 * libm::pow(0.3, p.age), rate);
        sat(&mut y, p.age * 2.2);
        let mut r = Rng::new(p.seed * 3 + 9);
        let amp = xr * libm::pow(10.0, (-80.0 + 30.0 * p.age) / 20.0);
        let mut lp = 0.0;
        for v in y.iter_mut() {
            lp += 0.5 * (randn(&mut r) - lp);
            *v += amp * lp;
        }
    }
    let a = (p.pan + 1.0) * core::f64::consts::FRAC_PI_4;
    let (gl, gr) = (libm::cos(a), libm::sin(a));
    let mut l: Vec<f64> = y.iter().map(|v| v * gl).collect();
    let mut r: Vec<f64> = y.iter().map(|v| v * gr).collect();
    norm_to(&mut l, &mut r, xr);
    (l, r, p.delay_ms)
}

/// The Choir: singers that drift in pitch and timing, each with its own vibrato, level and place.
fn choir(sinc: &Sinc, x: &[f64], m: usize, rate: f64, t0: u64, p: &Choir, xr: f64) -> (Vec<f64>, Vec<f64>, f64) {
    let v = p.voices.clamp(2, 32) as usize;
    let cr_rate = 500.0;
    let k = rate / cr_rate;
    let lc = (m as f64 / k) as usize + 2;
    let g = 1.0 / libm::sqrt(v as f64);
    // A seeded order for where each singer stands.
    let mut order: Vec<usize> = (0..v).collect();
    let mut r = Rng::new(p.seed * 101 + 7);
    for i in (1..v).rev() {
        let j = (uni(&mut r) * (i + 1) as f64) as usize;
        order.swap(i, j.min(i));
    }
    let (mut l, mut rr) = (vec![0.0; m], vec![0.0; m]);
    let mut mean = 0.0;
    let t0c = t0 as f64 / k;
    for s in 0..v {
        let rank = order[s];
        let mut q = Rng::new(p.seed * 1000 + s as u64 * 17 + 1);
        let pan = p.width * ((rank as f64 / (v - 1) as f64) * 2.0 - 1.0) * (0.85 + 0.15 * uni(&mut q));
        let lvl = libm::pow(10.0, (uni(&mut q) - 0.5) * 3.0 / 20.0);
        let base_ms = 12.0 + p.scatter * uni(&mut q);
        let wf = 0.25 + 0.7 * uni(&mut q);
        let vr = p.vib_rate * (0.9 + 0.2 * uni(&mut q));
        let ph = TAU * uni(&mut q);
        let wn = bp_noise(lc, cr_rate, wf, 1.0, p.seed * 1000 + s as u64 * 8 + 3);
        let en = bp_noise(lc, cr_rate, 0.4, 1.0, p.seed * 1000 + s as u64 * 8 + 5);
        let mut integ = vec![0.0; lc];
        let (mut acc, mut mi) = (0.0, 0.0);
        for i in 0..lc {
            acc += p.detune * wn[i] / CENTS / cr_rate;
            integ[i] = acc;
            mi += acc;
        }
        mi /= lc as f64;
        let amp = p.vib / CENTS / (TAU * vr) * rate;
        let w = TAU * vr / cr_rate;
        let base = base_ms * rate / 1000.0;
        mean += base_ms;
        let wander = WANDER_MS * rate / 1000.0;
        let d: Vec<f64> = (0..lc).map(|i| (base - (integ[i] - mi) * rate).clamp(base - wander, base + wander).max(1.2 * rate / 1000.0) + amp * (0.9 + 0.3 * en[i]) * libm::sin(w * (t0c + i as f64) + ph)).collect();
        let a = (pan + 1.0) * core::f64::consts::FRAC_PI_4;
        let (gl, gr) = (libm::cos(a) * lvl * g, libm::sin(a) * lvl * g);
        for n in 0..m {
            let y = sinc.read(x, n as f64 - cr(&d, n as f64 / k));
            l[n] += y * gl;
            rr[n] += y * gr;
        }
    }
    norm_to(&mut l, &mut rr, xr);
    (l, rr, mean / v as f64)
}

fn lfo(th: f64, shape: f64) -> f64 {
    let s = libm::sin(th);
    let u = th / TAU;
    let u = u - libm::floor(u);
    let t = if u < 0.25 { 4.0 * u } else if u < 0.75 { 2.0 - 4.0 * u } else { 4.0 * u - 4.0 };
    (1.0 - shape) * s + shape * t
}

/// The Chorus: delay voices swept by an LFO on timeline time, free in Hz or synced to the tempo
/// map (`beats`: the beat at every `BEAT_HOP` samples of the output).
#[allow(clippy::too_many_arguments)]
fn sweep(sinc: &Sinc, x: &[f64], m: usize, rate: f64, t0: u64, p: &Sweep, beats: &[f64], xr: f64) -> (Vec<f64>, Vec<f64>, f64) {
    let v = p.voices.clamp(1, 4) as usize;
    let g = 1.0 / libm::sqrt(v as f64);
    let ph0 = TAU * uni(&mut Rng::new(3 * 11 + 3));
    let mn = 1.2 * rate / 1000.0;
    let (mut l, mut r) = (vec![0.0; m], vec![0.0; m]);
    let synced = p.sync_beats > 0.0 && beats.len() >= 2;
    let mut buf = vec![0.0; m];
    for vi in 0..v {
        let center = p.delay_ms * if v > 1 { 1.0 + 0.18 * (vi as f64 / (v - 1) as f64 - 0.5) } else { 1.0 };
        for ch in 0..2 {
            let ph = ph0 + TAU * vi as f64 / v as f64 + ch as f64 * core::f64::consts::PI * p.stereo;
            let c = center * rate / 1000.0;
            let dp = p.depth_ms * rate / 1000.0;
            let out = if ch == 0 { &mut l } else { &mut r };
            for b in buf.iter_mut() {
                *b = 0.0;
            }
            for n in 0..m {
                let th = if synced { TAU * cr(beats, n as f64 / BEAT_HOP as f64) / p.sync_beats + ph } else { TAU * p.rate_hz * (t0 + n as u64) as f64 / rate + ph };
                let d = (c + dp * lfo(th, 0.25)).max(mn);
                if libm::fabs(p.feedback) < 0.01 {
                    out[n] += g * sinc.read(x, n as f64 - d);
                } else {
                    // Causal: the read reaches 4 samples past n − d, and d is at least 1.2 ms.
                    let y = sinc.read(&buf[..n], n as f64 - d);
                    buf[n] = x.get(n).copied().unwrap_or(0.0) + p.feedback * y;
                    out[n] += g * y;
                }
            }
        }
    }
    if p.character > 0.01 {
        filt(&mut l, Kind::LowPass, 19_000.0 * libm::pow(0.27, p.character), rate);
        filt(&mut r, Kind::LowPass, 19_000.0 * libm::pow(0.27, p.character), rate);
        sat(&mut l, p.character * 1.6);
        sat(&mut r, p.character * 1.6);
        let mut q = Rng::new(3 + 77);
        let amp = xr * libm::pow(10.0, (-78.0 + 28.0 * p.character) / 20.0);
        for n in 0..m {
            l[n] += amp * randn(&mut q);
            r[n] += amp * randn(&mut q);
        }
    }
    norm_to(&mut l, &mut r, xr);
    (l, r, p.delay_ms)
}

/// Drive before the cabinet: tanh at twice the rate, then a half-band filter back down.
fn overdrive2(sinc: &Sinc, x: &[f64], amount: f64) -> Vec<f64> {
    let n = x.len();
    let g = 1.0 + 7.0 * amount;
    let nrm = 1.0 / libm::tanh(g);
    let mut z = vec![0.0; 2 * n];
    for i in 0..n {
        z[2 * i] = libm::tanh(g * x[i]) * nrm;
        z[2 * i + 1] = libm::tanh(g * sinc.read(x, i as f64 + 0.5)) * nrm;
    }
    const K: i64 = 15;
    let mut h = [0.0f64; (2 * K + 1) as usize];
    let mut s = 0.0;
    for k in -K..=K {
        let v = (if k == 0 { 0.5 } else { libm::sin(core::f64::consts::PI * k as f64 / 2.0) / (core::f64::consts::PI * k as f64) }) * (0.5 + 0.5 * libm::cos(core::f64::consts::PI * k as f64 / (K + 1) as f64));
        h[(k + K) as usize] = v;
        s += v;
    }
    for v in h.iter_mut() {
        *v /= s;
    }
    (0..n)
        .map(|i| {
            let mut a = 0.0;
            for k in -K..=K {
                let j = 2 * i as i64 - k;
                if j >= 0 && (j as usize) < 2 * n {
                    a += h[(k + K) as usize] * z[j as usize];
                }
            }
            a
        })
        .collect()
}

/// The Leslie: drive, a crossover, a horn and a drum turning at the chosen speed on timeline time,
/// heard by two microphones with Doppler and beaming.
fn leslie(sinc: &Sinc, x: &[f64], m: usize, rate: f64, t0: u64, p: &Leslie, xr: f64) -> (Vec<f64>, Vec<f64>, f64) {
    let src = if p.drive > 0.01 { overdrive2(sinc, x, p.drive) } else { x.to_vec() };
    // A zero-phase split (forward, then backward over the whole clip), so drum + horn is the
    // source exactly and nothing smears at the crossover (rule 5).
    let mut lo = src.clone();
    filt(&mut lo, Kind::LowPass, p.crossover, rate);
    lo.reverse();
    filt(&mut lo, Kind::LowPass, p.crossover, rate);
    lo.reverse();
    let hi: Vec<f64> = src.iter().zip(lo.iter()).map(|(a, b)| a - b).collect();
    let mut q = Rng::new(5 * 31 + 2);
    let (th0, td0) = (TAU * uni(&mut q), TAU * uni(&mut q));
    let sp = p.speed.min(2) as usize;
    let (wh, wd) = (HORN[sp], DRUM[sp]);
    let (rh, rd) = (0.2, 0.18);
    let hg = libm::pow(10.0, p.balance * 6.0 / 20.0);
    let dg = libm::pow(10.0, -p.balance * 6.0 / 20.0);
    let mics = [(-0.6, 0.7), (0.6, 0.7)];
    let kfs = rate / C_AIR;
    let (mut l, mut r) = (vec![0.0; m], vec![0.0; m]);
    let mut lps = [0.0f64; 2];
    let mut dsum = 0.0;
    for n in 0..m {
        let t = (t0 + n as u64) as f64 / rate;
        // Whole turns are taken out before the angle, so a long song keeps full precision.
        let th = th0 + TAU * { let a = wh * t; a - libm::floor(a) };
        let td = td0 + TAU * { let a = wd * t; a - libm::floor(a) };
        let (ch, sh, cd, sd) = (libm::cos(th), libm::sin(th), libm::cos(td), libm::sin(td));
        for (mi, &(mx, my)) in mics.iter().enumerate() {
            let (hx, hy) = (rh * ch, rh * sh);
            let (ex, ey) = (mx - hx, my - hy);
            let dist = libm::sqrt(ex * ex + ey * ey);
            let u = (1.0 + (ex * ch + ey * sh) / dist) / 2.0;
            let d_h = dist * kfs;
            let g_h = (0.18 + 0.82 * libm::pow(u, 1.5)) / dist.max(0.3);
            let fc = 2800.0 + 9000.0 * u;
            let a = 1.0 - libm::exp(-TAU * fc / rate);
            let y = sinc.read(&hi, n as f64 - d_h) * g_h * hg;
            lps[mi] += a * (y - lps[mi]);
            let mut y = lps[mi];
            let (dx, dy) = (rd * cd, rd * sd);
            let (ex, ey) = (mx - dx, my - dy);
            let dist2 = libm::sqrt(ex * ex + ey * ey);
            let u2 = (1.0 + (ex * cd + ey * sd) / dist2) / 2.0;
            let d_d = dist2 * kfs;
            let g_d = (0.55 + 0.45 * u2) / dist2.max(0.3);
            y += sinc.read(&lo, n as f64 - d_d) * g_d * dg;
            if mi == 0 { l[n] += y } else { r[n] += y }
            dsum += d_h + d_d;
        }
    }
    for o in [&mut l, &mut r] {
        filt(o, Kind::HighPass, 70.0, rate);
        filt(o, Kind::LowPass, 9_500.0, rate);
    }
    norm_to(&mut l, &mut r, xr);
    (l, r, dsum / (m.max(1) * 4) as f64 / rate * 1000.0)
}

/// Render the clip `x` (one or two channels of `n` samples; `t0` is where it starts on the
/// timeline). Each module reads the mono sum; outputs are stereo, `n + tail(rate)` long.
/// `beats` is the tempo map's beat at every `BEAT_HOP` samples from `t0`, for a synced Chorus.
pub fn render(l: &[f32], r: Option<&[f32]>, rate: f64, t0: u64, p: &Params, beats: &[f64]) -> (Vec<f32>, Vec<f32>, Report) {
    let n = l.len();
    let m = n + tail(p, rate);
    let x: Vec<f64> = match r {
        Some(rr) => l.iter().zip(rr.iter()).map(|(a, b)| 0.5 * (*a as f64 + *b as f64)).collect(),
        None => l.iter().map(|a| *a as f64).collect(),
    };
    let xr = rms(&x);
    let w = weights(p);
    let sinc = Sinc::new();
    let (mut wl, mut wr) = (vec![0.0; m], vec![0.0; m]);
    let mut rep = Report::default();
    for k in 0..4 {
        if w[k] < 1e-5 || xr == 0.0 {
            continue;
        }
        let (a, b, mean) = match k {
            0 => doubler(&sinc, &x, m, rate, &p.doubler, xr),
            1 => choir(&sinc, &x, m, rate, t0, &p.choir, xr),
            2 => sweep(&sinc, &x, m, rate, t0, &p.sweep, beats, xr),
            _ => leslie(&sinc, &x, m, rate, t0, &p.leslie, xr),
        };
        rep.mean_ms[k] = mean;
        for i in 0..m {
            wl[i] += a[i] * w[k];
            wr[i] += b[i] * w[k];
        }
    }
    let a = p.mix * core::f64::consts::FRAC_PI_2;
    let (dg, wg) = (libm::cos(a), libm::sin(a));
    let mut ew = 0.0;
    let ol: Vec<f32> = (0..m)
        .map(|i| {
            let d = if i < n { l[i] as f64 } else { 0.0 };
            ew += wl[i] * wl[i];
            (dg * d + wg * wl[i]) as f32
        })
        .collect();
    let rsrc = r.unwrap_or(l);
    let or: Vec<f32> = (0..m)
        .map(|i| {
            let d = if i < n { rsrc[i] as f64 } else { 0.0 };
            ew += wr[i] * wr[i];
            (dg * d + wg * wr[i]) as f32
        })
        .collect();
    let we = libm::sqrt(ew / (2 * m.max(1)) as f64) * wg;
    let de = libm::sqrt(x.iter().map(|v| v * v).sum::<f64>() / n.max(1) as f64) * dg;
    rep.wet_db = if we > 0.0 && de > 0.0 { 20.0 * libm::log10(we / de) } else if we > 0.0 { 120.0 } else { -120.0 };
    (ol, or, rep)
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
        let mut p = DEFAULTS;
        p.power = [k == 0, k == 1, k == 2, k == 3];
        p.mix = 1.0;
        p
    }

    /// The lag (in samples) where `y` best matches `x`, searched over 0..max.
    fn best_lag(x: &[f32], y: &[f32], max: usize) -> usize {
        let mut best = (0, f64::MIN);
        for lag in 0..max {
            let mut s = 0.0;
            for i in max..x.len() - max {
                s += x[i] as f64 * y[i + lag] as f64;
            }
            if s > best.1 {
                best = (lag, s);
            }
        }
        best.0
    }

    #[test]
    fn mix_zero_is_the_clip_exactly_and_the_tail_is_silent() {
        for rate in [44_100.0, 48_000.0] {
            let x = sine(220.0, 0.3, 9_000, rate);
            let (l, r, _) = render(&x, None, rate, 12_345, &Params { mix: 0.0, ..DEFAULTS }, &[]);
            assert_eq!(&l[..x.len()], &x[..]);
            assert_eq!(&r[..x.len()], &x[..]);
            assert!(l[x.len()..].iter().all(|v| *v == 0.0));
            assert_eq!(l.len(), x.len() + tail(&DEFAULTS, rate));
        }
    }

    #[test]
    fn the_doubler_sits_at_its_delay() {
        let rate = 48_000.0;
        // Noise-like input so the match has one clear peak.
        let mut q = Rng::new(9);
        let x: V<f32> = (0..24_000).map(|_| (0.3 * q.next_f64()) as f32).collect();
        for delay in [10.0, 28.0, 45.0] {
            let mut p = only(0);
            p.doubler = Doubler { delay_ms: delay, wow: 0.0, flutter: 0.0, age: 0.0, pan: 0.0, ..DEFAULTS.doubler };
            let (l, _, rep) = render(&x, None, rate, 0, &p, &[]);
            let lag = best_lag(&x, &l, 3_000);
            let want = libm::round(delay * rate / 1000.0) as usize;
            assert!((lag as i64 - want as i64).abs() <= 1, "delay {delay}: lag {lag} against {want}");
            assert_eq!(rep.mean_ms[0], delay);
        }
    }

    #[test]
    fn the_chorus_sweeps_its_delay_by_its_depth() {
        let rate = 48_000.0;
        // Clicks every 2 000 samples: each comes out where the sweep's delay was at that moment.
        let mut x = vec![0f32; 96_000];
        for k in (1_000..95_000).step_by(2_000) {
            x[k] = 0.9;
        }
        let mut p = only(2);
        p.sweep = Sweep { rate_hz: 1.0, depth_ms: 4.0, delay_ms: 15.0, voices: 1, stereo: 0.0, character: 0.0, feedback: 0.0, sync_beats: 0.0 };
        let (l, _, _) = render(&x, None, rate, 0, &p, &[]);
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
    fn each_engine_keeps_the_level_and_renders_the_same_bits_twice() {
        let rate = 44_100.0;
        let x = sine(330.0, 0.25, 22_050, rate);
        let xr = rms(&x.iter().map(|v| *v as f64).collect::<V<_>>());
        for k in 0..4 {
            let p = only(k);
            let (l, r, _) = render(&x, Some(&x), rate, 777, &p, &[]);
            let (l2, r2, _) = render(&x, Some(&x), rate, 777, &p, &[]);
            assert_eq!(l, l2);
            assert_eq!(r, r2);
            let e = (l.iter().chain(r.iter()).map(|v| (*v as f64) * (*v as f64)).sum::<f64>() / (2 * l.len()) as f64).sqrt();
            let db = 20.0 * libm::log10(e / xr);
            assert!(db.abs() < 0.5, "engine {k}: {db} dB");
        }
    }

    #[test]
    fn a_synced_chorus_follows_the_beats_handed_in() {
        let rate = 48_000.0;
        let x = sine(440.0, 0.3, 48_000, rate);
        let mut p = only(2);
        p.sweep.sync_beats = 1.0;
        let m = x.len() + tail(&DEFAULTS, rate);
        let at = |bpm: f64| (0..=m / BEAT_HOP + 1).map(|i| (i * BEAT_HOP) as f64 / rate * bpm / 60.0).collect::<V<f64>>();
        let (a, _, _) = render(&x, None, rate, 0, &p, &at(100.0));
        let (b, _, _) = render(&x, None, rate, 0, &p, &at(140.0));
        assert_ne!(a, b);
        // Moving the clip along the timeline keeps the free LFO on timeline time.
        p.sweep.sync_beats = 0.0;
        let (c, _, _) = render(&x, None, rate, 0, &p, &[]);
        let (d, _, _) = render(&x, None, rate, 48_000, &p, &[]);
        assert_ne!(c, d);
    }
}
