//! Smart-rider after the owner's description of 2026-12-23 (docs/spec/modules/smart-rider.md) and
//! the engine of the owner's Smart-Rider preview, ported stage by stage: it rides a voice's level
//! toward the channel's own average and dips ess, breath, mouth clicks and pops, each with its own
//! detector, depth and timing. Everything is a gain: the channel is split into a low and a high
//! band that add back to it exactly (and, while the pop stage is on, a sub band taken out of the
//! low one), and every band gets the ride plus its own dips.
//!
//! `prepare` reads the channel once (loudness, cues), `Prepared::run` turns the settings into the
//! stages' curves, one value per tick of about 0.5 ms, and `Table` holds the gains the chain
//! applies. Fixed-order sums and libm throughout, so the same input and settings give the same bits.
#![allow(clippy::too_many_arguments, clippy::needless_range_loop)]
extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;
use dsp_core::loudness::k_filters;

const PI: f64 = core::f64::consts::PI;
const Q: f64 = core::f64::consts::FRAC_1_SQRT_2;
const Q1: f64 = 0.541_196_1;
const Q2: f64 = 1.306_563_0;
/// Where the high band starts.
pub const SPLIT_HZ: f64 = 2_500.0;
/// The stretch around a tick over which the net gain compares energies, ms.
const NET_MS: f64 = 10.0;
/// What "0 ms lookahead" already makes up for.
const DET_COMP_MS: f64 = 3.0;
/// A channel quieter than this has nothing to ride.
pub const SILENT_LUFS: f64 = -65.0;
/// The peak guard: 0.98 of full scale.
pub const GUARD: f64 = 0.98;

fn clamp(x: f64, a: f64, b: f64) -> f64 {
    if x < a { a } else if x > b { b } else { x }
}
fn smooth(x: f64) -> f64 {
    let x = clamp(x, 0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}
fn lin(db: f64) -> f64 {
    libm::pow(10.0, db / 20.0)
}
fn db10(v: f64) -> f64 {
    10.0 * libm::log10(v)
}
fn lu(v: f64) -> f64 {
    -0.691 + db10(v)
}
fn round(x: f64) -> f64 {
    libm::floor(x + 0.5)
}

#[derive(Clone, Copy, Default)]
struct Bq { b0: f64, b1: f64, b2: f64, a1: f64, a2: f64 }

fn lp(fc: f64, sr: f64, q: f64) -> Bq {
    let w = 2.0 * PI * fc / sr;
    let (c, al) = (libm::cos(w), libm::sin(w) / (2.0 * q));
    let a0 = 1.0 + al;
    Bq { b0: (1.0 - c) / 2.0 / a0, b1: (1.0 - c) / a0, b2: (1.0 - c) / 2.0 / a0, a1: -2.0 * c / a0, a2: (1.0 - al) / a0 }
}
fn hp(fc: f64, sr: f64, q: f64) -> Bq {
    let w = 2.0 * PI * fc / sr;
    let (c, al) = (libm::cos(w), libm::sin(w) / (2.0 * q));
    let a0 = 1.0 + al;
    Bq { b0: (1.0 + c) / 2.0 / a0, b1: -(1.0 + c) / a0, b2: (1.0 + c) / 2.0 / a0, a1: -2.0 * c / a0, a2: (1.0 - al) / a0 }
}
fn k_stages(sr: f64) -> [Bq; 2] {
    let (a, b) = k_filters(sr);
    [Bq { b0: a.b0, b1: a.b1, b2: a.b2, a1: a.a1, a2: a.a2 }, Bq { b0: b.b0, b1: b.b1, b2: b.b2, a1: b.a1, a2: b.a2 }]
}

/// One filter's memory.
#[derive(Clone, Copy, Default)]
pub struct Mem { z1: f64, z2: f64 }
impl Mem {
    #[inline]
    fn step(&mut self, c: &Bq, v: f64) -> f64 {
        let o = c.b0 * v + self.z1;
        self.z1 = c.b1 * v - c.a1 * o + self.z2;
        self.z2 = c.b2 * v - c.a2 * o;
        o
    }
}

/// Mean square of the filtered signal per tick, added into `out`.
struct Energy<const N: usize> { st: [Bq; N], m: [Mem; N], acc: f64, cnt: usize, t: usize }
impl<const N: usize> Energy<N> {
    fn new(st: [Bq; N]) -> Self {
        Energy { st, m: [Mem::default(); N], acc: 0.0, cnt: 0, t: 0 }
    }
    #[inline]
    fn push(&mut self, x: f64, tick: usize, out: &mut [f64]) {
        let mut v = x;
        for k in 0..N {
            v = self.m[k].step(&self.st[k], v);
        }
        self.acc += v * v;
        self.cnt += 1;
        if self.cnt == tick {
            out[self.t] += self.acc / tick as f64;
            self.t += 1;
            self.acc = 0.0;
            self.cnt = 0;
        }
    }
    fn end(&mut self, tick: usize, out: &mut [f64]) {
        if self.cnt > 0 && self.t < out.len() {
            out[self.t] += self.acc / tick as f64;
        }
    }
}

pub fn tick_of(rate: f64) -> usize {
    (round(rate / 2000.0) as usize).max(8)
}

/// The settings, in the order the description lists them.
#[derive(Clone, Copy, Debug)]
pub struct Params {
    pub target: f64, pub strength: f64, pub dead: f64, pub boost: f64, pub cut: f64, pub floor: f64, pub fall: f64, pub rise: f64, pub look: f64,
    pub ess_thr: f64, pub ess_depth: f64, pub ess_focus: f64, pub ess_quiet: f64, pub ess_look: f64, pub ess_att: f64, pub ess_hold: f64, pub ess_rel: f64,
    pub br_thr: f64, pub br_depth: f64, pub br_focus: f64, pub br_loud: f64, pub br_bright: f64, pub br_min: f64, pub br_look: f64, pub br_att: f64, pub br_hold: f64, pub br_rel: f64,
    pub voicing: f64, pub adapt: f64,
    pub ck_thr: f64, pub ck_around: f64, pub ck_depth: f64, pub ck_focus: f64, pub ck_hold: f64, pub ck_rel: f64,
    pub pp_centre: f64, pub pp_below: f64, pub pp_thr: f64, pub pp_loud: f64, pub pp_depth: f64, pub pp_hold: f64, pub pp_rel: f64,
    /// Ride, ess, breath, click, pop.
    pub on: [bool; 5],
}
pub const PARAMS: usize = 47;

impl Params {
    pub fn from_slice(v: &[f64]) -> Option<Params> {
        if v.len() < PARAMS || v[..PARAMS].iter().any(|x| !x.is_finite()) {
            return None;
        }
        Some(Params {
            target: v[0], strength: v[1], dead: v[2], boost: v[3], cut: v[4], floor: v[5], fall: v[6], rise: v[7], look: v[8],
            ess_thr: v[9], ess_depth: v[10], ess_focus: v[11], ess_quiet: v[12], ess_look: v[13], ess_att: v[14], ess_hold: v[15], ess_rel: v[16],
            br_thr: v[17], br_depth: v[18], br_focus: v[19], br_loud: v[20], br_bright: v[21], br_min: v[22], br_look: v[23], br_att: v[24], br_hold: v[25], br_rel: v[26],
            voicing: v[27], adapt: v[28],
            ck_thr: v[29], ck_around: v[30], ck_depth: v[31], ck_focus: v[32], ck_hold: v[33], ck_rel: v[34],
            pp_centre: v[35], pp_below: v[36], pp_thr: v[37], pp_loud: v[38], pp_depth: v[39], pp_hold: v[40], pp_rel: v[41],
            on: [v[42] != 0.0, v[43] != 0.0, v[44] != 0.0, v[45] != 0.0, v[46] != 0.0],
        })
    }
}

// ---- Loudness on tick energies. ----

fn block_energies(e: &[f64], cr: f64) -> Vec<f64> {
    let (w, h, n) = ((round(0.4 * cr) as usize).max(1), (round(0.1 * cr) as usize).max(1), e.len());
    let mut c = vec![0f64; n + 1];
    for i in 0..n {
        c[i + 1] = c[i] + e[i];
    }
    if n < w {
        return if n > 0 { vec![c[n] / n as f64] } else { Vec::new() };
    }
    let mut out = Vec::new();
    let mut s = 0;
    while s + w <= n {
        out.push((c[s + w] - c[s]) / w as f64);
        s += h;
    }
    out
}
fn gated(m: &[f64]) -> f64 {
    let (mut s, mut k) = (0.0, 0.0);
    for &v in m {
        if v > 0.0 && lu(v) > -70.0 {
            s += v;
            k += 1.0;
        }
    }
    if k == 0.0 {
        return f64::NEG_INFINITY;
    }
    let rel = lu(s / k) - 10.0;
    let (mut s2, mut k2) = (0.0, 0.0);
    for &v in m {
        if v > 0.0 && lu(v) > -70.0 && lu(v) > rel {
            s2 += v;
            k2 += 1.0;
        }
    }
    if k2 > 0.0 { lu(s2 / k2) } else { f64::NEG_INFINITY }
}
fn integrated(e: &[f64], cr: f64) -> f64 {
    gated(&block_energies(e, cr))
}
/// How far momentary loudness swings (its standard deviation, LU) over the blocks of the original
/// within 12 LU of its average: speech, not pauses.
fn swing(e: &[f64], orig: &[f64], cr: f64, i: f64) -> f64 {
    let (m, o) = (block_energies(e, cr), block_energies(orig, cr));
    let v: Vec<f64> = (0..m.len()).filter(|&k| m[k] > 0.0 && o[k] > 0.0 && lu(o[k]) > i - 12.0).map(|k| lu(m[k])).collect();
    if v.len() < 2 {
        return 0.0;
    }
    let mu = v.iter().sum::<f64>() / v.len() as f64;
    libm::sqrt(v.iter().map(|x| (x - mu) * (x - mu)).sum::<f64>() / (v.len() as f64 - 1.0))
}
fn momentary(e: &[f64], w: usize) -> Vec<f64> {
    let n = e.len();
    let mut c = vec![0f64; n + 1];
    for t in 0..n {
        c[t + 1] = c[t] + e[t];
    }
    (0..n)
        .map(|t| {
            let a = (t + 1).saturating_sub(w);
            let m = (c[t + 1] - c[a]) / (t + 1 - a) as f64;
            if m > 1e-12 { lu(m) } else { -120.0 }
        })
        .collect()
}
fn one_pole(x: &[f64], tau: f64) -> Vec<f64> {
    let c = 1.0 - libm::exp(-1.0 / if tau > 1e-6 { tau } else { 1e-6 });
    let mut s = x.first().copied().unwrap_or(0.0);
    x.iter()
        .map(|v| {
            s += (v - s) * c;
            s
        })
        .collect()
}

/// The leveler's settings, as `Params` holds them.
pub struct Leveling { pub target: f64, pub strength: f64, pub dead: f64, pub boost: f64, pub cut: f64, pub floor: f64, pub fall: f64, pub rise: f64, pub look: f64 }

/// The leveler's gain in dB per tick: `lt` is the momentary loudness it reads at each.
fn level_curve(nt: usize, cr: f64, average: f64, lt: impl Fn(usize) -> f64, p: &Leveling) -> Vec<f32> {
    let tgt = average + p.target;
    let ask: Vec<f64> = (0..nt)
        .map(|t| {
            let lt = lt(t);
            let x = p.strength * soft_dead(-(lt - tgt), p.dead);
            if x > 0.0 {
                let b = if p.boost > 0.0 { p.boost * libm::tanh(x / p.boost) } else { 0.0 };
                b * smooth((lt - (average - p.floor - 6.0)) / 6.0)
            } else {
                -p.cut * libm::tanh(-x / p.cut)
            }
        })
        .collect();
    let cd = 1.0 - libm::exp(-1.0 / t90(p.fall, cr, 3.89));
    let cu = 1.0 - libm::exp(-1.0 / t90(p.rise, cr, 3.89));
    let (mut s1, mut s2) = (ask[0], ask[0]);
    ask.iter()
        .map(|&g| {
            s1 += (g - s1) * if g < s1 { cd } else { cu };
            s2 += (s1 - s2) * if s1 < s2 { cd } else { cu };
            s2 as f32
        })
        .collect()
}

/// What the leveler ahead of the fitted rider reads (fitted.rs): the channel's gated loudness and
/// its momentary loudness at every tick, already `look` ahead of the audio.
pub struct Loudness {
    /// LUFS.
    pub average: f64,
    pub at: Vec<f32>,
}
/// Null for a channel with nothing to level.
pub fn loudness(l: &[f32], r: Option<&[f32]>, rate: f64, look: f64) -> Option<Loudness> {
    if l.is_empty() || !(rate >= 8_000.0) {
        return None;
    }
    let tick = tick_of(rate);
    let cr = rate / tick as f64;
    let nt = l.len().div_ceil(tick);
    let mut ek = vec![0f64; nt];
    for x in core::iter::once(l).chain(r) {
        let mut e = Energy::new(k_stages(rate));
        for &v in x {
            e.push(v as f64, tick, &mut ek);
        }
        e.end(tick, &mut ek);
    }
    let average = integrated(&ek, cr);
    if !average.is_finite() || average < SILENT_LUFS {
        return None;
    }
    let m = momentary(&ek, (round(0.4 * cr) as usize).max(1));
    let la = round(look * cr / 1000.0) as usize;
    Some(Loudness { average, at: (0..nt).map(|t| m[(t + la).min(nt - 1)] as f32).collect() })
}
/// The leveler's gain in dB, a value a tick, from what `loudness` read.
pub fn leveling(at: &[f32], average: f64, rate: f64, p: &Leveling) -> Vec<f32> {
    if at.is_empty() {
        return Vec::new();
    }
    level_curve(at.len(), rate / tick_of(rate) as f64, average, |t| at[t] as f64, p)
}

// ---- Cues (the preview's detect.js). ----

/// Voicing per tick, 0 to 1: normalised autocorrelation of 70 to 400 Hz, 32 ms windows every 5 ms.
fn voicing(mid: &[f32], sr: f64, tick: usize, nt: usize) -> Vec<f32> {
    let dec = (round(sr / 4000.0) as usize).max(1);
    let sr2 = sr / dec as f64;
    let c = lp(1200.0, sr, Q);
    let (mut m1, mut m2) = (Mem::default(), Mem::default());
    let n2 = mid.len() / dec;
    let mut x = vec![0f64; n2];
    for (i, &v) in mid.iter().enumerate() {
        let a = m1.step(&c, v as f64) as f32;
        let b = m2.step(&c, a as f64) as f32;
        if i % dec == 0 && i / dec < n2 {
            x[i / dec] = b as f64;
        }
    }
    let w = round(0.032 * sr2) as usize;
    let hop = (round(0.005 * sr2) as usize).max(1);
    let l_min = (round(sr2 / 400.0) as usize).max(2);
    let l_max = (round(sr2 / 70.0) as usize).max(l_min + 2);
    let mut out = vec![0f32; nt];
    if n2 < w + l_max {
        return out;
    }
    let nf = (n2 - w - l_max) / hop + 1;
    let mut cs = vec![0f64; n2 + 1];
    for i in 0..n2 {
        cs[i + 1] = cs[i] + x[i] * x[i];
    }
    let mut vf = vec![0f32; nf];
    let tc = |k: usize| ((k * hop) as f64 + (w + l_max) as f64 / 2.0) * dec as f64 / sr;
    for k in 0..nf {
        let s = k * hop;
        let e0 = cs[s + w] - cs[s];
        if e0 < 1e-12 {
            continue;
        }
        let mut best = 0.0;
        for lag in l_min..=l_max {
            let (a, b) = (&x[s..s + w], &x[s + lag..s + lag + w]);
            let mut acc = 0.0;
            for i in 0..w {
                acc += a[i] * b[i];
            }
            let e1 = cs[s + lag + w] - cs[s + lag];
            let r = acc / libm::sqrt(e0 * e1 + 1e-30);
            if r > best {
                best = r;
            }
        }
        vf[k] = if best > 1.0 { 1.0 } else { best as f32 };
    }
    let cr = sr / tick as f64;
    let mut k = 0;
    for t in 0..nt {
        let tt = (t as f64 + 0.5) / cr;
        while k + 1 < nf && tc(k + 1) <= tt {
            k += 1;
        }
        out[t] = if tt <= tc(0) {
            vf[0]
        } else if k + 1 >= nf {
            vf[nf - 1]
        } else {
            let u = clamp((tt - tc(k)) / (tc(k + 1) - tc(k)), 0.0, 1.0);
            (vf[k] as f64 + (vf[k + 1] as f64 - vf[k] as f64) * u) as f32
        };
    }
    out
}

/// Running median over speech (weights `w`): a decaying histogram, so it follows voice and mic.
fn run_median(r: &[f32], w: &[f32], cr: f64, adapt: f64) -> Vec<f32> {
    const B: usize = 240;
    let nt = r.len();
    let (lo, bw) = (-60.0, 0.5);
    let mut h = vec![0f64; B];
    let tau = if adapt * cr > 10.0 { adapt * cr } else { 10.0 };
    let bin = |v: f32| clamp(libm::floor((v as f64 - lo) / bw), 0.0, (B - 1) as f64) as usize;
    let mut tot = 0.0;
    for t in 0..nt.min(round(3.0 * cr) as usize) {
        if w[t] > 0.05 {
            h[bin(r[t])] += w[t] as f64;
            tot += w[t] as f64;
        }
    }
    let k = if tot > 0.0 { 0.5 * tau / tot } else { 0.0 };
    for v in h.iter_mut() {
        *v *= k;
    }
    tot *= k;
    let up = libm::exp(1.0 / tau);
    let (mut gain, mut med) = (1.0, -20.0);
    let step = (round(0.005 * cr) as usize).max(1);
    let mut out = vec![0f32; nt];
    for t in 0..nt {
        gain *= up;
        if w[t] > 0.05 {
            let wt = w[t] as f64 * gain;
            h[bin(r[t])] += wt;
            tot += wt;
        }
        if gain > 1e30 {
            for v in h.iter_mut() {
                *v /= gain;
            }
            tot /= gain;
            gain = 1.0;
        }
        if t % step == 0 && tot > 0.0 {
            let (mut acc, half, mut i) = (0.0, tot / 2.0, 0);
            while i < B {
                acc += h[i];
                if acc >= half {
                    break;
                }
                i += 1;
            }
            med = lo + (i as f64 + 0.5) * bw;
        }
        out[t] = med as f32;
    }
    out
}

/// The largest (or smallest) value over the trailing window of `w` ticks.
fn slide(x: &[f32], w: usize, max: bool) -> Vec<f32> {
    let n = x.len();
    let mut q = vec![0u32; n];
    let (mut head, mut tail) = (0usize, 0usize);
    let w = w.max(1);
    let mut out = vec![0f32; n];
    for t in 0..n {
        let v = x[t];
        while tail > head && (if max { x[q[tail - 1] as usize] <= v } else { x[q[tail - 1] as usize] >= v }) {
            tail -= 1;
        }
        q[tail] = t as u32;
        tail += 1;
        if q[head] as usize + w <= t {
            head += 1;
        }
        out[t] = x[q[head] as usize];
    }
    out
}
fn earlier(x: &[f32], la: usize) -> Vec<f32> {
    let n = x.len();
    (0..n).map(|t| x[(t + la).min(n - 1)]).collect()
}

fn t90(ms: f64, cr: f64, stages: f64) -> f64 {
    let v = ms / stages * cr / 1000.0;
    if v > 1e-3 { v } else { 1e-3 }
}

/// One dip: its weight read early by the lookahead, held, then attack and release. dB per tick.
fn shape_dip(n: &[f32], depth: f64, look: f64, hold: f64, att: f64, rel: f64, cr: f64) -> Vec<f32> {
    let la = round(look * cr / 1000.0) as usize;
    let hd = round(hold * cr / 1000.0) as usize;
    let mut g = earlier(n, la);
    if hd > 0 {
        g = slide(&g, hd + 1, true);
    }
    let ca = 1.0 - libm::exp(-1.0 / t90(att, cr, 2.2));
    let cr_ = 1.0 - libm::exp(-1.0 / t90(rel, cr, 2.2));
    let mut v = 0.0;
    g.iter()
        .map(|&x| {
            let d = -depth * x as f64;
            v += (d - v) * if d < v { ca } else { cr_ };
            // A tail under 0.005 dB is nothing: the dip is over, exactly.
            if v > -0.005 { 0.0 } else { v as f32 }
        })
        .collect()
}

/// The signal under `fc`, forward and backward: no phase shift, so a gain on it is a clean shelf.
fn zero_phase(x: &[f32], fc: f64, sr: f64) -> Vec<f32> {
    let c = lp(fc, sr, Q);
    let mut m = Mem::default();
    let mut y: Vec<f32> = x.iter().map(|&v| m.step(&c, v as f64) as f32).collect();
    m = Mem::default();
    for v in y.iter_mut().rev() {
        *v = m.step(&c, *v as f64) as f32;
    }
    y
}

/// The band energies with a sub band under `below` Hz, and their cross terms.
struct Sub { below: f64, s: Vec<f64>, m: Vec<f64>, sm: Vec<f64>, mh: Vec<f64>, sh: Vec<f64> }
/// The pop cue for one detector centre.
struct Pop { centre: f64, jump: Vec<f32>, level: Vec<f32> }

/// Everything about a channel that does not depend on the settings.
pub struct Prepared {
    pub rate: f64,
    pub n: usize,
    pub tick: usize,
    pub nt: usize,
    /// The channel's average: gated integrated loudness, LUFS.
    pub average: f64,
    pub peak: f64,
    ek: Vec<f64>,
    ek_lo: Vec<f64>,
    ek_hi: Vec<f64>,
    r: Vec<f32>,
    lv: Vec<f32>,
    vo: Vec<f32>,
    lrel: Vec<f32>,
    ctr: Vec<f32>,
    cx: Vec<f32>,
    cl: Vec<f32>,
    ckg: Vec<f32>,
    sub: Option<Sub>,
    pop: Option<Pop>,
}

/// What the settings made of a channel: each stage's curve in dB per tick, the net gain, the level
/// match, and the sub band wherever the pop dip acts on it.
pub struct Run {
    pub ride: Vec<f32>,
    pub ess: Vec<f32>,
    pub breath: Vec<f32>,
    pub click: Vec<f32>,
    pub pop: Vec<f32>,
    pub net: Vec<f32>,
    pub match_db: f64,
    pub peak: f64,
    /// Loudness swing before and after, LU.
    pub swing: [f64; 2],
    /// Share of time under any dip, then under each of the four.
    pub under: [f64; 5],
    /// The lowest and highest sample of each millisecond pair of ticks, before and after.
    pub shape: [Vec<f32>; 4],
    pub subs: Vec<SubPiece>,
}

/// A stretch of the sub band, from sample `at` of the song, per channel.
pub struct SubPiece {
    pub at: usize,
    pub l: Vec<f32>,
    pub r: Vec<f32>,
}

fn mid_of(l: &[f32], r: Option<&[f32]>) -> Vec<f32> {
    match r {
        None => l.to_vec(),
        Some(r) => (0..l.len()).map(|i| ((l[i] as f64 / 2.0) as f32 as f64 + r[i] as f64 / 2.0) as f32).collect(),
    }
}

/// Read a channel once. None when it is empty or nearly silent.
pub fn prepare(l: &[f32], r: Option<&[f32]>, rate: f64) -> Option<Prepared> {
    let n = l.len();
    if n == 0 || !(rate >= 8_000.0) {
        return None;
    }
    let tick = tick_of(rate);
    let cr = rate / tick as f64;
    let nt = n.div_ceil(tick);
    let zero = || vec![0f64; nt];
    let k = k_stages(rate);
    let split = lp(SPLIT_HZ, rate, Q);
    let (mut ek, mut ek_lo, mut ek_hi, mut peak) = (zero(), zero(), zero(), 0f64);
    for x in core::iter::once(l).chain(r) {
        let mut m = Mem::default();
        let (mut e, mut el, mut eh) = (Energy::new(k), Energy::new(k), Energy::new(k));
        for &v in x {
            let lo = m.step(&split, v as f64) as f32;
            e.push(v as f64, tick, &mut ek);
            el.push(lo as f64, tick, &mut ek_lo);
            eh.push((v - lo) as f64, tick, &mut ek_hi);
            let a = libm::fabsf(v) as f64;
            if a > peak {
                peak = a;
            }
        }
        e.end(tick, &mut ek);
        el.end(tick, &mut ek_lo);
        eh.end(tick, &mut ek_hi);
    }
    let average = integrated(&ek, cr);
    if !average.is_finite() || average < SILENT_LUFS {
        return None;
    }
    let mid = mid_of(l, r);
    let top = if 12_000.0 < 0.45 * rate { 12_000.0 } else { 0.45 * rate };
    let (mut elf, mut ehf, mut e1, mut e2, mut e3, mut ec) = (zero(), zero(), zero(), zero(), zero(), zero());
    {
        let mut f_lf = Energy::new([hp(80.0, rate, Q), lp(800.0, rate, Q)]);
        let mut f_hf = Energy::new([hp(3000.0, rate, Q1), hp(3000.0, rate, Q2), lp(top, rate, Q)]);
        let mut f1 = Energy::new([hp(800.0, rate, Q), lp(2500.0, rate, Q)]);
        let mut f2 = Energy::new([hp(2500.0, rate, Q), lp(5000.0, rate, Q)]);
        let mut f3 = Energy::new([hp(5000.0, rate, Q), lp(top, rate, Q)]);
        let mut fc = Energy::new([hp(1500.0, rate, Q1), hp(1500.0, rate, Q2)]);
        for &v in &mid {
            let v = v as f64;
            f_lf.push(v, tick, &mut elf);
            f_hf.push(v, tick, &mut ehf);
            f1.push(v, tick, &mut e1);
            f2.push(v, tick, &mut e2);
            f3.push(v, tick, &mut e3);
            fc.push(v, tick, &mut ec);
        }
        f_lf.end(tick, &mut elf);
        f_hf.end(tick, &mut ehf);
        f1.end(tick, &mut e1);
        f2.end(tick, &mut e2);
        f3.end(tick, &mut e3);
        fc.end(tick, &mut ec);
    }
    let ms = |v: f64| v * cr / 1000.0;
    let (lfs, hfs) = (one_pole(&elf, ms(8.0)), one_pole(&ehf, ms(5.0)));
    let bright: Vec<f32> = (0..nt).map(|t| db10((hfs[t] + 1e-10) / (lfs[t] + 1e-10)) as f32).collect();
    let eks = one_pole(&ek, ms(10.0));
    let level = |t: usize| if eks[t] > 1e-12 { lu(eks[t]) } else { -120.0 };
    let lv: Vec<f32> = (0..nt).map(|t| smooth((level(t) - (average - 36.0)) / 8.0) as f32).collect();
    let lrel: Vec<f32> = (0..nt).map(|t| (level(t) - average) as f32).collect();
    let vo = voicing(&mid, rate, tick, nt);
    let (s1, s2, s3) = (one_pole(&e1, ms(5.0)), one_pole(&e2, ms(5.0)), one_pole(&e3, ms(5.0)));
    let ctr: Vec<f32> = (0..nt).map(|t| ((1.6 * s1[t] + 3.6 * s2[t] + 7.5 * s3[t]) / (s1[t] + s2[t] + s3[t] + 1e-12)) as f32).collect();
    // Clicks: a 1.5 ms burst against the louder of the stretches 4 to 14 ms either side, and how
    // loud the stretches 7 to 30 ms either side are.
    let sums = |e: &[f64]| {
        let mut c = vec![0f64; nt + 1];
        for t in 0..nt {
            c[t + 1] = c[t] + e[t];
        }
        c
    };
    let (cc, ck) = (sums(&ec), sums(&ek));
    let mean = |q: &[f64], a: i64, b: i64| {
        let (a, b) = (a.max(0) as usize, b.clamp(0, nt as i64) as usize);
        if b > a { (q[b] - q[a]) / (b - a) as f64 } else { 0.0 }
    };
    let w = (round(0.0005 * cr) as i64).max(1);
    let a = (round(0.004 * cr) as i64).max(2);
    let b = (round(0.014 * cr) as i64).max(a + 4);
    let a2 = (round(0.007 * cr) as i64).max(3);
    let b2 = (round(0.030 * cr) as i64).max(a2 + 4);
    let bigger = |x: f64, y: f64| if x > y { x } else { y };
    let (mut cx, mut cl, mut clev) = (vec![0f32; nt], vec![0f32; nt], vec![0f32; nt]);
    for i in 0..nt {
        let t = i as i64;
        let e = mean(&cc, t - w, t + w + 1);
        let ctx = bigger(mean(&cc, t - b, t - a), mean(&cc, t + a + 1, t + b + 1));
        cx[i] = clamp(db10((e + 1e-12) / (ctx + 1e-12)), -10.0, 50.0) as f32;
        clev[i] = db10(e + 1e-14) as f32;
        cl[i] = (lu(bigger(mean(&ck, t - b2, t - a2), mean(&ck, t + a2 + 1, t + b2 + 1)) + 1e-14) - average) as f32;
    }
    let mut heard: Vec<f32> = (0..nt).step_by(2).filter(|&t| lv[t] > 0.5).map(|t| clev[t]).collect();
    heard.sort_by(|x, y| x.total_cmp(y));
    let own = if heard.is_empty() {
        -60.0
    } else {
        let i = 0.9 * (heard.len() - 1) as f64;
        let (a, b) = (libm::floor(i) as usize, libm::ceil(i) as usize);
        heard[a] as f64 + (heard[b] as f64 - heard[a] as f64) * (i - a as f64)
    };
    let ckg = clev.iter().map(|&v| smooth((v as f64 - (own - 50.0)) / 8.0 + 0.5) as f32).collect();
    Some(Prepared { rate, n, tick, nt, average, peak, ek, ek_lo, ek_hi, r: bright, lv, vo, lrel, ctr, cx, cl, ckg, sub: None, pop: None })
}

fn soft_dead(e: f64, w: f64) -> f64 {
    if w <= 0.0 {
        return e;
    }
    let a = libm::fabs(e);
    if a <= w {
        return 0.0;
    }
    let v = a - w;
    let v = if v < 1.0 { v * v / 2.0 } else { v - 0.5 };
    if e < 0.0 { -v } else { v }
}

/// The two band gains of the dips in dB at a tick (low, high), before the pop dip.
#[inline]
fn bands(ess: f64, breath: f64, click: f64, focus: &[f64; 3]) -> (f64, f64) {
    (ess * (1.0 - focus[0]) + breath * (1.0 - focus[1]) + click * (1.0 - focus[2]), ess + breath + click)
}

impl Prepared {
    pub fn cr(&self) -> f64 {
        self.rate / self.tick as f64
    }

    fn need_pop(&mut self, l: &[f32], r: Option<&[f32]>, centre: f64) {
        if self.pop.as_ref().is_some_and(|p| p.centre == centre) {
            return;
        }
        let (rate, tick, nt, cr) = (self.rate, self.tick, self.nt, self.cr());
        let mid = mid_of(l, r);
        let root3 = libm::sqrt(3.0);
        let f1 = centre / root3;
        let f2 = if centre * root3 < 0.4 * rate { centre * root3 } else { 0.4 * rate };
        let from = if 1.5 * f2 > 100.0 { 1.5 * f2 } else { 100.0 };
        let (mut es, mut ev) = (vec![0f64; nt], vec![0f64; nt]);
        let mut a = Energy::new([hp(f1, rate, Q1), hp(f1, rate, Q2), lp(f2, rate, Q1), lp(f2, rate, Q2)]);
        let mut b = Energy::new([hp(from, rate, Q), lp(1000.0, rate, Q)]);
        for &v in &mid {
            a.push(v as f64, tick, &mut es);
            b.push(v as f64, tick, &mut ev);
        }
        a.end(tick, &mut es);
        b.end(tick, &mut ev);
        let (s, v) = (one_pole(&es, 8.0 * cr / 1000.0), one_pole(&ev, 8.0 * cr / 1000.0));
        let pv: Vec<f32> = (0..nt).map(|t| db10((s[t] + 1e-12) / (v[t] + 1e-12)) as f32).collect();
        let lo: Vec<f32> = (0..nt).map(|t| (db10(s[t] + 1e-12) + 60.0) as f32).collect();
        let (pm, em) = (run_median(&pv, &self.lv, cr, 10.0), run_median(&lo, &self.lv, cr, 10.0));
        let jump = (0..nt)
            .map(|t| {
                let (x, y) = (pv[t] - pm[t], lo[t] - em[t]);
                if x < y { x } else { y }
            })
            .collect();
        let level = (0..nt).map(|t| (lo[t] as f64 - 60.0 - (self.average + 0.691)) as f32).collect();
        self.pop = Some(Pop { centre, jump, level });
    }

    fn need_sub(&mut self, l: &[f32], r: Option<&[f32]>, below: f64) {
        if self.sub.as_ref().is_some_and(|s| s.below == below) {
            return;
        }
        let (tick, nt) = (self.tick, self.nt);
        let k = k_stages(self.rate);
        let split = lp(SPLIT_HZ, self.rate, Q);
        let zero = || vec![0f64; nt];
        let (mut s, mut m, mut xs) = (zero(), zero(), zero());
        for x in core::iter::once(l).chain(r) {
            let sub = zero_phase(x, below, self.rate);
            let mut z = Mem::default();
            let (mut a, mut b, mut c) = (Energy::new(k), Energy::new(k), Energy::new(k));
            for i in 0..x.len() {
                let lo = z.step(&split, x[i] as f64) as f32;
                a.push(sub[i] as f64, tick, &mut s);
                b.push((lo - sub[i]) as f64, tick, &mut m);
                c.push((x[i] - sub[i]) as f64, tick, &mut xs);
            }
            a.end(tick, &mut s);
            b.end(tick, &mut m);
            c.end(tick, &mut xs);
        }
        let sm: Vec<f64> = (0..nt).map(|t| (self.ek_lo[t] - s[t] - m[t]) / 2.0).collect();
        let mh: Vec<f64> = (0..nt).map(|t| (xs[t] - m[t] - self.ek_hi[t]) / 2.0).collect();
        let sh: Vec<f64> = (0..nt).map(|t| (self.ek[t] - s[t] - m[t] - self.ek_hi[t]) / 2.0 - sm[t] - mh[t]).collect();
        self.sub = Some(Sub { below, s, m, sm, mh, sh });
    }

    /// Run the stages with these settings over the channel it was prepared from.
    pub fn run(&mut self, l: &[f32], r: Option<&[f32]>, p: &Params) -> Run {
        let (nt, cr) = (self.nt, self.cr());
        let flat = || vec![0f32; nt];
        let [on_ride, on_ess, on_br, on_ck, on_pp] = p.on;
        let on_pp = on_pp && p.pp_depth > 0.0;
        let (mut ess, mut breath) = (flat(), flat());
        if on_ess || on_br {
            let normal = run_median(&self.r, &self.lv, cr, p.adapt);
            let soft = |x: f64, thr: f64, knee: f64| smooth((x - thr) / knee + 0.5);
            let (mut we, mut wb) = (flat(), flat());
            for t in 0..nt {
                let x = (self.r[t] as f64) - normal[t] as f64;
                let uf = 1.0 - 0.65 * p.voicing * soft(self.vo[t] as f64, 0.5, 0.3);
                let lev = self.lrel[t] as f64;
                we[t] = (soft(x, p.ess_thr, 10.0) * uf * soft(lev, p.ess_quiet, 6.0)) as f32;
                wb[t] = (soft(x, p.br_thr, 8.0) * uf * soft(-lev, -p.br_loud, 6.0) * soft(lev, -50.0, 8.0) * soft(-(self.ctr[t] as f64), -p.br_bright, 1.5)) as f32;
            }
            // Noise shorter than Shortest is not a breath: the smallest weight around each tick.
            let w = (round(if p.br_min * cr / 1000.0 > 1.0 { p.br_min * cr / 1000.0 } else { 1.0 }) as usize).max(1);
            let wb = earlier(&slide(&wb, w, false), round(w as f64 / 2.0) as usize);
            // Where both apply, ess wins, also while the ess dip itself is switched off.
            let wb: Vec<f32> = (0..nt).map(|t| (wb[t] as f64 * (1.0 - we[t] as f64)) as f32).collect();
            if on_ess {
                ess = shape_dip(&we, p.ess_depth, p.ess_look + DET_COMP_MS, p.ess_hold, p.ess_att, p.ess_rel, cr);
            }
            if on_br {
                breath = shape_dip(&wb, p.br_depth, p.br_look + DET_COMP_MS, p.br_hold, p.br_att, p.br_rel, cr);
            }
        }
        let click = if on_ck {
            let w: Vec<f32> = (0..nt).map(|t| (smooth((self.cx[t] as f64 - p.ck_thr) / 8.0 + 0.5) * self.ckg[t] as f64 * smooth((p.ck_around - self.cl[t] as f64) / 6.0 + 0.5)) as f32).collect();
            shape_dip(&w, p.ck_depth, 2.5, p.ck_hold, 0.3, p.ck_rel, cr)
        } else {
            flat()
        };
        let mut pop = flat();
        if on_pp {
            self.need_pop(l, r, p.pp_centre);
            self.need_sub(l, r, p.pp_below);
            let pb = self.pop.as_ref().unwrap();
            let w: Vec<f32> = (0..nt).map(|t| (smooth((pb.jump[t] as f64 - p.pp_thr) / 8.0 + 0.5) * smooth((pb.level[t] as f64 - p.pp_loud) / 6.0 + 0.5)) as f32).collect();
            pop = shape_dip(&w, p.pp_depth, 18.0, p.pp_hold, 4.0, p.pp_rel, cr);
        }
        let focus = [p.ess_focus, p.br_focus, p.ck_focus];
        // The dipped signal's loudness, band by band with the cross terms: what the ride reads.
        let mut ed = vec![0f64; nt];
        for t in 0..nt {
            let (tl, th) = bands(ess[t] as f64, breath[t] as f64, click[t] as f64, &focus);
            let (gl, gh) = (lin(tl), lin(th));
            let e = match (&self.sub, on_pp) {
                (Some(b), true) => {
                    let gs = lin(tl + pop[t] as f64);
                    b.s[t] * gs * gs + b.m[t] * gl * gl + self.ek_hi[t] * gh * gh + 2.0 * (b.sm[t] * gs * gl + b.sh[t] * gs * gh + b.mh[t] * gl * gh)
                }
                _ => self.ek_lo[t] * gl * gl + self.ek_hi[t] * gh * gh + (self.ek[t] - self.ek_lo[t] - self.ek_hi[t]) * gl * gh,
            };
            ed[t] = if e > 0.0 { e } else { 0.0 };
        }
        let ride = if on_ride { self.level(&ed, p) } else { flat() };
        // Net gain: the ride, and the dips as the full-band gain that changes the loudness as much,
        // its energies over `NET_MS` around the tick: tick by tick the ratio is as noisy as the
        // sound, and the lane would hold hundreds of points a second that no hand could edit.
        let around = |e: &[f64]| -> Vec<f64> {
            let mut c = vec![0f64; nt + 1];
            for t in 0..nt {
                c[t + 1] = c[t] + e[t];
            }
            let h = round(NET_MS * cr / 2000.0) as usize;
            (0..nt).map(|t| {
                let (a, b) = (t.saturating_sub(h), (t + h + 1).min(nt));
                (c[b] - c[a]) / (b - a) as f64
            }).collect()
        };
        let (ew, dw) = (around(&self.ek), around(&ed));
        let net = (0..nt)
            .map(|t| {
                let any = ess[t] != 0.0 || breath[t] != 0.0 || click[t] != 0.0 || pop[t] != 0.0;
                let d = if any && ew[t] > 1e-12 && dw[t] > 0.0 { clamp(db10(dw[t] / ew[t]), -48.0, 0.0) } else { 0.0 };
                (ride[t] as f64 + d) as f32
            })
            .collect();
        let subs = if on_pp { sub_pieces(l, r, &pop, p.pp_below, self.rate, self.tick) } else { Vec::new() };
        let mut out = Run { ride, ess, breath, click, pop, net, match_db: 0.0, peak: 0.0, swing: [0.0; 2], under: [0.0; 5], shape: [Vec::new(), Vec::new(), Vec::new(), Vec::new()], subs };
        self.measure(l, r, &focus, None, &mut out);
        out
    }

    /// The ride (the preview's levelCurve): momentary loudness ahead of the audio against the
    /// target, eased past the dead zone, soft-limited, then two smoothing stages.
    fn level(&self, ed: &[f64], p: &Params) -> Vec<f32> {
        let (nt, cr) = (self.nt, self.cr());
        let m = momentary(ed, (round(0.4 * cr) as usize).max(1));
        let la = round(p.look * cr / 1000.0) as usize;
        let set = Leveling { target: p.target, strength: p.strength, dead: p.dead, boost: p.boost, cut: p.cut, floor: p.floor, fall: p.fall, rise: p.rise, look: p.look };
        level_curve(nt, cr, self.average, |t| m[(t + la).min(nt - 1)], &set)
    }

    /// Apply the curves to the channel as the chain will and measure it: the level match with its
    /// peak guard (unless `kept`: a lane being read keeps the match it was written with), the
    /// peak, the swing, the time under a dip and the waveforms.
    fn measure(&self, l: &[f32], r: Option<&[f32]>, focus: &[f64; 3], kept: Option<f64>, x: &mut Run) {
        let (tick, nt, cr) = (self.tick, self.nt, self.cr());
        let table = Table::new(self.rate, &[&x.ride, &x.ess, &x.breath, &x.click, &x.pop], focus, None, 0.0, core::mem::take(&mut x.subs));
        let k = k_stages(self.rate);
        let split = lp(SPLIT_HZ, self.rate, Q);
        let step = 2 * tick;
        let nb = self.n.div_ceil(step);
        let mut sh = [vec![0f32; nb], vec![0f32; nb], vec![0f32; nb], vec![0f32; nb]];
        let mut e = vec![0f64; nt];
        let mut peak = 0f64;
        for (c, ch) in core::iter::once(l).chain(r).enumerate() {
            let mut z = Mem::default();
            let mut en = Energy::new(k);
            let mut cur = Cursor::default();
            for i in 0..ch.len() {
                let lo = z.step(&split, ch[i] as f64) as f32;
                let y = table.sample(i as i64, lo, ch[i], c, &mut cur);
                en.push(y as f64, tick, &mut e);
                let a = libm::fabsf(y) as f64;
                if a > peak {
                    peak = a;
                }
                let b = i / step;
                if ch[i] < sh[0][b] { sh[0][b] = ch[i]; }
                if ch[i] > sh[1][b] { sh[1][b] = ch[i]; }
                if y < sh[2][b] { sh[2][b] = y; }
                if y > sh[3][b] { sh[3][b] = y; }
            }
            en.end(tick, &mut e);
        }
        x.subs = table.subs;
        let after = integrated(&e, cr);
        let mut m = if after.is_finite() { self.average - after } else { 0.0 };
        if libm::fabs(m) < 1e-9 {
            m = 0.0;
        }
        if peak * lin(m) > GUARD {
            m = 20.0 * libm::log10(GUARD / peak);
        }
        if let Some(v) = kept {
            m = v;
        }
        x.match_db = m;
        let g = lin(m);
        x.peak = peak * g;
        for v in sh[2].iter_mut() { *v = (*v as f64 * g) as f32; }
        for v in sh[3].iter_mut() { *v = (*v as f64 * g) as f32; }
        x.shape = sh;
        x.swing = [swing(&self.ek, &self.ek, cr, self.average), swing(&e, &self.ek, cr, self.average)];
        let mut n = [0usize; 5];
        for t in 0..nt {
            let d = [x.ess[t] < -0.5, x.breath[t] < -0.5, x.click[t] < -0.5, x.pop[t] < -0.5];
            if d.iter().any(|&b| b) {
                n[0] += 1;
            }
            for (i, &b) in d.iter().enumerate() {
                if b {
                    n[i + 1] += 1;
                }
            }
        }
        for i in 0..5 {
            x.under[i] = n[i] as f64 / nt as f64;
        }
    }

    /// Play curves that were written before over the channel as it is now (Read, when the input
    /// has changed since): the five stages and the net gain as given, the match as it was.
    pub fn replay(&self, l: &[f32], r: Option<&[f32]>, curves: [Vec<f32>; 6], p: &Params, match_db: f64) -> Run {
        let [ride, ess, breath, click, pop, net] = curves;
        let subs = if pop.iter().any(|&v| v != 0.0) { sub_pieces(l, r, &pop, p.pp_below, self.rate, self.tick) } else { Vec::new() };
        let mut out = Run { ride, ess, breath, click, pop, net, match_db, peak: 0.0, swing: [0.0; 2], under: [0.0; 5], shape: [Vec::new(), Vec::new(), Vec::new(), Vec::new()], subs };
        self.measure(l, r, &[p.ess_focus, p.br_focus, p.ck_focus], Some(match_db), &mut out);
        out
    }
}

/// The sub band wherever the pop dip acts, a tick wider on each side for the interpolation.
fn sub_pieces(l: &[f32], r: Option<&[f32]>, pop: &[f32], below: f64, rate: f64, tick: usize) -> Vec<SubPiece> {
    let mut spans: Vec<(usize, usize)> = Vec::new();
    for (t, &v) in pop.iter().enumerate() {
        if v == 0.0 {
            continue;
        }
        let (a, b) = (t.saturating_sub(1) * tick, ((t + 2) * tick).min(l.len()));
        match spans.last_mut() {
            Some(s) if a <= s.1 => s.1 = b,
            _ => spans.push((a, b)),
        }
    }
    if spans.is_empty() {
        return Vec::new();
    }
    let sl = zero_phase(l, below, rate);
    let sr = r.map(|r| zero_phase(r, below, rate));
    spans.iter().filter(|s| s.1 > s.0).map(|&(a, b)| SubPiece { at: a, l: sl[a..b].to_vec(), r: sr.as_ref().map_or(Vec::new(), |x| x[a..b].to_vec()) }).collect()
}

/// The gains the chain applies, one per tick and band, with the sub band's own where a pop is.
pub struct Table {
    tick: usize,
    lo: Vec<f32>,
    hi: Vec<f32>,
    /// The sub band's gain less the low band's (0 where no pop dip acts).
    su: Vec<f32>,
    pub subs: Vec<SubPiece>,
    rate: f64,
}

#[derive(Clone, Copy, Default)]
pub struct Cursor(usize);

impl Table {
    /// `lanes`: ride, ess, breath, click and pop in dB per tick. `edit`: what the net gain lane
    /// adds to every band (the lane less the lane as written). `match_db`: the level match.
    pub fn new(rate: f64, lanes: &[&[f32]; 5], focus: &[f64; 3], edit: Option<&[f32]>, match_db: f64, subs: Vec<SubPiece>) -> Table {
        let n = lanes[0].len();
        let (mut lo, mut hi, mut su) = (vec![1f32; n], vec![1f32; n], vec![0f32; n]);
        for t in 0..n {
            let base = lanes[0][t] as f64 + edit.map_or(0.0, |e| e[t] as f64) + match_db;
            let (tl, th) = bands(lanes[1][t] as f64, lanes[2][t] as f64, lanes[3][t] as f64, focus);
            let gl = lin(base + tl);
            lo[t] = gl as f32;
            hi[t] = lin(base + th) as f32;
            if lanes[4][t] != 0.0 {
                su[t] = (gl * (lin(lanes[4][t] as f64) - 1.0)) as f32;
            }
        }
        Table { tick: tick_of(rate), lo, hi, su, subs, rate }
    }

    /// One sample of channel `c` at song position `at`, from its low band and itself. Gains sit
    /// at the ticks' centres, with a straight line between them.
    #[inline]
    fn sample(&self, at: i64, lo: f32, x: f32, c: usize, cur: &mut Cursor) -> f32 {
        let n = self.lo.len() as i64;
        if n == 0 {
            return x;
        }
        let u = (at as f64 + 0.5) / self.tick as f64 - 0.5;
        let k = libm::floor(u);
        let f = u - k;
        let k = k as i64;
        let (a, b) = (k.clamp(0, n - 1) as usize, (k + 1).clamp(0, n - 1) as usize);
        let at2 = |v: &[f32]| v[a] as f64 + (v[b] as f64 - v[a] as f64) * f;
        let (gl, gh) = (at2(&self.lo), at2(&self.hi));
        let mut y = lo as f64 * (gl - gh) + x as f64 * gh;
        if (self.su[a] != 0.0 || self.su[b] != 0.0) && at >= 0 {
            let at = at as usize;
            if cur.0 >= self.subs.len() || self.subs[cur.0].at > at {
                cur.0 = 0;
            }
            while cur.0 + 1 < self.subs.len() && self.subs[cur.0 + 1].at <= at {
                cur.0 += 1;
            }
            if let Some(s) = self.subs.get(cur.0) {
                let v = if c == 1 && !s.r.is_empty() { &s.r } else { &s.l };
                if at >= s.at && at - s.at < v.len() {
                    y += v[at - s.at] as f64 * at2(&self.su);
                }
            }
        }
        y as f32
    }
}

/// Smart-rider in a live chain: the split's memory, and the table it plays. A new table (or none,
/// when bypassed) glides in, so a change while playing never steps.
pub struct Slot {
    split: Bq,
    z: [Mem; 2],
    now: Option<alloc::rc::Rc<Table>>,
    was: Option<alloc::rc::Rc<Table>>,
    left: usize,
    ramp: usize,
    ran: bool,
    cur: [Cursor; 4],
}

impl Slot {
    pub fn new(rate: f64, ramp: usize) -> Slot {
        Slot { split: lp(SPLIT_HZ, rate, Q), z: [Mem::default(); 2], now: None, was: None, left: 0, ramp: ramp.max(1), ran: false, cur: [Cursor::default(); 4] }
    }
    pub fn set(&mut self, t: Option<alloc::rc::Rc<Table>>) {
        let same = match (&self.now, &t) {
            (None, None) => true,
            (Some(a), Some(b)) => alloc::rc::Rc::ptr_eq(a, b),
            _ => false,
        };
        if same {
            return;
        }
        let old = core::mem::replace(&mut self.now, t);
        if self.ran {
            self.was = old;
            self.left = self.ramp;
        }
    }
    pub fn reset(&mut self) {
        self.z = [Mem::default(); 2];
        self.was = None;
        self.left = 0;
        self.ran = false;
    }
    /// Run over a block whose first sample is the song's sample `at`.
    pub fn process(&mut self, at: i64, l: &mut [f32], r: Option<&mut [f32]>) {
        self.ran = true;
        let left = self.left;
        for (c, ch) in core::iter::once(l).chain(r).enumerate() {
            for i in 0..ch.len() {
                let x = ch[i];
                // The split runs whatever plays, so switching on never starts from a cold filter.
                let lo = self.z[c].step(&self.split, x as f64) as f32;
                let p = at + i as i64;
                let one = |t: &Option<alloc::rc::Rc<Table>>, cur: &mut Cursor| t.as_ref().map_or(x, |t| t.sample(p, lo, x, c, cur));
                let y = one(&self.now, &mut self.cur[c]);
                ch[i] = if i < left {
                    let w = (left - i) as f64 / self.ramp as f64;
                    let o = one(&self.was, &mut self.cur[c + 2]);
                    (y as f64 + (o as f64 - y as f64) * w) as f32
                } else {
                    y
                };
            }
            self.left = left.saturating_sub(ch.len());
        }
        if self.left == 0 {
            // Freeing here is fine: this runs on the page and in the mix worker, never in the worklet.
            self.was = None;
        }
    }
    pub fn rate_of(&self) -> f64 {
        self.now.as_ref().map_or(0.0, |t| t.rate)
    }
}

/// The curve as breakpoints: a point stays where the curve leaves the straight line between its
/// neighbours by more than `tol` dB, and points are never closer than `gap` ticks. Tick indices.
pub fn thin(v: &[f32], tol: f64, gap: usize) -> Vec<usize> {
    let n = v.len();
    if n == 0 {
        return Vec::new();
    }
    let mut keep = vec![0usize];
    let gap = gap.max(1);
    // Grow each line while one slope still passes every value on the way within `tol`.
    let mut a = 0usize;
    let (mut lo, mut hi) = (f64::NEG_INFINITY, f64::INFINITY);
    let mut i = 1;
    while i < n {
        let d = (i - a) as f64;
        let y = v[i] as f64 - v[a] as f64;
        let s = y / d;
        if s < lo || s > hi {
            // Not with this one: the line ends a tick before.
            let e = (i - 1).max(a + gap).min(n - 1);
            keep.push(e);
            a = e;
            lo = f64::NEG_INFINITY;
            hi = f64::INFINITY;
            i = a + 1;
            continue;
        }
        let (l1, h1) = ((y - tol) / d, (y + tol) / d);
        if l1 > lo { lo = l1; }
        if h1 < hi { hi = h1; }
        i += 1;
    }
    if *keep.last().unwrap() != n - 1 {
        keep.push(n - 1);
    }
    keep
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec::Vec as V;

    fn defaults() -> Params {
        Params::from_slice(&[
            -1.4, 0.68, 1.9, 9.0, 10.5, 24.0, 120.0, 700.0, 150.0,
            16.0, 11.0, 0.85, -20.0, 20.0, 2.0, 40.0, 120.0,
            5.0, 10.0, 0.3, -12.0, 4.6, 100.0, 40.0, 25.0, 60.0, 150.0,
            1.0, 8.0,
            9.5, -2.0, 24.0, 0.25, 10.5, 48.0,
            100.0, 220.0, 9.0, -30.0, 12.0, 20.0, 80.0,
            1.0, 1.0, 1.0, 1.0, 1.0,
        ]).unwrap()
    }
    /// A voice: 4 s of a 150 Hz buzz, quieter in the second half, an "s" at 1.5 s, a click at 2.6 s
    /// in a gap and a thump at 3.2 s.
    fn voice(rate: f64) -> V<f32> {
        let n = (4.0 * rate) as usize;
        let mut seed = 7u32;
        let mut hp1 = Mem::default();
        let c = hp(5000.0, rate, Q);
        (0..n).map(|i| {
            let t = i as f64 / rate;
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            let noise = hp1.step(&c, (seed >> 8) as f64 / 8388608.0 - 1.0);
            if (1.5..1.62).contains(&t) { return (0.25 * noise) as f32; }
            if (2.6 - 0.0007..2.6 + 0.0007).contains(&t) { return (0.3 * libm::sin(2.0 * PI * 4000.0 * t)) as f32; }
            if (2.5..2.7).contains(&t) { return 0.0; }
            let a = if t < 2.0 { 0.3 } else { 0.08 };
            let mut v = 0.0;
            for h in 1..12 { v += libm::sin(2.0 * PI * 150.0 * h as f64 * t) / h as f64; }
            if (3.2..3.24).contains(&t) { v += 9.0 * libm::sin(2.0 * PI * 90.0 * (t - 3.2)); }
            (a * v) as f32
        }).collect()
    }

    #[test]
    fn it_finds_each_event_rides_and_matches_the_loudness_at_both_rates() {
        for rate in [44_100.0, 48_000.0] {
            let x = voice(rate);
            let mut p = prepare(&x, None, rate).unwrap();
            let r = p.run(&x, None, &defaults());
            let cr = p.cr();
            let deepest = |v: &[f32], a: f64, b: f64| v[(a * cr) as usize..(b * cr) as usize].iter().fold(0f32, |m, &x| if x < m { x } else { m });
            assert!(deepest(&r.ess, 1.5, 1.62) < -8.0, "ess {}", deepest(&r.ess, 1.5, 1.62));
            assert!(deepest(&r.ess, 0.5, 1.2) > -0.5);
            assert!(deepest(&r.click, 2.59, 2.61) < -15.0, "click {}", deepest(&r.click, 2.59, 2.61));
            assert!(deepest(&r.pop, 3.19, 3.26) < -6.0, "pop {}", deepest(&r.pop, 3.19, 3.26));
            // Quiet comes up, loud goes down.
            assert!(r.ride[(1.0 * cr) as usize] < 0.0 && r.ride[(3.8 * cr) as usize] > 1.0);
            assert!(r.swing[1] < r.swing[0]);
            assert!(r.peak <= GUARD + 1e-9);
        }
    }

    #[test]
    fn all_stages_off_is_the_input_bit_for_bit() {
        let x = voice(48_000.0);
        let mut p = prepare(&x, None, 48_000.0).unwrap();
        let mut q = defaults();
        q.on = [false; 5];
        let r = p.run(&x, None, &q);
        assert_eq!(r.match_db, 0.0);
        let t = Table::new(48_000.0, &[&r.ride, &r.ess, &r.breath, &r.click, &r.pop], &[0.85, 0.3, 0.25], None, r.match_db, r.subs);
        let mut s = Slot::new(48_000.0, 480);
        s.set(Some(alloc::rc::Rc::new(t)));
        let mut y = x.clone();
        s.process(0, &mut y, None);
        assert!(x.iter().zip(&y).all(|(a, b)| a.to_bits() == b.to_bits()));
    }

    #[test]
    fn blocks_of_any_size_play_the_same_bits_and_a_new_table_glides() {
        let x = voice(48_000.0);
        let mut p = prepare(&x, None, 48_000.0).unwrap();
        let q = defaults();
        let r = p.run(&x, None, &q);
        let t = alloc::rc::Rc::new(Table::new(48_000.0, &[&r.ride, &r.ess, &r.breath, &r.click, &r.pop], &[0.85, 0.3, 0.25], None, r.match_db, r.subs));
        let play = |sizes: usize| {
            let mut s = Slot::new(48_000.0, 480);
            s.set(Some(t.clone()));
            let mut y = x.clone();
            let mut a = 0;
            while a < y.len() {
                let b = (a + sizes).min(y.len());
                s.process(a as i64, &mut y[a..b], None);
                a = b;
            }
            y
        };
        assert_eq!(play(128), play(100_000));
        let mut s = Slot::new(48_000.0, 480);
        s.set(Some(t));
        let mut y = x.clone();
        s.process(0, &mut y[..48_000], None);
        s.set(None);
        s.process(48_000, &mut y[48_000..], None);
        let step = |v: &[f32]| (47_990..48_600).map(|i| (v[i] - v[i - 1]).abs()).fold(0f32, f32::max);
        assert!(step(&y) < 1.2 * step(&x));
        assert_eq!(y[48_480..], x[48_480..]);
    }

    #[test]
    fn thinning_stays_within_its_tolerance() {
        let v: V<f32> = (0..4000).map(|i| (6.0 * libm::sin(i as f64 / 90.0) - if (1000..1040).contains(&i) { 12.0 } else { 0.0 }) as f32).collect();
        let k = thin(&v, 0.25, 2);
        assert!(k.len() < 400);
        for w in k.windows(2) {
            assert!(w[1] - w[0] >= 2 || w[1] == v.len() - 1);
            for i in w[0]..=w[1] {
                let f = (i - w[0]) as f64 / (w[1] - w[0]) as f64;
                let y = v[w[0]] as f64 + (v[w[1]] as f64 - v[w[0]] as f64) * f;
                assert!((y - v[i] as f64).abs() < 0.3 || (w[1] - w[0]) <= 2, "{} {}", i, (y - v[i] as f64).abs());
            }
        }
    }
}
