//! The fitted Smart-rider (docs/spec/modules/smart-rider.md, "The fitted rider"): a line-by-line
//! port of the owner's Vocal-Rider engine (reference/fitted-rider: vr-core.js, vr3-engine.js,
//! vr-render.js, rider-core.js, rider-pipe.js).
//!
//! The Leveler comes first: smart.rs's loudness ride, at the strength of its dial. What it gives is
//! brought to -23 LUFS, split bin by bin into a tonal and a noise part every 5 ms, and 67 features
//! of each frame go through 400 trees fitted to the owner's own gain decisions. What comes out is
//! how many dB to take down in that frame; Depth and Threshold turn that into the gain curve.
//!
//! Values are held in 32 bits exactly where the original holds them in a Float32Array, sums run in
//! its order and powers and logarithms are V8's (`jsmath`), so the same input gives the same dips.
#![allow(clippy::too_many_arguments, clippy::needless_range_loop)]
extern crate alloc;
use crate::jsmath::{exp, log, log10, pow, round};
use crate::smart;
use alloc::vec;
use alloc::vec::Vec;

const TAU: f64 = 2.0 * core::f64::consts::PI;
const PI: f64 = core::f64::consts::PI;
/// Everything is analysed at this rate.
pub const SR: usize = 48_000;
const FS: f64 = SR as f64;
/// One frame every 5 ms.
pub const HOP: usize = 240;
/// What every channel is levelled to first, LUFS.
pub const TARGET: f64 = -23.0;
pub const FEATURES: usize = 67;
const NG: usize = 9;
const NB: usize = 25;
/// Samples per value of the gain curves (6 kHz).
pub const D: usize = 8;

fn min(a: f64, b: f64) -> f64 {
    if b < a { b } else { a }
}
fn max(a: f64, b: f64) -> f64 {
    if b > a { b } else { a }
}
fn clamp(x: f64, a: f64, b: f64) -> f64 {
    if x < a { a } else if x > b { b } else { x }
}
fn from_db(d: f64) -> f64 {
    exp(d * core::f64::consts::LN_10 / 20.0)
}
fn amp_db(a: f64) -> f64 {
    20.0 * log10(if a > 1e-10 { a } else { 1e-10 })
}
fn dbp(p: f64) -> f64 {
    10.0 * log10(p + 1e-14)
}
fn lufs_of(ms: f64) -> f64 {
    if ms > 0.0 { -0.691 + 10.0 * log10(ms) } else { -120.0 }
}
fn sorted(v: &[f64]) -> Vec<f64> {
    let mut s = v.to_vec();
    s.sort_unstable_by(|a, b| a.total_cmp(b));
    s
}

// ---- vr-core.js: FFT, spectra, filters, loudness. ----

struct Fft {
    n: usize,
    rev: Vec<u32>,
    cos: Vec<f64>,
    sin: Vec<f64>,
    re: Vec<f64>,
    im: Vec<f64>,
}

impl Fft {
    fn new(n: usize) -> Fft {
        let bits = n.trailing_zeros();
        let rev = (0..n as u32).map(|i| i.reverse_bits() >> (32 - bits)).collect();
        let at = |i: usize| TAU * i as f64 / n as f64;
        Fft { n, rev, cos: (0..n / 2).map(|i| libm::cos(at(i))).collect(), sin: (0..n / 2).map(|i| -libm::sin(at(i))).collect(), re: vec![0.0; n], im: vec![0.0; n] }
    }
    fn run(&mut self) {
        let n = self.n;
        let (re, im) = (&mut self.re[..n], &mut self.im[..n]);
        for i in 0..n {
            let j = self.rev[i] as usize;
            if j > i {
                re.swap(i, j);
                im.swap(i, j);
            }
        }
        let mut size = 2;
        while size <= n {
            let (half, step) = (size >> 1, n / size);
            let mut i = 0;
            while i < n {
                let mut k = 0;
                for a in i..i + half {
                    let b = a + half;
                    let (wr, wi) = (self.cos[k], self.sin[k]);
                    let tr = re[b] * wr - im[b] * wi;
                    let ti = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - tr;
                    im[b] = im[a] - ti;
                    re[a] += tr;
                    im[a] += ti;
                    k += step;
                }
                i += size;
            }
            size <<= 1;
        }
    }
}

fn hann(n: usize) -> Vec<f64> {
    (0..n).map(|i| 0.5 - 0.5 * libm::cos(TAU * i as f64 / n as f64)).collect()
}

#[derive(Clone, Copy, Default)]
pub struct Bq {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
}
#[derive(Clone, Copy, Default)]
struct Mem {
    z1: f64,
    z2: f64,
}
impl Mem {
    #[inline]
    fn step(&mut self, c: &Bq, v: f64) -> f64 {
        let o = c.b0 * v + self.z1;
        self.z1 = c.b1 * v - c.a1 * o + self.z2;
        self.z2 = c.b2 * v - c.a2 * o;
        o
    }
}
fn k_coefs(sr: f64) -> [Bq; 2] {
    let (f0, g, q) = (1681.974450955533, 3.999843853973347, 0.7071752369554196);
    let k = libm::tan(PI * f0 / sr);
    let vh = pow(10.0, g / 20.0);
    let vb = pow(vh, 0.4996667741545416);
    let a0 = 1.0 + k / q + k * k;
    let s1 = Bq { b0: (vh + vb * k / q + k * k) / a0, b1: 2.0 * (k * k - vh) / a0, b2: (vh - vb * k / q + k * k) / a0, a1: 2.0 * (k * k - 1.0) / a0, a2: (1.0 - k / q + k * k) / a0 };
    let (f1, q1) = (38.13547087602444, 0.5003270373238773);
    let k1 = libm::tan(PI * f1 / sr);
    let a01 = 1.0 + k1 / q1 + k1 * k1;
    [s1, Bq { b0: 1.0, b1: -2.0, b2: 1.0, a1: 2.0 * (k1 * k1 - 1.0) / a01, a2: (1.0 - k1 / q1 + k1 * k1) / a01 }]
}

/// Running sums of K-weighted power per 1 ms tick.
struct Meter {
    n: usize,
    k: Vec<f64>,
}
const TICK: usize = SR / 1000;
impl Meter {
    fn new(x: &[f32]) -> Meter {
        let c = k_coefs(FS);
        let mut m = [Mem::default(); 2];
        let mut k = Vec::with_capacity(x.len() / TICK + 2);
        k.push(0.0);
        let mut acc = 0.0;
        for t in x.chunks(TICK) {
            let mut s = 0.0;
            for &v in t {
                let a = m[0].step(&c[0], v as f64) as f32;
                let y = m[1].step(&c[1], a as f64) as f32 as f64;
                s += y * y;
            }
            acc += s;
            k.push(acc);
        }
        Meter { n: x.len(), k }
    }
    fn upto(&self, i: f64) -> f64 {
        let nt = self.k.len() - 1;
        let a = clamp(i / TICK as f64, 0.0, nt as f64);
        let ia = libm::floor(a) as usize;
        self.k[ia] + (self.k[(ia + 1).min(nt)] - self.k[ia]) * (a - ia as f64)
    }
    fn mean(&self, a: f64, b: f64) -> f64 {
        if b > a { (self.upto(b) - self.upto(a)) / (b - a) } else { 0.0 }
    }
    /// BS.1770-4: 400 ms blocks, 75 % overlap, -70 LUFS and -10 LU gates.
    fn integrated(&self) -> f64 {
        let (blk, hop) = (SR * 2 / 5, SR / 10);
        if self.n < blk {
            return lufs_of(self.mean(0.0, self.n as f64));
        }
        let mut g1 = Vec::new();
        let mut a = 0;
        while a + blk <= self.n {
            let e = self.mean(a as f64, (a + blk) as f64);
            if lufs_of(e) > -70.0 {
                g1.push(e);
            }
            a += hop;
        }
        if g1.is_empty() {
            return -120.0;
        }
        let m1 = g1.iter().sum::<f64>() / g1.len() as f64;
        let gate = lufs_of(m1) - 10.0;
        let (mut s, mut n) = (0.0, 0.0);
        for &e in &g1 {
            if lufs_of(e) > gate {
                s += e;
                n += 1.0;
            }
        }
        if n > 0.0 { lufs_of(s / n) } else { lufs_of(m1) }
    }
}

// ---- vr-render.js: levelling to -23 LUFS. ----

fn peak_of(x: &[f32]) -> f64 {
    let mut p = 0f32;
    for &v in x {
        let a = if v < 0.0 { -v } else { v };
        if a > p {
            p = a;
        }
    }
    p as f64
}
fn scale(x: &mut [f32], k: f64) {
    for v in x.iter_mut() {
        *v = (*v as f64 * k) as f32;
    }
}
/// The channel at 48 kHz mono: the mean of its sides, resampled if the project runs at another
/// rate (a 64-tap windowed sinc, read at the exact place).
pub fn to_mono(l: &[f32], r: Option<&[f32]>, rate: f64) -> Vec<f32> {
    let mono: Vec<f32> = match r {
        // As the page adds them: half of each, in 32 bits.
        Some(r) => l.iter().zip(r).map(|(&a, &b)| ((a as f64 / 2.0) as f32 as f64 + b as f64 / 2.0) as f32).collect(),
        None => l.to_vec(),
    };
    if rate == FS {
        return mono;
    }
    let ratio = rate / FS;
    let n = libm::floor(mono.len() as f64 / ratio) as usize;
    let cut = if ratio > 1.0 { 1.0 / ratio } else { 1.0 } * 0.97;
    let half = libm::ceil(32.0 / cut);
    // The kernel repeats after `phases` output samples.
    let (mut a, mut b) = (round(rate) as usize, SR);
    while b != 0 {
        (a, b) = (b, a % b);
    }
    let phases = SR / a.max(1);
    let taps = 2 * half as usize;
    let mut table = vec![0f64; phases * taps];
    for ph in 0..phases {
        let u = ph as f64 * ratio;
        let fr = u - libm::floor(u);
        let row = &mut table[ph * taps..(ph + 1) * taps];
        let mut s = 0.0;
        for (k, h) in row.iter_mut().enumerate() {
            let d = k as f64 - (half - 1.0) - fr;
            let z = PI * d * cut;
            let sinc = if z == 0.0 { 1.0 } else { libm::sin(z) / z };
            let w = PI * d / half;
            *h = if libm::fabs(d) >= half { 0.0 } else { sinc * (0.42 + 0.5 * libm::cos(w) + 0.08 * libm::cos(2.0 * w)) };
            s += *h;
        }
        for h in row.iter_mut() {
            *h /= s;
        }
    }
    (0..n)
        .map(|i| {
            let row = &table[(i % phases) * taps..(i % phases + 1) * taps];
            let base = libm::floor(i as f64 * ratio) as i64 - (half as i64 - 1);
            let mut s = 0.0;
            for (k, h) in row.iter().enumerate() {
                let j = base + k as i64;
                if j >= 0 && (j as usize) < mono.len() {
                    s += h * mono[j as usize] as f64;
                }
            }
            s as f32
        })
        .collect()
}

// ---- vr3-engine.js: the noise and tonal split. ----

const CENTERS: [f64; NB] = [63., 80., 100., 125., 160., 200., 250., 315., 400., 500., 630., 800., 1000., 1250., 1600., 2000., 2500., 3150., 4000., 5000., 6300., 8000., 10000., 12500., 16000.];
const N: usize = 2048;
const BINS: usize = N / 2 + 1;
const F0_MIN: f64 = 70.0;
const F0_MAX: f64 = 900.0;
const VOICED: f64 = 0.5;
const ACCEPT_DB: f64 = 4.0;
const TEETH_TOP: f64 = 9000.0;

fn a_weight(f: f64) -> f64 {
    let f2 = f * f;
    let ra = (12194.0 * 12194.0 * f2 * f2) / ((f2 + 20.6 * 20.6) * libm::sqrt((f2 + 107.7 * 107.7) * (f2 + 737.9 * 737.9)) * (f2 + 12194.0 * 12194.0));
    20.0 * log10(ra) + 2.0
}

struct Bands {
    k0: [usize; NB],
    w: Vec<Vec<f32>>,
    /// The bands each bin belongs to, with its share in each.
    bins: Vec<Vec<(usize, f64)>>,
}
struct Lags {
    lags: Vec<f64>,
    lo: usize,
    nk: usize,
    cos: Vec<f32>,
    rw: Vec<f64>,
}
/// Everything the analysis needs that does not depend on the sound.
struct Tables {
    bands: Bands,
    lags: Lags,
    win: Vec<f64>,
    fft: Fft,
    short: Fft,
    short_win: Vec<f64>,
    short_sum: f64,
    short_group: Vec<usize>,
    group: [usize; NB],
    aw: [f64; NB],
}
const EDGES: [f64; NG + 1] = [0., 250., 500., 1000., 2000., 3150., 5000., 8000., 12500., 1e9];

impl Tables {
    fn new() -> Tables {
        let df = FS / N as f64;
        let step = pow(2.0, 1.0 / 6.0);
        let mut bands = Bands { k0: [0; NB], w: Vec::new(), bins: vec![Vec::new(); BINS] };
        for b in 0..NB {
            let (f0, f1) = (CENTERS[b] / step, CENTERS[b] * step);
            let a = max(0.0, libm::floor(f0 / df - 0.5)) as usize;
            let e = (libm::ceil(f1 / df + 0.5) as usize).min(BINS - 1);
            let ww: Vec<f32> = (a..=e)
                .map(|k| {
                    let lo = max(f0, (k as f64 - 0.5) * df);
                    let hi = min(f1, (k as f64 + 0.5) * df);
                    if hi > lo { ((hi - lo) / df) as f32 } else { 0.0 }
                })
                .collect();
            for (i, &w) in ww.iter().enumerate() {
                if w > 0.0 {
                    bands.bins[a + i].push((b, w as f64));
                }
            }
            bands.k0[b] = a;
            bands.w.push(ww);
        }
        let win = hann(N);
        let lo = 2;
        let hi = (N / 2 - 1).min(libm::floor(1.5 * 1000.0 / df) as usize);
        let nk = hi - lo + 1;
        let mut lags = Vec::new();
        let mut tau = FS / F0_MAX;
        while tau <= FS / F0_MIN {
            lags.push(tau);
            tau *= 1.005;
        }
        let mut cos = Vec::with_capacity(lags.len() * nk);
        let mut rw = Vec::with_capacity(lags.len());
        for &lag in &lags {
            for k in lo..=hi {
                cos.push(libm::cos(TAU * k as f64 * lag / N as f64) as f32);
            }
            let t0 = libm::floor(lag) as usize;
            let fr = lag - t0 as f64;
            let (mut a0, mut a1, mut w0) = (0.0, 0.0, 0.0);
            for n in 0..N {
                w0 += win[n] * win[n];
                if n + t0 < N {
                    a0 += win[n] * win[n + t0];
                }
                if n + t0 + 1 < N {
                    a1 += win[n] * win[n + t0 + 1];
                }
            }
            rw.push((a0 * (1.0 - fr) + a1 * fr) / w0);
        }
        let mut group = [0; NB];
        let mut aw = [0.0; NB];
        for b in 0..NB {
            group[b] = (1..NG).filter(|&i| CENTERS[b] >= EDGES[i]).count();
            aw[b] = pow(10.0, a_weight(CENTERS[b]) / 10.0);
        }
        let short_win: Vec<f64> = (0..480).map(|n| 0.5 - 0.5 * libm::cos(TAU * n as f64 / 479.0)).collect();
        let short_sum = short_win.iter().map(|w| w * w).sum();
        let short_group = (0..=256).map(|k| { let f = k as f64 * FS / 512.0; (0..NG).filter(|&i| f >= EDGES[i] && f < EDGES[i + 1]).next_back().unwrap_or(0) }).collect();
        Tables { bands, lags: Lags { lags, lo, nk, cos, rw }, win, fft: Fft::new(N), short: Fft::new(512), short_win, short_sum, short_group, group, aw }
    }

    /// Two frames' power spectra at once, centred on samples `c0` and `c0 + HOP`.
    fn spectra(&mut self, x: &[f32], c0: usize, two: bool, sc: f64, p0: &mut [f32], p1: &mut [f32]) {
        let half = (N / 2) as i64;
        let at = |i: i64| if i >= 0 && (i as usize) < x.len() { x[i as usize] as f64 } else { 0.0 };
        let f = &mut self.fft;
        for i in 0..N {
            let a = c0 as i64 - half + i as i64;
            f.re[i] = at(a) * self.win[i];
            f.im[i] = if two { at(a + HOP as i64) * self.win[i] } else { 0.0 };
        }
        f.run();
        for k in 0..BINS {
            let kn = (N - k) & (N - 1);
            let (zr, zi, nr, ni) = (f.re[k], f.im[k], f.re[kn], f.im[kn]);
            let (ar, ai) = ((zr + nr) * 0.5, (zi - ni) * 0.5);
            let (br, bi) = ((zi + ni) * 0.5, -(zr - nr) * 0.5);
            let m = if k == 0 || k == N / 2 { sc } else { 2.0 * sc };
            p0[k] = ((ar * ar + ai * ai) * m) as f32;
            if two {
                p1[k] = ((br * br + bi * bi) * m) as f32;
            }
        }
    }
}

/// The band powers, periodicity and pitch of a window, one row a frame.
struct Split {
    nf: usize,
    tb: Vec<f32>,
    nb: Vec<f32>,
    rho: Vec<f32>,
    f0: Vec<f32>,
}

/// The harmonic comb at a known pitch.
struct Teeth {
    kc: [usize; 130],
    cth: [f64; 130],
    val: [f64; 262],
    acc: [bool; 130],
}
impl Teeth {
    fn find(&mut self, p: &[f32], lp: &[f64], mut s0: f64, df: f64) -> usize {
        let nb = BINS;
        let mut n_teeth = 0;
        for pass in 0..2 {
            let hm = min(120.0, libm::floor(min(TEETH_TOP, 0.45 * nb as f64 * 2.0 * df) / (s0 * df)));
            n_teeth = 0;
            let (mut sxx, mut sxy) = (0.0, 0.0);
            let mut h = 1;
            while h as f64 <= hm {
                let c = round(h as f64 * s0) as i64;
                let (a, e) = (c - 1, c + 1);
                if e + 2 >= nb as i64 || a < 1 {
                    break;
                }
                let mut k = a as usize;
                for j in a as usize + 1..=e as usize {
                    if lp[j] > lp[k] {
                        k = j;
                    }
                }
                self.kc[h] = k;
                n_teeth = h;
                if pass == 0 && h <= 8 {
                    sxx += (h * h) as f64;
                    sxy += (h * k) as f64;
                }
                h += 1;
            }
            if pass == 0 && sxx > 0.0 {
                let sr = sxy / sxx;
                if libm::fabs(sr / s0 - 1.0) < 0.03 {
                    s0 = sr;
                }
            }
        }
        if n_teeth < 2 {
            return 0;
        }
        for h in 1..=n_teeth {
            let k = self.kc[h];
            let kf = k as f64;
            let kl = if h > 1 { self.kc[h - 1] as f64 } else { max(0.0, round(kf - s0)) };
            let kr = if h < n_teeth { self.kc[h + 1] as f64 } else { round(kf + s0) };
            // The valley between two teeth: its mean power and mean log, far enough from both.
            let side = |a: f64, b: f64| {
                let dmin = max(1.5, 0.3 * (b - a));
                let (mut lo, mut hi) = (libm::ceil(a + dmin), libm::floor(b - dmin));
                if hi < lo {
                    lo = round((a + b) / 2.0);
                    hi = lo;
                }
                let (mut sp, mut sl, mut n) = (0.0, 0.0, 0.0);
                for j in lo as i64..=hi as i64 {
                    if j < 0 || j >= nb as i64 {
                        continue;
                    }
                    sp += p[j as usize] as f64;
                    sl += lp[j as usize];
                    n += 1.0;
                }
                if n > 0.0 { (sp / n, sl / n) } else { (p[k] as f64, lp[k]) }
            };
            let (l, r) = (side(kl, kf), side(kf, kr));
            self.val[2 * h] = l.0;
            self.val[2 * h + 1] = r.0;
            self.cth[h] = ((lp[k - 1] + lp[k] + lp[k + 1]) / 3.0 - 0.5 * (l.1 + r.1)) * 4.3429;
        }
        let (mut last, mut fails) = (0, 0);
        for h in 1..=n_teeth {
            let (mut sm, mut n) = (0.0, 0.0);
            for j in h.saturating_sub(2).max(1)..=(h + 2).min(n_teeth) {
                sm += self.cth[j];
                n += 1.0;
            }
            let ok = sm / n >= ACCEPT_DB || (h <= 3 && self.cth[h] >= ACCEPT_DB);
            self.acc[h] = ok;
            if ok {
                last = h;
                fails = 0;
            } else {
                fails += 1;
                if fails >= 3 && h > 3 {
                    break;
                }
            }
        }
        last
    }
}

fn analyze(x: &[f32], tb: &mut Tables) -> Split {
    let nf = x.len() / HOP + 1;
    let df = FS / N as f64;
    let mut sw = 0.0;
    for w in &tb.win {
        sw += w * w;
    }
    let sc = 1.0 / (N as f64 * sw);
    let mut out = Split { nf, tb: vec![0.0; nf * NB], nb: vec![0.0; nf * NB], rho: vec![0.0; nf], f0: vec![0.0; nf] };
    let mut spec = [vec![0f32; BINS], vec![0f32; BINS]];
    let mut teeth = Teeth { kc: [0; 130], cth: [0.0; 130], val: [0.0; 262], acc: [false; 130] };
    let mut lp = vec![0f64; BINS];
    let mut tk = vec![0f32; BINS];
    let mut cos_b = vec![0f64; BINS];
    let nl = tb.lags.lags.len();
    let mut rho = vec![0f64; nl];
    for t in 0..nf {
        if t % 2 == 0 {
            let [a, b] = &mut spec;
            tb.spectra(x, t * HOP, t + 1 < nf, sc, a, b);
        }
        let p = &spec[t % 2][..];
        for k in 0..BINS {
            lp[k] = log(p[k] as f64 + 1e-14);
        }
        // 1. The lag with the strongest correlation, the shortest of the equally strong ones.
        let lg = &tb.lags;
        let band = &p[lg.lo..lg.lo + lg.nk];
        let mut e0 = 0.0;
        for &v in band {
            e0 += v as f64;
        }
        let (mut rmax, mut voiced, mut tau0, mut rho0, mut rn) = (-1.0, false, 0.0, 0.0, 1.0);
        if e0 > 1e-16 {
            for i in 0..nl {
                let mut c = 0.0;
                for (&v, &w) in band.iter().zip(&lg.cos[i * lg.nk..(i + 1) * lg.nk]) {
                    c += v as f64 * w as f64;
                }
                rho[i] = c / (e0 * lg.rw[i]);
                if rho[i] > rmax {
                    rmax = rho[i];
                }
            }
            if rmax >= VOICED {
                let pick = (1..nl - 1).find(|&i| rho[i] >= 0.9 * rmax && rho[i] >= rho[i - 1] && rho[i] >= rho[i + 1]).unwrap_or_else(|| {
                    let mut k = 0;
                    for i in 1..nl {
                        if rho[i] > rho[k] {
                            k = i;
                        }
                    }
                    k
                });
                let mut tp = lg.lags[pick];
                if pick > 0 && pick < nl - 1 {
                    let (a, b, c) = (rho[pick - 1], rho[pick], rho[pick + 1]);
                    let d = a - 2.0 * b + c;
                    if d < 0.0 {
                        tp *= pow(1.005, 0.5 * (a - c) / d);
                    }
                }
                tau0 = tp;
                rho0 = min(1.0, rho[pick]);
                rn = lg.rw[pick];
                voiced = true;
            }
        }
        out.rho[t] = if voiced { rho0 } else { max(0.0, rmax) } as f32;
        let bm = &tb.bands;
        if !voiced {
            for b in 0..NB {
                let mut sn = 0.0;
                for (&v, &w) in p[bm.k0[b]..].iter().zip(&bm.w[b]) {
                    sn += v as f64 * w as f64;
                }
                out.nb[t * NB + b] = sn as f32;
            }
            continue;
        }
        out.f0[t] = (FS / tau0) as f32;
        // 2. The teeth of the comb, bin by bin.
        tk.fill(0.0);
        let nt = teeth.find(p, &lp, N as f64 / tau0, df);
        for h in 1..=nt {
            if !teeth.acc[h] {
                continue;
            }
            let k = teeth.kc[h] as i64;
            let v = 0.5 * (teeth.val[2 * h] + teeth.val[2 * h + 1]);
            let sp = teeth.kc[(h + 1).min(nt)] as f64 - teeth.kc[(h - 1).max(1)] as f64;
            let wide: i64 = if sp >= 4.5 || h == 1 { 2 } else { 1 };
            for d in -wide..=wide {
                let j = k + d;
                if j < 0 || j >= BINS as i64 {
                    continue;
                }
                let j = j as usize;
                let tp = if d.abs() <= 1 { 1.0 } else { 0.6 } * max(0.0, p[j] as f64 - v);
                if tp > tk[j] as f64 {
                    tk[j] = tp as f32;
                }
            }
        }
        // 3. The periodic share of every band at that lag: what the comb could not resolve.
        let c1 = libm::cos(TAU * tau0 / N as f64);
        cos_b[0] = 1.0;
        cos_b[1] = c1;
        for k in 2..BINS {
            cos_b[k] = 2.0 * c1 * cos_b[k - 1] - cos_b[k - 2];
        }
        let mut eb = [0f64; NB];
        for b in 0..NB {
            let (mut se, mut sc, mut st) = (0.0, 0.0, 0.0);
            for (i, &w) in bm.w[b].iter().enumerate() {
                if w != 0.0 {
                    let k = bm.k0[b] + i;
                    let e = p[k] as f64 * w as f64;
                    se += e;
                    sc += e * cos_b[k];
                    st += tk[k] as f64 * w as f64;
                }
            }
            let rb = if se > 1e-18 { max(0.0, min(1.0, sc / (se * rn))) } else { 0.0 };
            let extra = rb * se - st;
            eb[b] = if extra > 0.0 && se - st > 1e-18 { extra / (se - st) } else { 0.0 };
        }
        for k in 0..BINS {
            let (mut e, mut ws) = (0.0, 0.0);
            for &(b, w) in &bm.bins[k] {
                e += eb[b] * w;
                ws += w;
            }
            let pk = p[k] as f64;
            if ws > 0.0 {
                tk[k] = (tk[k] as f64 + (e / ws) * max(0.0, pk - tk[k] as f64)) as f32;
            }
            if tk[k] > p[k] {
                tk[k] = p[k];
            }
        }
        for b in 0..NB {
            let (mut st, mut sn) = (0.0, 0.0);
            for (i, &w) in bm.w[b].iter().enumerate() {
                if w != 0.0 {
                    let k = bm.k0[b] + i;
                    st += tk[k] as f64 * w as f64;
                    sn += (p[k] as f64 - tk[k] as f64) * w as f64;
                }
            }
            out.tb[t * NB + b] = st as f32;
            out.nb[t * NB + b] = sn as f32;
        }
    }
    out
}

// ---- rider-core.js: the features. ----

const W150: usize = 61;
const W400: usize = 161;

/// The `rank`-th smallest of every window of `w` values, the edge value repeated.
fn rank_filter(a: &[f64], w: usize, rank: usize) -> Vec<f64> {
    let n = a.len();
    let h = (w >> 1) as i64;
    let val = |j: i64| a[j.clamp(0, n as i64 - 1) as usize];
    let mut win: Vec<f64> = (0..w as i64).map(|k| val(k - h)).collect();
    win.sort_unstable_by(|a, b| a.total_cmp(b));
    let mut out = Vec::with_capacity(n);
    out.push(win[rank]);
    for i in 1..n as i64 {
        let (o, v) = (val(i - 1 - h), val(i + h));
        if o != v {
            let lo = win.partition_point(|x| *x < o).min(w - 1);
            win.copy_within(lo + 1..w, lo);
            // The last slot still holds a copy; it is overwritten as the new value goes in.
            let at = win[..w - 1].partition_point(|x| *x < v);
            win.copy_within(at..w - 1, at + 1);
            win[at] = v;
        }
        out.push(win[rank]);
    }
    out
}
fn med(a: &[f64], w: usize) -> Vec<f64> {
    rank_filter(a, w, w >> 1)
}
fn low10(a: &[f64], w: usize) -> Vec<f64> {
    rank_filter(a, w, w * 10 / 100)
}
fn moving_mean(a: &[f64], w: usize) -> Vec<f64> {
    let n = a.len();
    let h = w >> 1;
    let mut cs = vec![0f64; n + 2 * h + 1];
    for i in 0..n + 2 * h {
        cs[i + 1] = cs[i] + a[(i as i64 - h as i64).clamp(0, n as i64 - 1) as usize];
    }
    (0..n).map(|i| (cs[i + w] - cs[i]) / w as f64).collect()
}
fn median_of(v: &[f64]) -> f64 {
    let s = sorted(v);
    let n = s.len();
    if n % 2 == 1 { s[n >> 1] } else { 0.5 * (s[n / 2 - 1] + s[n / 2]) }
}
fn pct_lin(v: &[f64], p: f64) -> f64 {
    let s = sorted(v);
    let i = p * (s.len() - 1) as f64;
    let (a, b) = (libm::floor(i) as usize, libm::ceil(i) as usize);
    s[a] + (s[b] - s[a]) * (i - a as f64)
}

/// The 67 features of every frame of a window, one column each, in the fit's order.
fn features(x: &[f32], an: &Split, tb: &mut Tables) -> Vec<Vec<f32>> {
    let nf = an.nf;
    let col = || vec![vec![0f64; nf]; NG];
    let (mut nn, mut tt, mut tot, mut sh) = (col(), col(), col(), col());
    let (mut lna, mut lxa, mut vo) = (vec![0f64; nf], vec![0f64; nf], vec![0f64; nf]);
    // `tracks()` at the standard weighting, for its noise-to-tonal ratio.
    let mut r = vec![0f64; nf];
    for t in 0..nf {
        // The 10 ms short window: the treble detail the 43 ms one smears.
        let base = (t * HOP) as i64 - 240;
        for i in 0..512 {
            let j = base + i as i64;
            tb.short.re[i] = if i < 480 && j >= 0 && (j as usize) < x.len() { x[j as usize] as f64 * tb.short_win[i] } else { 0.0 };
            tb.short.im[i] = 0.0;
        }
        tb.short.run();
        let mut sb = [0f64; NG];
        for k in 0..=256 {
            let (re, im) = (tb.short.re[k], tb.short.im[k]);
            sb[tb.short_group[k]] += (re * re + im * im) / tb.short_sum;
        }
        let (mut sn, mut st, mut pn, mut px, mut n1, mut t1) = ([0f64; NG], [0f64; NG], 0.0, 0.0, 0.0, 0.0);
        for b in 0..NB {
            let (n, tn) = (an.nb[t * NB + b] as f64, an.tb[t * NB + b] as f64);
            sn[tb.group[b]] += n;
            st[tb.group[b]] += tn;
            pn += n * tb.aw[b];
            px += (n + tn) * tb.aw[b];
            n1 += n * tb.aw[b];
            t1 += tn * tb.aw[b];
        }
        for g in 0..NG {
            nn[g][t] = dbp(sn[g]);
            tt[g][t] = dbp(st[g]);
            tot[g][t] = dbp(sn[g] + st[g]);
            sh[g][t] = dbp(sb[g]);
        }
        lna[t] = dbp(pn);
        lxa[t] = dbp(px);
        vo[t] = if an.f0[t] > 0.0 { 1.0 } else { 0.0 };
        r[t] = clamp(10.0 * log10((n1 + 1e-14) / (t1 + 1e-14)), -40.0, 40.0);
    }
    let nv = vo.iter().filter(|v| **v > 0.0).count();
    let voiced = |a: &[f64]| -> Vec<f64> { (0..nf).filter(|&t| vo[t] > 0.0).map(|t| a[t]).collect() };
    let den = moving_mean(&vo, W400);
    // The level of the voiced frames around, or of the whole window where there are too few.
    let around = |a: &[f64], fall: f64| -> Vec<f64> {
        let v: Vec<f64> = (0..nf).map(|t| a[t] * vo[t]).collect();
        let num = moving_mean(&v, W400);
        (0..nf).map(|t| if den[t] > 0.05 { num[t] / max(den[t], 1e-6) } else { fall }).collect()
    };
    let less = |a: &[f64], b: &[f64]| -> Vec<f64> { (0..nf).map(|t| a[t] - b[t]).collect() };
    let mut cols: Vec<Vec<f32>> = Vec::with_capacity(FEATURES);
    let mut add = |a: &[f64]| cols.push(a.iter().map(|v| *v as f32).collect());
    for g in 0..NG {
        let vref = around(&tot[g], if nv > 10 { median_of(&voiced(&tot[g])) } else { median_of(&tot[g]) });
        add(&nn[g]);
        add(&tt[g]);
        add(&less(&nn[g], &med(&nn[g], W150)));
        add(&less(&nn[g], &low10(&tot[g], W400)));
        add(&less(&nn[g], &vref));
        if g >= 4 {
            add(&less(&sh[g], &med(&sh[g], W150)));
            add(&sh[g]);
        }
    }
    let vref = around(&lxa, median_of(&lxa));
    let ref95 = if nv >= 20 { pct_lin(&voiced(&lxa), 0.95) } else { pct_lin(&lxa, 0.95) };
    add(&vo);
    cols.push(an.rho.clone());
    let mut add = |a: &[f64]| cols.push(a.iter().map(|v| *v as f32).collect());
    add(&r);
    add(&lna);
    add(&lxa);
    add(&less(&lna, &vref));
    add(&less(&lxa, &vref));
    add(&less(&lna, &med(&lna, W150)));
    add(&less(&lxa, &med(&lxa, W150)));
    add(&vref);
    add(&low10(&lxa, W400));
    add(&lna.iter().map(|v| v - ref95).collect::<Vec<f64>>());
    cols
}

// ---- The fitted trees (scripts/fitted-model.mjs packs them). ----

static MODEL: &[u8] = include_bytes!("../data/fitted-rider-1.bin");
#[derive(Clone, Copy)]
struct Node {
    feat: i8,
    left: u16,
    right: u16,
    thr: f32,
    val: f64,
}
struct Trees {
    base: f64,
    root: Vec<usize>,
    node: Vec<Node>,
}
fn bytes<const K: usize>(at: usize) -> [u8; K] {
    let mut b = [0; K];
    b.copy_from_slice(&MODEL[at..at + K]);
    b
}
impl Trees {
    fn load() -> Trees {
        let n = u32::from_le_bytes(bytes(0)) as usize;
        let k = u32::from_le_bytes(bytes(4)) as usize;
        let head = 16 + 4 * k;
        Trees {
            base: f64::from_le_bytes(bytes(8)),
            root: (0..k).map(|i| u32::from_le_bytes(bytes(16 + 4 * i)) as usize).collect(),
            node: (0..n)
                .map(|i| {
                    let at = head + 9 * i;
                    let feat = MODEL[at] as i8;
                    if feat < 0 {
                        Node { feat, left: 0, right: 0, thr: 0.0, val: f64::from_le_bytes(bytes(at + 1)) }
                    } else {
                        Node { feat, left: u16::from_le_bytes(bytes(at + 5)), right: u16::from_le_bytes(bytes(at + 7)), thr: f32::from_le_bytes(bytes(at + 1)), val: 0.0 }
                    }
                })
                .collect(),
        }
    }
    fn predict(&self, cols: &[Vec<f32>], t: usize) -> f64 {
        let mut row = [0f32; FEATURES];
        for (v, c) in row.iter_mut().zip(cols) {
            *v = c[t];
        }
        let mut s = self.base;
        for &r in &self.root {
            let mut n = &self.node[r];
            while n.feat >= 0 {
                n = &self.node[if row[n.feat as usize] <= n.thr { n.left } else { n.right } as usize];
            }
            s += n.val;
        }
        s
    }
}
fn median5(a: &[f32]) -> Vec<f32> {
    let n = a.len() as i64;
    (0..n)
        .map(|i| {
            let mut w = [0f32; 5];
            for (k, v) in w.iter_mut().enumerate() {
                *v = a[(i + k as i64 - 2).clamp(0, n - 1) as usize];
            }
            w.sort_unstable_by(|a, b| a.total_cmp(b));
            w[2]
        })
        .collect()
}

// ---- rider-pipe.js: one channel in, the dips out, a window at a time. ----

/// The middle 3 s of each window is kept, with 1.5 s on either side.
const CORE: usize = 3 * SR;
const MARGIN: usize = 3 * SR / 2;
/// The average given for a channel the Leveler finds nothing in.
const SILENT: f64 = -120.0;
/// A window this far under the whole is a pause: nothing to ride.
const MIN_REL: f64 = -30.0;

/// Samples in a bin of the waveform the window draws.
pub const BIN: usize = 16;

/// The Leveler's settings at a strength: revision 10's ride at its own defaults (`SMART_DEFAULTS`).
fn ride_at(strength: f64) -> smart::Leveling {
    smart::Leveling { target: -1.4, strength, dead: 1.9, boost: 9.0, cut: 10.5, floor: 24.0, fall: 120.0, rise: 700.0, look: 150.0 }
}
/// What the Leveler does to a channel read by `smart::loudness`: dB, a value a tick; none at 0.
pub fn leveler(loud: &[f32], average: f64, rate: f64, strength: f64) -> Vec<f32> {
    if strength > 0.0 { smart::leveling(loud, average, rate, &ride_at(strength)) } else { Vec::new() }
}
/// The Leveler's gain `i` samples into the channel, dB: each value stands in the middle of its tick.
#[inline]
fn leveler_at(g: &[f32], i: f64, tick: f64) -> f64 {
    if g.is_empty() { 0.0 } else { between(g, i / tick - 0.5) }
}

/// An analysis under way.
pub struct Fit {
    /// The channel levelled, in mono at 48 kHz and at -23 LUFS: what the rider hears.
    y: Vec<f32>,
    pub samples: usize,
    pub frames: usize,
    /// The channel as it came in: the lowest and highest sample of every `BIN`, as 16-bit fractions.
    pub shape: Vec<i16>,
    /// What the Leveler reads: momentary loudness a tick, and the channel's average (LUFS).
    pub loud: Vec<f32>,
    pub average: f64,
    raw: Vec<f32>,
    wins: Vec<[usize; 4]>,
    next: usize,
    pub skipped: usize,
    /// What the rider was given, before it was brought to -23 LUFS, and how it was.
    pub in_lufs: f64,
    pub in_gain: f64,
    pub limited: bool,
    pub file_lufs: f64,
    pub offset: f64,
    tables: Tables,
    trees: Trees,
}

/// The waveform the window draws, as tall as it can be.
fn shape_of(x: &[f32]) -> Vec<i16> {
    let pk = peak_of(x);
    let k = if pk > 0.0 { 32767.0 / pk } else { 0.0 };
    let mut out = Vec::with_capacity(2 * x.len().div_ceil(BIN));
    for c in x.chunks(BIN) {
        let (mut lo, mut hi) = (c[0], c[0]);
        for &v in c {
            lo = lo.min(v);
            hi = hi.max(v);
        }
        out.push((lo as f64 * k) as i16);
        out.push((hi as f64 * k) as i16);
    }
    out
}

impl Fit {
    /// Run the Leveler at `level` (0 to 1) and bring the channel to -23 LUFS; `step` then goes
    /// through the windows.
    pub fn new(l: &[f32], r: Option<&[f32]>, rate: f64, level: f64) -> Option<Fit> {
        let dry = to_mono(l, r, rate);
        let n = dry.len();
        if n == 0 {
            return None;
        }
        let (loud, average) = smart::loudness(l, r, rate, ride_at(1.0).look).map_or((Vec::new(), SILENT), |x| (x.at, x.average));
        let shape = shape_of(&dry);
        let gain = leveler(&loud, average, rate, level);
        let mut y = dry;
        if !gain.is_empty() {
            // One gain for both sides, so it goes on their sum: no copy of the channel is needed.
            let (tick, per) = (smart::tick_of(rate) as f64, rate / FS);
            for (i, v) in y.iter_mut().enumerate() {
                *v = (*v as f64 * from_db(leveler_at(&gain, i as f64 * per, tick))) as f32;
            }
        }
        let in_lufs = Meter::new(&y).integrated();
        let pk = amp_db(peak_of(&y));
        let mut g = if in_lufs > -69.0 { TARGET - in_lufs } else { 0.0 };
        let limited = pk + g > -1.0;
        if limited {
            g = -1.0 - pk;
        }
        scale(&mut y, from_db(g));
        let file_lufs = Meter::new(&y).integrated();
        let mut wins = Vec::new();
        if n as f64 <= CORE as f64 * 2.5 {
            wins.push([0, n, 0, n]);
        } else {
            let mut c0 = 0;
            while c0 < n {
                let c1 = (c0 + CORE).min(n);
                wins.push([c0.saturating_sub(MARGIN), (c1 + MARGIN).min(n), c0, c1]);
                c0 += CORE;
            }
        }
        let frames = n / HOP + 1;
        Some(Fit {
            y, samples: n, frames, shape, loud, average, raw: vec![0.0; frames], wins, next: 0, skipped: 0, in_lufs, in_gain: g, limited, file_lufs,
            offset: if file_lufs > -69.0 { TARGET - file_lufs } else { 0.0 },
            tables: Tables::new(), trees: Trees::load(),
        })
    }
    pub fn windows(&self) -> usize {
        self.wins.len()
    }
    /// One window; false once there is none left.
    pub fn step(&mut self) -> bool {
        let Some(&[ws, we, c0, c1]) = self.wins.get(self.next) else { return false };
        self.next += 1;
        let mut seg = self.y[ws..we].to_vec();
        if self.wins.len() > 1 && Meter::new(&seg).integrated() <= self.file_lufs + MIN_REL {
            self.skipped += 1;
            return self.next < self.wins.len();
        }
        scale(&mut seg, from_db(self.offset));
        let an = analyze(&seg, &mut self.tables);
        let cols = features(&seg, &an, &mut self.tables);
        let g0 = ws / HOP;
        let f1 = if c1 >= self.y.len() { self.frames } else { c1 / HOP };
        for f in c0 / HOP..f1 {
            let t = f - g0;
            if t >= an.nf {
                continue;
            }
            self.raw[f] = self.trees.predict(&cols, t) as f32;
        }
        self.next < self.wins.len()
    }
    /// How many dB each frame goes down, before the dials.
    pub fn depth(&self) -> Vec<f32> {
        median5(&self.raw)
    }
}

// ---- The gain curve. ----

const SMOOTH: usize = (SR / D) / 100 | 1;
/// How far the smoothing reaches past either end, in values.
pub const REACH: usize = SMOOTH >> 1;

/// The gain in dB, a value every `D` samples: the frames joined by straight lines, smoothed with a
/// 10 ms Hann. The first `REACH` values lie before the channel's first sample and as many after its
/// last, where the smoothing runs out, so a dip at an edge lets go without a step.
pub fn gain_grid(shape: &[f32], n: usize) -> Vec<f32> {
    let ng = n.div_ceil(D) + 1;
    let last = shape.len() - 1;
    let g: Vec<f64> = (0..ng)
        .map(|j| {
            let u = (j * D) as f64 / FS / (HOP as f64 / FS);
            let a = libm::floor(u) as usize;
            if a >= last { -(shape[last] as f64) } else { -(shape[a] as f64 + (shape[a + 1] as f64 - shape[a] as f64) * (u - a as f64)) }
        })
        .collect();
    let w: Vec<f64> = (0..SMOOTH).map(|i| 0.5 - 0.5 * libm::cos(TAU * i as f64 / (SMOOTH - 1) as f64)).collect();
    let sw: f64 = w.iter().sum();
    // Room for the smoothing past both ends, so that no value needs a check. Where nothing dips
    // there is nothing to smooth: most of a song. Four values are summed side by side, each in the
    // same order as it would be alone.
    let mut pad = alloc::vec![0.0f64; ng + 4 * REACH + 4];
    pad[2 * REACH..2 * REACH + ng].copy_from_slice(&g);
    let total = ng + 2 * REACH;
    let mut out = alloc::vec![0.0f32; total];
    let mut j = 0;
    let mut clear = 0; // values from here back to the last dip
    while j < total {
        for k in j..j + 4 {
            clear = if pad[k + 2 * REACH] != 0.0 { 0 } else { clear + 1 };
        }
        if clear < SMOOTH + 4 {
            let mut s = [0.0f64; 4];
            for (w, x) in w.iter().zip(pad[j..].windows(4)) {
                for k in 0..4 {
                    s[k] += x[k] * w;
                }
            }
            for k in 0..4.min(total - j) {
                out[j + k] = (s[k] / sw) as f32;
            }
        }
        j += 4;
    }
    out
}

#[inline]
fn between(g: &[f32], u: f64) -> f64 {
    let last = g.len() - 1;
    if u <= 0.0 {
        return g[0] as f64;
    }
    let a = u as usize;
    if a >= last {
        return g[last] as f64;
    }
    g[a] as f64 + (g[a + 1] as f64 - g[a] as f64) * (u - a as f64)
}
/// The whole gain of a channel, dB, on `gain_grid`'s places: the dips (`rider`) and the Leveler's
/// curve, and in the stretches corrected by hand the points set there instead.
///
/// `hand` lists the stretches in order, none over another: its first and last sample on the channel,
/// how many points it has, and each point's sample and dB. At both ends the line joins what the
/// rider does there, so a dial turned later still meets it without a step.
pub fn net_gain(rider: &[f32], level: &[f32], rate: f64, hand: &[f64]) -> Vec<f32> {
    let per = D as f64 * rate / FS;
    let tick = smart::tick_of(rate) as f64;
    let mut out: Vec<f32> = rider.iter().enumerate().map(|(j, &v)| (v as f64 + leveler_at(level, (j as f64 - REACH as f64) * per, tick)) as f32).collect();
    if out.is_empty() {
        return out;
    }
    let mut ends: Vec<(f64, f64)> = Vec::new();
    let mut k = 0;
    // Both ends are read before any stretch is written: one may start where another stops.
    while k + 3 <= hand.len() {
        ends.push((between(&out, hand[k] / per + REACH as f64), between(&out, hand[k + 1] / per + REACH as f64)));
        k += 3 + 2 * hand[k + 2] as usize;
    }
    k = 0;
    for (va, vb) in ends {
        let (from, to, n) = (hand[k], hand[k + 1], hand[k + 2] as usize);
        let Some(points) = hand.get(k + 3..k + 3 + 2 * n) else { break };
        k += 3 + 2 * n;
        let (mut t0, mut v0) = (from, va);
        for q in 0..=n {
            let (t1, v1) = if q < n { (points[2 * q], points[2 * q + 1]) } else { (to, vb) };
            let first = max(0.0, libm::ceil(t0 / per) + REACH as f64) as usize;
            for j in first..out.len() {
                let i = (j as f64 - REACH as f64) * per;
                if i > t1 {
                    break;
                }
                out[j] = if t1 > t0 { (v0 + (v1 - v0) * (i - t0) / (t1 - t0)) as f32 } else { v1 as f32 };
            }
            t0 = t1;
            v0 = v1;
        }
    }
    out
}

/// What a chain plays for one channel: its gain, `net_gain`'s.
pub struct Table {
    /// The song's sample the channel starts at, and the grid's values a song sample.
    origin: f64,
    per: f64,
    gain: Vec<f32>,
}

impl Table {
    pub fn new(rate: f64, origin: f64, gain: &[f32]) -> Table {
        Table { origin, per: FS / rate / D as f64, gain: gain.to_vec() }
    }
    #[inline]
    fn gain(&self, at: i64) -> f64 {
        if self.gain.is_empty() {
            return 1.0;
        }
        let db = between(&self.gain, (at as f64 - self.origin) * self.per + REACH as f64);
        if libm::fabs(db) < 1e-3 { 1.0 } else { pow(10.0, db / 20.0) }
    }
}

/// The fitted rider in a chain. A new table glides in over `ramp` samples.
pub struct Slot {
    now: Option<alloc::rc::Rc<Table>>,
    was: Option<alloc::rc::Rc<Table>>,
    left: usize,
    ramp: usize,
    ran: bool,
}
impl Slot {
    pub fn new(ramp: usize) -> Slot {
        Slot { now: None, was: None, left: 0, ramp: ramp.max(1), ran: false }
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
        self.was = None;
        self.left = 0;
        self.ran = false;
    }
    /// Run over a block whose first sample is the song's sample `at`.
    pub fn process(&mut self, at: i64, l: &mut [f32], mut r: Option<&mut [f32]>) {
        self.ran = true;
        let of = |t: &Option<alloc::rc::Rc<Table>>, p: i64| t.as_ref().map_or(1.0, |t| t.gain(p));
        for i in 0..l.len() {
            let p = at + i as i64;
            let mut g = of(&self.now, p);
            if self.left > 0 {
                g += (of(&self.was, p) - g) * (self.left as f64 / self.ramp as f64);
                self.left -= 1;
            }
            if g == 1.0 {
                continue;
            }
            l[i] = (l[i] as f64 * g) as f32;
            if let Some(r) = r.as_deref_mut() {
                r[i] = (r[i] as f64 * g) as f32;
            }
        }
        if self.left == 0 {
            // Freeing here is fine: this runs on the page and in the mix worker, never in the worklet.
            self.was = None;
        }
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;

    fn song(secs: f64, rate: f64) -> Vec<f32> {
        let mut s = 7u32;
        (0..(secs * rate) as usize)
            .map(|i| {
                let t = i as f64 / rate;
                s = s.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let noise = (s >> 8) as f64 / 8_388_608.0 - 1.0;
                let u = t - libm::floor(t);
                let mut v = 0.0003 * noise;
                if u < 0.7 {
                    for k in 1..12 {
                        v += 0.1 / k as f64 * libm::sin(TAU * 170.0 * k as f64 * t);
                    }
                } else if u < 0.85 {
                    v += 0.15 * noise;
                }
                v as f32
            })
            .collect()
    }
    fn run(x: &[f32], level: f64) -> (Fit, Vec<f32>) {
        let mut f = Fit::new(x, None, FS, level).unwrap();
        while f.step() {}
        let d = f.depth();
        (f, d)
    }

    #[test]
    fn the_model_is_whole() {
        let t = Trees::load();
        assert_eq!((t.root.len(), t.node.len()), (400, 10472));
        assert!(t.node.iter().all(|n| n.feat < 0 || ((n.feat as usize) < FEATURES && (n.left as usize) < 10472 && (n.right as usize) < 10472)));
    }

    #[test]
    fn it_dips_the_hiss_and_leaves_the_voice() {
        let (_, d) = run(&song(4.0, FS), 0.0);
        let at = |t: f64| d[(t / 0.005) as usize];
        assert!(at(1.77) > at(1.4) + 6.0, "hiss {} voice {}", at(1.77), at(1.4));
    }

    /// A voice whose second half is 12 dB softer.
    fn uneven(rate: f64) -> Vec<f32> {
        let mut x = song(8.0, rate);
        let half = x.len() / 2;
        x[half..].iter_mut().for_each(|v| *v *= 0.25);
        x
    }

    #[test]
    fn the_leveler_plays_what_the_rider_heard() {
        for rate in [FS, 96_000.0] {
            let x = uneven(rate);
            let half = x.len() / 2;
            let r: Vec<f32> = x.iter().map(|v| v * 0.5).collect();
            let f = Fit::new(&x, Some(&r), rate, 0.68).unwrap();
            let level = leveler(&f.loud, f.average, rate, 0.68);
            assert!(level[level.len() / 4] < level[level.len() * 3 / 4] - 4.0);
            let mut slot = Slot::new(1);
            slot.set(Some(alloc::rc::Rc::new(Table::new(rate, 0.0, &net_gain(&gain_grid(&vec![0.0; f.frames], f.samples), &level, rate, &[])))));
            let (mut a, mut b) = (x.clone(), r.clone());
            let mut at = 0;
            for (p, q) in a.chunks_mut(128).zip(b.chunks_mut(128)) {
                slot.process(at, p, Some(q));
                at += p.len() as i64;
            }
            let k = from_db(f.in_gain);
            let heard = to_mono(&a, Some(&b), rate);
            // The gain is kept eight samples apart: what is lost is far under the sound.
            let (mut e, mut p) = (0.0, 0.0);
            for (a, b) in heard.iter().zip(&f.y) {
                let d = *a as f64 * k - *b as f64;
                e += d * d;
                p += *b as f64 * *b as f64;
            }
            assert!(e / p < 1e-8, "{} dB", 10.0 * log10(e / p));
            // It evens the halves out, and does not flatten them.
            let power = |x: &[f32]| 10.0 * log10(x.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>() / x.len() as f64);
            let (was, is) = (power(&x[..half]) - power(&x[half..]), power(&a[..half]) - power(&a[half..]));
            assert!(is < was - 4.0 && is > 0.0, "{was} {is}");
        }
    }

    #[test]
    fn at_nought_the_leveler_is_not_there() {
        let x = uneven(FS);
        let f = Fit::new(&x, None, FS, 0.0).unwrap();
        assert!(leveler(&f.loud, f.average, FS, 0.0).is_empty());
        let k = from_db(f.in_gain);
        assert!(f.y.iter().zip(&x).all(|(a, b)| *a == (*b as f64 * k) as f32));
    }

    #[test]
    fn the_dips_are_read_after_the_leveler() {
        let x = uneven(FS);
        let ((_, a), (_, b)) = (run(&x, 0.0), run(&x, 1.0));
        assert!(a.iter().zip(&b).any(|(a, b)| libm::fabsf(a - b) > 0.5));
        // A hiss still goes down and a vowel does not.
        let at = |t: f64| b[(t / 0.005) as usize];
        assert!(at(1.77) > at(1.4) + 6.0);
    }

    #[test]
    fn points_set_by_hand_replace_the_gain_between_their_ends() {
        let rate = 44_100.0;
        let n = 48_000;
        let rider = gain_grid(&vec![6.0; n / HOP + 1], n);
        let auto = net_gain(&rider, &[], rate, &[]);
        assert_eq!(auto, rider);
        // From 0.2 s to 0.6 s of the channel: up to +3 dB at 0.3 s, held to 0.4 s, and back. The
        // next stretch starts where this one ends, and has no points: a straight line.
        let hand = [8_820.0, 26_460.0, 2.0, 13_230.0, 3.0, 17_640.0, 3.0, 26_460.0, 30_870.0, 0.0];
        let g = net_gain(&rider, &[], rate, &hand);
        let at = |t: f64| between(&g, t * FS / D as f64 + REACH as f64);
        for (t, want) in [(0.1, -6.0), (0.2, -6.0), (0.25, -1.5), (0.3, 3.0), (0.35, 3.0), (0.5, -1.5), (0.6, -6.0), (0.65, -6.0), (0.8, -6.0)] {
            assert!(libm::fabs(at(t) - want) < 0.02, "{t}: {} for {want}", at(t));
        }
        for (i, (a, b)) in g.iter().zip(&auto).enumerate() {
            let t = (i as f64 - REACH as f64) * D as f64 / FS;
            assert!(a == b || (0.2..=0.7).contains(&t));
        }
    }

    #[test]
    fn it_plays_the_same_from_any_block() {
        let x = song(2.0, FS);
        let (f, d) = run(&x, 0.68);
        let t = alloc::rc::Rc::new(Table::new(FS, 100.0, &net_gain(&gain_grid(&d, x.len()), &leveler(&f.loud, f.average, FS, 0.68), FS, &[])));
        let play = |from: usize, step: usize| {
            let mut slot = Slot::new(480);
            slot.set(Some(t.clone()));
            let mut y = x[from..].to_vec();
            let mut at = from as i64;
            for b in y.chunks_mut(step) {
                slot.process(at, b, None);
                at += b.len() as i64;
            }
            y
        };
        assert_eq!(play(0, 128)[5000..], play(5000, 1000)[..]);
    }

    #[test]
    fn a_channel_at_another_rate_gets_nearly_the_same_dips() {
        let (_, a) = run(&song(3.0, FS), 0.0);
        let x = song(3.0, 44_100.0);
        assert_eq!(to_mono(&x, None, 44_100.0).len(), 144_000);
        let mut f = Fit::new(&x, None, 44_100.0, 0.0).unwrap();
        while f.step() {}
        let b = f.depth();
        let mean = |d: &[f32]| d.iter().map(|v| *v as f64).sum::<f64>() / d.len() as f64;
        assert!(libm::fabs(mean(&a) - mean(&b)) < 0.3, "{} {}", mean(&a), mean(&b));
    }

    #[test]
    fn silence_and_a_blip_are_taken() {
        for n in [1, 200, 48_000] {
            let mut f = Fit::new(&vec![0.0; n], None, FS, 0.68).unwrap();
            while f.step() {}
            assert!(f.depth().iter().all(|v| v.is_finite()));
            assert!(gain_grid(&f.depth(), n).iter().all(|v| v.is_finite()));
        }
    }
}
