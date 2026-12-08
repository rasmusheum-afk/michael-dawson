//! Saturation (docs/spec/modules/saturation.md; draft pp. 50–52), live path. Ported from the
//! saturator demo (reference/demos/saturator-demo.html): a series waveshaper
//! `f(D·(x + b)) − f(D·b)` where Amount sets the drive D and Balance the input offset b (an
//! asymmetric shaper makes even harmonics; D comes down as b grows so the distortion stays put).
//! Only what the shaper adds is filtered: a 20 Hz high-pass takes out its DC and Color tilts it
//! (shelves at 500 Hz, up to ±6 dB), so the original's tone is kept. Auto-gain matches the level
//! of a reference sine at the Calibration level. Hardness blends the soft curve (tanh) toward a
//! hard clip. Quality runs the shaper at 1×, 2×, 4× or 8× the rate through linear-phase
//! windowed-sinc filters (engine rule 5); the whole module is then late by `latency()` samples,
//! which the mixer compensates. Every setting glides over 10 ms (engine rule 6).

extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;

use dsp_core::biquad::{Coeffs, Kind, Shape, State};

/// The reference sine's peak (the demo's A0) that Amount is calibrated at, and its cycles in the
/// analysis window.
pub const A0: f64 = 0.25;
const NR: usize = 512;
const KR: usize = 4;
const JM: usize = 20;
/// The largest Balance offset, at full even.
const B_MAX: f64 = 0.35;
/// The harmonics' reference pitch for Color's effect on auto-gain.
const REF_HZ: f64 = 110.0;
/// Filter taps per oversampling factor, either side (so the up and down filters together are late
/// by twice this at the base rate).
const HALF_TAPS: usize = 16;
pub const RAMP_MS: f64 = 10.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    /// 0 to 100 %.
    pub amount: f64,
    /// −100 (dark) to 100 (bright).
    pub color: f64,
    /// −1 (odd) to 1 (even).
    pub balance: f64,
    /// 0 to 1.
    pub mix: f64,
    /// −12 to 12 dB.
    pub out_db: f64,
    /// 0 (soft) to 1 (hard).
    pub hardness: f64,
    /// 0 Eco (1×), 1 Standard (2×), 2 High (4×), 3 Max (8×).
    pub quality: u32,
    pub auto_gain: bool,
    /// The input level, dBFS peak, at which Amount is calibrated (−24 to 0).
    pub calibration_db: f64,
}

pub const DEFAULTS: Params = Params { amount: 35.0, color: 0.0, balance: 0.0, mix: 1.0, out_db: 0.0, hardness: 0.0, quality: 1, auto_gain: true, calibration_db: -12.0 };

pub fn factor(quality: u32) -> usize {
    1 << quality.min(3)
}

/// Samples the module is late by at this quality: none at Eco.
pub fn latency(quality: u32) -> usize {
    if factor(quality) == 1 { 0 } else { 2 * HALF_TAPS }
}

/// The curve: soft (tanh) at Hardness 0, a hard clip at 1, a blend between.
#[inline]
pub fn shape(u: f64, h: f64) -> f64 {
    let clip = u.clamp(-1.0, 1.0);
    if h <= 0.0 { libm::tanh(u) } else { (1.0 - h) * libm::tanh(u) + h * clip }
}

#[inline]
fn slope(u: f64, h: f64) -> f64 {
    let c = libm::cosh(u);
    (1.0 - h) / (c * c) + if libm::fabs(u) < 1.0 { h } else { 0.0 }
}

/// Harmonics 1..=JM of the curve on the reference sine (amplitudes), its distortion (THD, a ratio)
/// and the even share of what it adds.
pub fn analyse(d: f64, b: f64, h: f64) -> ([f64; JM + 1], f64, f64) {
    let mut y = [0f64; NR];
    let mut m = 0.0;
    for (i, v) in y.iter_mut().enumerate() {
        let x = A0 * libm::sin(2.0 * core::f64::consts::PI * (KR * i) as f64 / NR as f64);
        *v = shape(d * (x + b), h);
        m += *v / NR as f64;
    }
    let mut hs = [0f64; JM + 1];
    for (j, hj) in hs.iter_mut().enumerate().skip(1) {
        let (mut a, mut s) = (0.0, 0.0);
        for (i, &v) in y.iter().enumerate() {
            let ph = 2.0 * core::f64::consts::PI * (KR * j * i) as f64 / NR as f64;
            a += (v - m) * libm::cos(ph);
            s += (v - m) * libm::sin(ph);
        }
        *hj = libm::sqrt(a * a + s * s) * 2.0 / NR as f64;
    }
    let (mut e, mut o) = (0.0, 0.0);
    for (j, &v) in hs.iter().enumerate().take(17).skip(2) {
        if j % 2 == 1 { o += v * v } else { e += v * v }
    }
    let thd = if hs[1] > 0.0 { libm::sqrt(e + o) / hs[1] } else { 0.0 };
    let even = if e + o > 1e-14 { e / (e + o) } else { 0.0 };
    (hs, thd, even)
}

fn bisect(f: impl Fn(f64) -> f64, mut lo: f64, mut hi: f64, target: f64, n: usize) -> f64 {
    for _ in 0..n {
        let m = (lo + hi) / 2.0;
        if f(m) < target { lo = m } else { hi = m }
    }
    (lo + hi) / 2.0
}

/// What the settings resolve to: drive, offset, the linear gain at rest, the auto-gain and the
/// Color shelves, all worked out once when a setting changes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Resolved {
    pub d: f64,
    pub b: f64,
    pub g0: f64,
    pub comp: f64,
    pub thd: f64,
    pub even: f64,
    pub hi: Coeffs,
    pub lo: Coeffs,
}

pub fn resolve(p: &Params, rate: f64) -> Resolved {
    let h = p.hardness;
    let d0 = libm::pow(10.0, (0.32 * p.amount - 2.0) / 20.0);
    let th = (p.balance + 1.0) / 2.0 * core::f64::consts::FRAC_PI_2;
    let s = libm::sin(th) * libm::sin(th);
    let (mut d, mut b) = (d0, 0.0);
    if s > 0.002 {
        b = if s > 0.998 { B_MAX } else { bisect(|x| analyse(1.4, x, h).2, 0.0, B_MAX, s, 14) };
        let goal = analyse(d0, 0.0, h).1;
        // With any hard clip in the blend, the offset must stay inside the clip's knee (D·b < 1),
        // or the clipped part goes flat and the sound with it. Logged in gaps.md.
        let top = if h > 0.0 { d0.min(0.9 / b) } else { d0 };
        d = bisect(|x| analyse(x, b, h).1, (d0 * 0.02).min(top), top, goal, 12);
    }
    let (hs, _, _) = analyse(d, b, h);
    let g0 = d * slope(d * b, h);
    let tdb = p.color * 0.06;
    let hi_s = Shape::new(Kind::HighShelf, 500.0, core::f64::consts::FRAC_1_SQRT_2, rate);
    let lo_s = Shape::new(Kind::LowShelf, 500.0, core::f64::consts::FRAC_1_SQRT_2, rate);
    let (hi, lo) = (hi_s.coeffs(tdb), lo_s.coeffs(-tdb));
    // The tilted harmonics' level against the reference sine's.
    let mut r = 0.0;
    let (mut e, mut o) = (0.0, 0.0);
    let mut y1 = 0.0;
    for (j, &a) in hs.iter().enumerate().skip(1) {
        let f = REF_HZ * j as f64;
        let g = if f < 0.49 * rate { hi.magnitude(f, rate) * lo.magnitude(f, rate) } else { 1.0 };
        let y = if j == 1 { a + (g - 1.0) * (a - g0 * A0) } else { g * a };
        if j == 1 { y1 = y }
        r += y * y / 2.0;
        if (2..=16).contains(&j) {
            if j % 2 == 1 { o += y * y } else { e += y * y }
        }
    }
    let comp = if r > 0.0 { (A0 / core::f64::consts::SQRT_2 / libm::sqrt(r)).clamp(0.06, 8.0) } else { 1.0 };
    let thd = if y1 > 0.0 { libm::sqrt(e + o) / y1 } else { 0.0 };
    let even = if e + o > 1e-14 { e / (e + o) } else { s };
    Resolved { d, b, g0, comp, thd, even, hi, lo }
}

/// Windowed-sinc low-pass taps (Blackman), cut at 0.45 of the base rate's band, unity at DC.
fn taps(f: usize) -> Vec<f64> {
    let n = 2 * HALF_TAPS * f + 1;
    let fc = 0.45 / f as f64;
    let mid = (n - 1) as f64 / 2.0;
    let mut t: Vec<f64> = (0..n)
        .map(|i| {
            let x = i as f64 - mid;
            let s = if x == 0.0 { 2.0 * fc } else { libm::sin(2.0 * core::f64::consts::PI * fc * x) / (core::f64::consts::PI * x) };
            let w = 0.42 - 0.5 * libm::cos(2.0 * core::f64::consts::PI * i as f64 / (n - 1) as f64) + 0.08 * libm::cos(4.0 * core::f64::consts::PI * i as f64 / (n - 1) as f64);
            s * w
        })
        .collect();
    let sum: f64 = t.iter().sum();
    for v in t.iter_mut() {
        *v /= sum;
    }
    t
}

/// One channel's state: the oversampling histories, the dry delay and the added part's filters.
struct Lane {
    up: Vec<f64>,
    up_at: usize,
    down: Vec<f64>,
    down_at: usize,
    dry: Vec<f32>,
    dry_at: usize,
    hp: State,
    hi: State,
    lo: State,
}

/// The values that glide.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Glide {
    h: f64,
    d: f64,
    b: f64,
    off: f64,
    g0: f64,
    wet: f64,
    dry: f64,
    cal: f64,
    hi: Coeffs,
    lo: Coeffs,
}

fn lerp_c(a: &Coeffs, b: &Coeffs, t: f64) -> Coeffs {
    Coeffs { b0: a.b0 + (b.b0 - a.b0) * t, b1: a.b1 + (b.b1 - a.b1) * t, b2: a.b2 + (b.b2 - a.b2) * t, a1: a.a1 + (b.a1 - a.a1) * t, a2: a.a2 + (b.a2 - a.a2) * t }
}

pub struct Saturation {
    pub params: Params,
    pub resolved: Resolved,
    rate: f64,
    f: usize,
    h: Vec<f64>,
    hp: Coeffs,
    lanes: [Lane; 2],
    now: Glide,
    from: Glide,
    to: Glide,
    left: usize,
    ramp: usize,
    /// 1 running, 0 bypassed; glides between over `ramp` so switching never clicks.
    on: f64,
    on_to: f64,
}

impl Saturation {
    pub fn new(rate: f64, p: Params) -> Saturation {
        let f = factor(p.quality);
        let h = if f > 1 { taps(f) } else { Vec::new() };
        let lat = latency(p.quality);
        // The decimator reads back n + f − 2 samples (taps plus the frame's phase).
        let (up_len, down_len) = ((h.len() / f).max(1) + 1, (h.len() + f - 1).max(1));
        let mk = || Lane { up: vec![0.0; up_len], up_at: 0, down: vec![0.0; down_len], down_at: 0, dry: vec![0.0; lat + 1], dry_at: 0, hp: State::default(), hi: State::default(), lo: State::default() };
        let r = resolve(&p, rate);
        let g = Self::glide_of(&p, &r);
        let hp = Coeffs::new(dsp_core::biquad::Params { kind: Kind::HighPass, freq: 20.0, q: core::f64::consts::FRAC_1_SQRT_2, gain_db: 0.0 }, rate);
        Saturation { params: p, resolved: r, rate, f, h, hp, lanes: [mk(), mk()], now: g, from: g, to: g, left: 0, ramp: (libm::round(RAMP_MS / 1000.0 * rate) as usize).max(1), on: 1.0, on_to: 1.0 }
    }

    fn glide_of(p: &Params, r: &Resolved) -> Glide {
        let out = libm::pow(10.0, p.out_db / 20.0);
        let comp = if p.auto_gain { r.comp } else { 1.0 };
        Glide { h: p.hardness, d: r.d, b: r.b, off: shape(r.d * r.b, p.hardness), g0: r.g0, wet: out * p.mix * comp, dry: out * (1.0 - p.mix), cal: A0 / libm::pow(10.0, p.calibration_db / 20.0), hi: r.hi, lo: r.lo }
    }

    /// Whether a change of settings needs a new module (the quality, so its filters and latency).
    pub fn same_quality(&self, p: &Params) -> bool {
        factor(p.quality) == self.f
    }

    /// New settings, gliding over 10 ms. The quality must be the same (else make a new one).
    pub fn set(&mut self, p: Params) {
        if p == self.params {
            return;
        }
        self.params = p;
        self.resolved = resolve(&p, self.rate);
        self.from = self.now;
        self.to = Self::glide_of(&p, &self.resolved);
        self.left = self.ramp;
    }

    pub fn latency(&self) -> usize {
        latency(self.params.quality)
    }

    /// Take over another Saturation's base-rate histories (the oversampler's input and the dry
    /// delay), so a new quality starts from the sound already playing instead of from silence.
    /// Only between two oversampled qualities, whose histories are the same length.
    pub fn take_history(&mut self, other: &Saturation) {
        for (a, b) in self.lanes.iter_mut().zip(other.lanes.iter()) {
            if a.up.len() == b.up.len() && a.dry.len() == b.dry.len() {
                a.up.copy_from_slice(&b.up);
                a.up_at = b.up_at;
                a.dry.copy_from_slice(&b.dry);
                a.dry_at = b.dry_at;
                a.hp = b.hp;
                a.hi = b.hi;
                a.lo = b.lo;
            }
        }
        self.on = other.on;
        self.on_to = other.on_to;
    }

    /// Bypass from now on, gliding over 10 ms. Bypassed it keeps running and passes its input
    /// on late by the latency, bit-exact once the glide ends.
    pub fn set_bypass(&mut self, bypass: bool) {
        self.on_to = if bypass { 0.0 } else { 1.0 };
    }

    /// Start bypassed or not, with no glide (a module that was not playing before).
    pub fn start_bypassed(&mut self, bypass: bool) {
        self.set_bypass(bypass);
        self.on = self.on_to;
    }

    pub fn reset(&mut self) {
        for l in self.lanes.iter_mut() {
            l.up.fill(0.0);
            l.down.fill(0.0);
            l.dry.fill(0.0);
            l.up_at = 0;
            l.down_at = 0;
            l.dry_at = 0;
            l.hp = State::default();
            l.hi = State::default();
            l.lo = State::default();
        }
        self.now = self.to;
        self.left = 0;
        self.on = self.on_to;
    }

    pub fn process(&mut self, l: &mut [f32], r: Option<&mut [f32]>) {
        self.process_as(l, r, false)
    }

    /// Run with bypass on or off (the switch glides; see `set_bypass`).
    pub fn process_as(&mut self, l: &mut [f32], mut r: Option<&mut [f32]>, bypass: bool) {
        self.set_bypass(bypass);
        for i in 0..l.len() {
            let (a, b) = self.tick(l[i], r.as_deref().map(|rr| rr[i]));
            l[i] = a;
            if let Some(rr) = r.as_deref_mut() {
                rr[i] = b;
            }
        }
    }

    /// One frame: the left sample and, when stereo, the right one.
    #[inline]
    pub fn tick(&mut self, xl: f32, xr: Option<f32>) -> (f32, f32) {
        if self.left > 0 {
            self.left -= 1;
            let t = 1.0 - self.left as f64 / self.ramp as f64;
            let (a, b) = (&self.from, &self.to);
            let (h, d, bb) = (a.h + (b.h - a.h) * t, a.d + (b.d - a.d) * t, a.b + (b.b - a.b) * t);
            self.now = Glide {
                h,
                d,
                b: bb,
                // Worked out from the gliding drive, offset and hardness, so the added part
                // carries no DC or linear error during the glide.
                off: shape(d * bb, h),
                g0: d * slope(d * bb, h),
                wet: a.wet + (b.wet - a.wet) * t,
                dry: a.dry + (b.dry - a.dry) * t,
                cal: a.cal + (b.cal - a.cal) * t,
                hi: lerp_c(&a.hi, &b.hi, t),
                lo: lerp_c(&a.lo, &b.lo, t),
            };
        }
        if self.on != self.on_to {
            let step = 1.0 / self.ramp as f64;
            self.on = if self.on < self.on_to { (self.on + step).min(self.on_to) } else { (self.on - step).max(self.on_to) };
        }
        let a = self.one(0, xl);
        let b = match xr {
            Some(x) => self.one(1, x),
            None => a,
        };
        (a, b)
    }

    #[inline]
    fn one(&mut self, ch: usize, x: f32) -> f32 {
        let g = self.now;
        let f = self.f;
        let hard = g.h;
        let lane = &mut self.lanes[ch];
        let u = x as f64 * g.cal;
        // The shaper's added part, at f× the rate: f(D(u + b)) − f(Db) − g0·u.
        let added = if f == 1 {
            shape(g.d * (u + g.b), hard) - g.off - g.g0 * u
        } else {
            let m = lane.up.len();
            lane.up_at = (lane.up_at + m - 1) % m;
            lane.up[lane.up_at] = u;
            let n = self.h.len();
            let mut out = 0.0;
            for k in 0..f {
                // Polyphase interpolation: phase k takes taps k, k + f, k + 2f, … over the history.
                let mut v = 0.0;
                let mut j = k;
                let mut q = 0;
                while j < n {
                    v += self.h[j] * lane.up[(lane.up_at + q) % m];
                    j += f;
                    q += 1;
                }
                let s = v * f as f64;
                let a = shape(g.d * (s + g.b), hard) - g.off - g.g0 * s;
                let dn = lane.down.len();
                lane.down_at = (lane.down_at + dn - 1) % dn;
                lane.down[lane.down_at] = a;
                if k == f - 1 {
                    // Decimate on the frame's first high-rate sample, so the delay is whole.
                    let mut acc = 0.0;
                    for (t, &c) in self.h.iter().enumerate() {
                        acc += c * lane.down[(lane.down_at + t + f - 1) % dn];
                    }
                    out = acc;
                }
            }
            out
        };
        // The dry signal waits as long as the shaper's filters do.
        let dl = lane.dry.len();
        let dry = if dl == 1 { x } else {
            lane.dry_at = (lane.dry_at + dl - 1) % dl;
            lane.dry[lane.dry_at] = x;
            lane.dry[(lane.dry_at + dl - 1) % dl]
        };
        let du = dry as f64 * g.cal;
        let a = lane.hp.step(&self.hp, added);
        let a = lane.lo.step(&g.lo, lane.hi.step(&g.hi, a));
        let wet = (g.g0 * du + a) / g.cal;
        let out = (g.dry * dry as f64 + g.wet * wet) as f32;
        if self.on >= 1.0 {
            out
        } else if self.on <= 0.0 {
            dry
        } else {
            (dry as f64 + self.on * (out as f64 - dry as f64)) as f32
        }
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec::Vec as V;

    fn sine(f: f64, amp: f64, n: usize, rate: f64) -> V<f32> {
        (0..n).map(|i| (amp * libm::sin(2.0 * core::f64::consts::PI * f * i as f64 / rate)) as f32).collect()
    }

    fn amp(y: &[f32], f: f64, rate: f64) -> f64 {
        let (mut re, mut im) = (0f64, 0f64);
        let n = y.len();
        for (i, &v) in y.iter().enumerate() {
            // A Hann window so neighbouring bins do not leak in.
            let w = 0.5 - 0.5 * libm::cos(2.0 * core::f64::consts::PI * i as f64 / n as f64);
            let ph = 2.0 * core::f64::consts::PI * f * i as f64 / rate;
            re += w * v as f64 * libm::cos(ph);
            im += w * v as f64 * libm::sin(ph);
        }
        4.0 * libm::sqrt(re * re + im * im) / n as f64
    }

    fn run(p: Params, x: &[f32], rate: f64) -> V<f32> {
        let mut s = Saturation::new(rate, p);
        let mut y = x.to_vec();
        for c in y.chunks_mut(128) {
            s.process(c, None);
        }
        y
    }

    #[test]
    fn a_sines_harmonics_follow_the_curve() {
        for rate in [44_100.0, 48_000.0] {
            for (bal, hard) in [(0.0, 0.0), (0.6, 0.0), (0.0, 0.7), (-0.5, 0.3)] {
                let p = Params { amount: 60.0, balance: bal, hardness: hard, quality: 3, ..DEFAULTS };
                let r = resolve(&p, rate);
                let (hs, _, _) = analyse(r.d, r.b, hard);
                // The reference sine at the calibration level, long enough to settle.
                let n = (rate * 0.5) as usize;
                let x = sine(110.0, A0, n + 4096, rate);
                let y = run(p, &x, rate);
                let tail = &y[4096..];
                for j in 1..=8 {
                    let want = r.comp * hs[j];
                    if want < 1e-4 {
                        continue;
                    }
                    let got = amp(tail, 110.0 * j as f64, rate);
                    let err = 20.0 * libm::log10(got / want);
                    // Harmonics 40 dB down sit near the 512-point analysis's own error, so they get 1.5 dB.
                    let tol = if want > 1e-2 * r.comp * hs[1] { 0.5 } else { 1.5 };
                    assert!(err.abs() < tol, "rate {rate}, balance {bal}, hardness {hard}: harmonic {j} {got} against {want} ({err} dB)");
                }
            }
        }
    }

    #[test]
    fn aliasing_falls_as_oversampling_rises() {
        let rate = 48_000.0;
        let f0 = 4_987.0;
        let x = sine(f0, A0, 48_000, rate);
        let alias = |q: u32| {
            let y = run(Params { amount: 90.0, hardness: 1.0, quality: q, ..DEFAULTS }, &x, rate);
            let t = &y[8192..];
            // Odd harmonics above Nyquist fold back: 5, 7, 9, 11 and 13.
            let mut e = 0.0;
            for k in [5.0, 7.0, 9.0, 11.0, 13.0] {
                let h = f0 * k;
                let folded = libm::fabs(h - rate * libm::round(h / rate));
                let a = amp(t, folded, rate);
                e += a * a;
            }
            10.0 * libm::log10(e + 1e-30)
        };
        let (eco, std, high, max) = (alias(0), alias(1), alias(2), alias(3));
        assert!(std < eco - 10.0, "2× {std} dB against 1× {eco} dB");
        assert!(high < std, "4× {high} dB against 2× {std} dB");
        assert!(max < eco - 30.0, "8× {max} dB against 1× {eco} dB");
    }

    #[test]
    fn auto_gain_keeps_the_reference_level_and_mix_zero_is_the_dry_signal_late_by_the_latency() {
        let rate = 48_000.0;
        let x = sine(110.0, A0, 24_000, rate);
        let rms = |v: &[f32]| libm::sqrt(v.iter().map(|a| (*a as f64) * (*a as f64)).sum::<f64>() / v.len() as f64);
        for amount in [10.0, 50.0, 90.0] {
            let y = run(Params { amount, ..DEFAULTS }, &x, rate);
            let db = 20.0 * libm::log10(rms(&y[4800..]) / rms(&x[4800..]));
            assert!(db.abs() < 1.0, "amount {amount}: {db} dB");
        }
        for q in 0..4 {
            let y = run(Params { mix: 0.0, quality: q, ..DEFAULTS }, &x, rate);
            let l = latency(q);
            assert_eq!(&y[l..], &x[..x.len() - l], "quality {q}");
        }
    }

    #[test]
    fn a_change_glides_without_a_step_and_renders_the_same_bits_twice() {
        let rate = 44_100.0;
        let x = sine(220.0, 0.2, 8_820, rate);
        let mut s = Saturation::new(rate, DEFAULTS);
        let mut a = x.clone();
        s.process(&mut a[..4410], None);
        s.set(Params { amount: 90.0, balance: 1.0, color: 100.0, ..DEFAULTS });
        s.process(&mut a[4410..], None);
        // No sample jumps more than the signal itself could move in one step, plus a little.
        let max_step = a.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0f32, f32::max);
        let sig_step = (2.0 * core::f64::consts::PI * 220.0 / rate * 0.4) as f32;
        assert!(max_step < sig_step * 1.5, "step {max_step}");
        let mut s2 = Saturation::new(rate, DEFAULTS);
        let mut b = x.clone();
        s2.process(&mut b[..4410], None);
        s2.set(Params { amount: 90.0, balance: 1.0, color: 100.0, ..DEFAULTS });
        s2.process(&mut b[4410..], None);
        assert_eq!(a, b);
    }
}
