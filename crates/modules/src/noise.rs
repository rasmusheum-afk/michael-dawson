//! The Noise editor (draft pp. 40–42; docs/spec/modules/noise-editor.md), after the owner's
//! Spectrogram Noise Editor artifact (`reference/demos/spectrogram-noise-editor.html`, its
//! `NRDSP`), made deterministic: libm maths, fixed summation order, and a window rescaled from the
//! artifact's 48 kHz to the project's rate. A noise model is learnt from the Noise sample areas (a
//! robust mean of each bin's power over the frames inside them, smoothed where neighbouring bins
//! agree, extended beyond the sampled pitches by up to `extend` octaves); then each frame's gain
//! per bin is the log-spectral amplitude estimate with a decision-directed a-priori SNR, held by
//! the smoothing time and limited by the reduction. Only the change is added back, and only inside
//! the Treat areas (the artifact's apply areas; all of the clip when there are none), with soft
//! edges in time and pitch, so audio outside them is returned untouched.
//!
//! Besides the audio, a render reports what the artifact's page shows: the noise inside the
//! samples after versus before (where they meet the Treat areas when there are any), the model's
//! frames and cover, the overall level change, the peak of what was taken out (the make-up for
//! "Removed noise"), and the model as display rows. `pictures` draws the artifact's three
//! spectrograms: the input, the output and what was taken out.
//!
//! Every buffer is had fallibly: a render that cannot have its memory returns None and the caller
//! refuses it in words, so it never aborts.
#![allow(clippy::too_many_arguments, clippy::needless_range_loop)]
extern crate alloc;
use alloc::vec::Vec;
use core::f64::consts::{LN_2, PI};

/// One area drawn on the spectrogram: samples of the input and hertz.
#[derive(Clone, Copy, Debug)]
pub struct Area {
    /// A Noise sample (true) or a Treat area (false).
    pub noise: bool,
    pub from: f64,
    pub to: f64,
    pub low: f64,
    pub high: f64,
}

/// The settings (p. 41), with the draft's defaults in `Params::DEFAULT`.
#[derive(Clone, Copy, Debug)]
pub struct Params {
    pub reduction_db: f64,
    pub sensitivity_db: f64,
    pub smoothing_ms: f64,
    pub linked: bool,
    /// Octaves beyond the sampled pitches the model reaches; 0 leaves them alone.
    pub extend: f64,
    pub edge_ms: f64,
    pub edge_st: f64,
}

impl Params {
    pub const DEFAULT: Params = Params { reduction_db: 24.0, sensitivity_db: 0.0, smoothing_ms: 150.0, linked: true, extend: 1.0, edge_ms: 40.0, edge_st: 0.5 };
}

/// What the render measured (the artifact's result tiles).
#[derive(Clone, Copy, Debug)]
pub struct Stats {
    /// The noise inside the samples, after versus before, in dB (negative is quieter; the
    /// artifact's "Noise inside your samples"): over the samples' frames and pitches, or, with
    /// Treat areas, only where the samples meet them. NaN when there is nothing to measure there.
    pub noise_db: f64,
    /// The share of pitches the sample measured, 0 to 1.
    pub cover: f64,
    /// Independent frames behind a typical measured pitch.
    pub frames: f64,
    /// The overall level change, in dB (the artifact's "Overall level").
    pub level_db: f64,
    /// Whether a model was learnt at all (there was a noise sample).
    pub modelled: bool,
    /// The largest sample of what was taken out, either channel.
    pub removed_peak: f64,
}

impl Stats {
    /// Nothing to learn from: the output is the input.
    pub const NONE: Stats = Stats { noise_db: f64::NAN, cover: 0.0, frames: 0.0, level_db: 0.0, modelled: false, removed_peak: 0.0 };
}

/// Where a render writes the model as display rows (the artifact's `modelRows`): per row on a
/// log axis from `fmin` to `fmax` (row 0 the lowest), its level in dB re a full-scale sine at the
/// display window, whether that pitch was measured, and whether the model reaches it. The three
/// slices have one entry per row.
pub struct ModelRows<'a> {
    pub fmin: f64,
    pub fmax: f64,
    pub val: &'a mut [f32],
    pub meas: &'a mut [u8],
    pub cover: &'a mut [u8],
}

const FIRST_HZ: f64 = 20.5;
const LAST_HZ: f64 = 21_900.0;
const MIN_FRAMES: usize = 3;
const MAX_FRAMES: usize = 700;

/// The analysis window: the artifact's 8192 samples at 48 kHz, rescaled to the nearest power of
/// two at `rate` (engine rule: windows are rescaled in milliseconds), with a hop of a sixteenth.
pub fn window_for(rate: f64) -> (usize, usize) {
    let target = 8192.0 * rate / 48_000.0;
    let mut n = 256usize;
    while (n as f64) * libm::sqrt(2.0) < target && n < 1 << 16 {
        n <<= 1;
    }
    (n, n / 16)
}

/// `n` copies of `v`, or None when the memory cannot be had. Every buffer of a render is had
/// this way, so a render never aborts for memory: it is refused in words (−3 at the boundary)
/// and gives back everything it held.
pub(crate) fn filled<T: Copy>(n: usize, v: T) -> Option<Vec<T>> {
    let mut x = Vec::new();
    x.try_reserve_exact(n).ok()?;
    x.resize(n, v);
    Some(x)
}

/// `f(0)` to `f(n − 1)`, or None when the memory cannot be had.
pub(crate) fn built<T>(n: usize, mut f: impl FnMut(usize) -> T) -> Option<Vec<T>> {
    let mut x = Vec::new();
    x.try_reserve_exact(n).ok()?;
    for i in 0..n {
        x.push(f(i));
    }
    Some(x)
}

/// JavaScript's `Math.round`: halves go up, also below zero.
fn js_round(x: f64) -> f64 {
    libm::floor(x + 0.5)
}

pub(crate) struct Fft {
    n: usize,
    c: Vec<f64>,
    s: Vec<f64>,
    /// The bit-reversal swaps, worked out once.
    swaps: Vec<(u32, u32)>,
}

impl Fft {
    pub(crate) fn new(n: usize) -> Fft {
        let h = n / 2;
        Fft::fill(n, Vec::with_capacity(h), Vec::with_capacity(h), Vec::new())
    }

    /// As `new`, or None when the memory for its tables cannot be had (at most n / 2 swaps).
    pub(crate) fn try_new(n: usize) -> Option<Fft> {
        let h = n / 2;
        let (mut c, mut s, mut swaps) = (Vec::new(), Vec::new(), Vec::new());
        c.try_reserve_exact(h).ok()?;
        s.try_reserve_exact(h).ok()?;
        swaps.try_reserve_exact(h).ok()?;
        Some(Fft::fill(n, c, s, swaps))
    }

    fn fill(n: usize, mut c: Vec<f64>, mut s: Vec<f64>, mut swaps: Vec<(u32, u32)>) -> Fft {
        for i in 0..n / 2 {
            let a = -2.0 * PI * i as f64 / n as f64;
            c.push(libm::cos(a));
            s.push(libm::sin(a));
        }
        let mut j = 0;
        for i in 1..n {
            let mut bit = n >> 1;
            while j & bit != 0 {
                j ^= bit;
                bit >>= 1;
            }
            j ^= bit;
            if i < j {
                swaps.push((i as u32, j as u32));
            }
        }
        Fft { n, c, s, swaps }
    }

    /// In place; `inv` runs the inverse and divides by n.
    pub(crate) fn run(&self, re: &mut [f64], im: &mut [f64], inv: bool) {
        let n = self.n;
        for &(i, j) in &self.swaps {
            re.swap(i as usize, j as usize);
            im.swap(i as usize, j as usize);
        }
        let mut len = 2;
        while len <= n {
            let half = len >> 1;
            let step = n / len;
            for i in (0..n).step_by(len) {
                for k in 0..half {
                    let ti = k * step;
                    let wr = self.c[ti];
                    let wi = if inv { -self.s[ti] } else { self.s[ti] };
                    let (a, b) = (i + k, i + k + half);
                    let xr = re[b] * wr - im[b] * wi;
                    let xi = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - xr;
                    im[b] = im[a] - xi;
                    re[a] += xr;
                    im[a] += xi;
                }
            }
            len <<= 1;
        }
        if inv {
            let f = 1.0 / n as f64;
            for i in 0..n {
                re[i] *= f;
                im[i] *= f;
            }
        }
    }
}

fn hann(n: usize) -> Option<Vec<f64>> {
    built(n, |i| 0.5 - 0.5 * libm::cos(2.0 * PI * i as f64 / n as f64))
}

fn clamp(v: f64, a: f64, b: f64) -> f64 {
    if v < a { a } else if v > b { b } else { v }
}

/// A soft step: 0 below −w/2, 1 above w/2, a raised sine between (the artifact's `smooth`).
fn soft(d: f64, w: f64) -> f64 {
    if w <= 1e-9 {
        return if d >= 0.0 { 1.0 } else { 0.0 };
    }
    if d <= -w * 0.5 {
        0.0
    } else if d >= w * 0.5 {
        1.0
    } else {
        0.5 + 0.5 * libm::sin(PI * d / w)
    }
}

fn frames(n: usize, win: usize, hop: usize) -> usize {
    (win + n - 1) / hop + 1
}

/// The input read as if `win` mirrored samples came before it and mirrored samples after it,
/// without copying it (a long clip needs no second whole-length buffer).
struct Padded<'a> {
    x: &'a [f32],
    win: i64,
    per: i64,
}

impl<'a> Padded<'a> {
    fn new(x: &'a [f32], win: usize) -> Padded<'a> {
        let n = x.len() as i64;
        Padded { x, win: win as i64, per: if n > 1 { 2 * (n - 1) } else { 1 } }
    }

    #[inline]
    fn at(&self, i: usize) -> f64 {
        let n = self.x.len() as i64;
        let mut j = (i as i64 - self.win).rem_euclid(self.per);
        if j >= n {
            j = self.per - j;
        }
        self.x[j.clamp(0, n - 1) as usize] as f64
    }
}

/// Both channels' spectra of one frame, from one complex FFT (left real, right imaginary).
fn split(re: &[f64], im: &[f64], k: usize, n: usize) -> (f64, f64, f64, f64) {
    let k2 = (n - k) & (n - 1);
    ((re[k] + re[k2]) * 0.5, (im[k] - im[k2]) * 0.5, (im[k] + im[k2]) * 0.5, -(re[k] - re[k2]) * 0.5)
}

fn region_bins(a: &Area, n: usize, rate: f64) -> (usize, usize) {
    let nb = n / 2 + 1;
    let df = rate / n as f64;
    let mut k0 = libm::ceil(a.low / df) as i64;
    let mut k1 = libm::floor(a.high / df) as i64;
    if k1 < k0 {
        k0 = libm::round((a.low + a.high) / 2.0 / df) as i64;
        k1 = k0;
    }
    // The display's bottom and top rows stand for everything below 20 Hz and above 22 kHz.
    if a.low <= FIRST_HZ {
        k0 = 0;
    }
    if a.high >= LAST_HZ || a.high >= rate / 2.0 * 0.995 {
        k1 = nb as i64 - 1;
    }
    (k0.clamp(0, nb as i64 - 1) as usize, k1.clamp(0, nb as i64 - 1) as usize)
}

/// The frames a list of areas reads, in the artifact's order: each area's frames in turn (those
/// wholly inside it, or, when none is, those whose centre is), each frame once; past 700 of them
/// every `stride`th.
struct Picked {
    /// Frame indices, first seen first.
    slots: Vec<u32>,
    /// Per area, whether it holds a whole frame (else its frames are those centred in it).
    whole: Vec<bool>,
    stride: usize,
}

impl Picked {
    fn used(&self) -> impl Iterator<Item = usize> + '_ {
        self.slots.iter().step_by(self.stride).map(|&m| m as usize)
    }

    fn count(&self) -> usize {
        self.slots.len().div_ceil(self.stride)
    }
}

/// Whether frame `m` is one of area `a`'s.
fn reads(a: &Area, whole: bool, m: usize, win: usize, hop: usize) -> bool {
    if whole {
        let st = m as f64 * hop as f64 - win as f64;
        st >= a.from && st + win as f64 <= a.to
    } else {
        let tc = m as f64 * hop as f64 - win as f64 / 2.0;
        tc >= a.from && tc <= a.to
    }
}

fn pick(n_in: usize, areas: &[Area], win: usize, hop: usize) -> Option<Picked> {
    let nfr = frames(n_in, win, hop);
    let mut seen = filled(nfr, false)?;
    let mut slots: Vec<u32> = Vec::new();
    slots.try_reserve_exact(nfr).ok()?;
    let mut whole = filled(areas.len(), false)?;
    for (ri, a) in areas.iter().enumerate() {
        whole[ri] = (0..nfr).any(|m| reads(a, true, m, win, hop));
        for m in 0..nfr {
            if reads(a, whole[ri], m, win, hop) && !seen[m] {
                seen[m] = true;
                slots.push(m as u32);
            }
        }
    }
    let stride = if slots.len() > MAX_FRAMES { slots.len().div_ceil(MAX_FRAMES) } else { 1 };
    Some(Picked { slots, whole, stride })
}

/// The bins frame `m` may contribute, from the areas it is one of.
fn cover_of(areas: &[Area], picked: &Picked, bins: &[(usize, usize)], m: usize, win: usize, hop: usize, cov: &mut [bool]) {
    for (ri, a) in areas.iter().enumerate() {
        if reads(a, picked.whole[ri], m, win, hop) {
            let (k0, k1) = bins[ri];
            for k in k0..=k1 {
                cov[k] = true;
            }
        }
    }
}

/// One frame's spectrum: the padded samples from `s` windowed into `re` and `im`, transformed.
fn frame(xl: &Padded, xr: &Padded, s: usize, w: &[f64], fft: &Fft, re: &mut [f64], im: &mut [f64]) {
    for i in 0..w.len() {
        re[i] = xl.at(s + i) * w[i];
        im[i] = xr.at(s + i) * w[i];
    }
    fft.run(re, im, false);
}

struct Collected {
    nu: usize,
    nb: usize,
    pl: Vec<f64>,
    pr: Vec<f64>,
    covered: Vec<bool>,
    stride: usize,
}

/// The frames inside the noise areas, with the bins each may contribute to.
fn collect(xl: &Padded, xr: &Padded, n_in: usize, areas: &[Area], win: usize, hop: usize, rate: f64, fft: &Fft, w: &[f64], re: &mut [f64], im: &mut [f64]) -> Option<Collected> {
    let nb = win / 2 + 1;
    let picked = pick(n_in, areas, win, hop)?;
    let nu = picked.count();
    let mut pl = filled(nu * nb, 0.0)?;
    let mut pr = filled(nu * nb, 0.0)?;
    let mut covered = filled(nu * nb, false)?;
    let bins = built(areas.len(), |i| region_bins(&areas[i], win, rate))?;
    for (u, m) in picked.used().enumerate() {
        frame(xl, xr, m * hop, w, fft, re, im);
        let o = u * nb;
        for k in 0..nb {
            let (a, b, c, d) = split(re, im, k, win);
            pl[o + k] = a * a + b * b;
            pr[o + k] = c * c + d * d;
        }
        cover_of(areas, &picked, &bins, m, win, hop, &mut covered[o..o + nb]);
    }
    Some(Collected { nu, nb, pl, pr, covered, stride: picked.stride })
}

/// The energy inside a list of areas (the artifact's `areaEnergy`): over the frames and bins the
/// model would read there, each bin's power kept to 32 bits as the artifact keeps it, per frame.
fn area_energy(xl: &Padded, xr: &Padded, n_in: usize, areas: &[Area], win: usize, hop: usize, rate: f64, fft: &Fft, w: &[f64], re: &mut [f64], im: &mut [f64]) -> Option<f64> {
    let nb = win / 2 + 1;
    let picked = pick(n_in, areas, win, hop)?;
    let bins = built(areas.len(), |i| region_bins(&areas[i], win, rate))?;
    let mut cov = filled(nb, false)?;
    let mut e = 0.0;
    for m in picked.used() {
        frame(xl, xr, m * hop, w, fft, re, im);
        for v in cov.iter_mut() {
            *v = false;
        }
        cover_of(areas, &picked, &bins, m, win, hop, &mut cov);
        for k in 0..nb {
            if cov[k] {
                let (a, b, c, d) = split(re, im, k, win);
                e += (a * a + b * b) as f32 as f64 + (c * c + d * d) as f32 as f64;
            }
        }
    }
    let nu = picked.count();
    Some(e / (if nu > 0 { nu as f64 } else { 1.0 }))
}

const CAPK: f64 = 4.0;

/// A mean that is not pulled up by the odd loud frame: values above four medians are capped,
/// and the cap's bias on exponential data is divided out.
fn robust_mean(v: &mut [f64]) -> f64 {
    v.sort_unstable_by(|a, b| a.total_cmp(b));
    let c = v.len();
    let med = if c & 1 == 1 { v[(c - 1) >> 1] } else { 0.5 * (v[c / 2 - 1] + v[c / 2]) };
    let cap = CAPK * med;
    let bias = 1.0 - libm::exp(-CAPK * LN_2);
    let mut s = 0.0;
    for &x in v.iter() {
        s += if x > cap { cap } else { x };
    }
    s / c as f64 / bias
}

struct Model {
    lam_l: Vec<f64>,
    lam_r: Vec<f64>,
    meas: Vec<bool>,
    act: Vec<bool>,
    cover: f64,
    frames: f64,
}

/// Bins that agree with their neighbours (as noise does) are averaged with them; a line is kept.
fn smoothed(lam: &[f64], meas: &[bool]) -> Option<Vec<f64>> {
    let nb = lam.len();
    built(nb, |k| {
        if !meas[k] {
            return lam[k];
        }
        let (mut s, mut w) = (0.0, 0.0);
        for d in -2i64..=2 {
            let j = k as i64 + d;
            if j < 0 || j >= nb as i64 || !meas[j as usize] {
                continue;
            }
            let q = (3 - d.abs()) as f64;
            s += q * lam[j as usize];
            w += q;
        }
        let m = s / w;
        let dd = libm::fabs(10.0 * libm::log10((lam[k] + 1e-30) / (m + 1e-30)));
        let a = clamp((4.0 - dd) / 2.0, 0.0, 1.0);
        libm::exp(a * libm::log(m + 1e-30) + (1.0 - a) * libm::log(lam[k] + 1e-30))
    })
}

/// Pitches the sample did not measure: log-frequency interpolation in dB between measured bins,
/// flat beyond the outermost ones; marked as reached when within `extend` octaves of one.
fn fill(lam: &mut [f64], meas: &[bool], act: Option<&mut [bool]>, extend: f64) {
    let nb = lam.len();
    let lf = |k: usize| libm::log2(if k == 0 { 0.5 } else { k as f64 });
    let mut act = act;
    let mut p: Option<usize> = None;
    for k in 0..nb {
        if meas[k] {
            p = Some(k);
            continue;
        }
        let q = (k + 1..nb).find(|&j| meas[j]);
        let v = match (p, q) {
            (Some(p), Some(q)) => {
                let (a, b) = (libm::log(lam[p]), libm::log(lam[q]));
                let t = (lf(k) - lf(p)) / (lf(q) - lf(p));
                libm::exp(a + (b - a) * t)
            }
            (Some(p), None) => lam[p],
            (None, Some(q)) => lam[q],
            (None, None) => 0.0,
        };
        lam[k] = v;
        if let Some(act) = act.as_deref_mut() {
            let dp = p.map_or(1e9, |p| lf(k) - lf(p));
            let dq = q.map_or(1e9, |q| lf(q) - lf(k));
            if (if dp < dq { dp } else { dq }) <= extend {
                act[k] = true;
            }
        }
    }
}

fn estimate(c: &Collected, hop: usize, win: usize, extend: f64) -> Option<Model> {
    let nb = c.nb;
    let mut lam_l = filled(nb, 0.0)?;
    let mut lam_r = filled(nb, 0.0)?;
    let mut meas = filled(nb, false)?;
    let mut neff = filled(nb, 0.0)?;
    let mut bl = filled(c.nu, 0.0)?;
    let mut br = filled(c.nu, 0.0)?;
    for k in 0..nb {
        let mut n = 0;
        for u in 0..c.nu {
            if c.covered[u * nb + k] {
                bl[n] = c.pl[u * nb + k];
                br[n] = c.pr[u * nb + k];
                n += 1;
            }
        }
        if n >= MIN_FRAMES {
            lam_l[k] = robust_mean(&mut bl[..n]);
            lam_r[k] = robust_mean(&mut br[..n]);
            meas[k] = true;
            neff[k] = (n * c.stride * hop) as f64 / win as f64;
        }
    }
    let mut sl = smoothed(&lam_l, &meas)?;
    let mut sr = smoothed(&lam_r, &meas)?;
    let mut act = filled(nb, false)?;
    if meas.iter().any(|&m| m) {
        for k in 0..nb {
            if meas[k] {
                act[k] = true;
            }
        }
        // Off (0 octaves) means no model beyond the measured pitches.
        let reach = if extend > 0.0 { extend } else { 0.0 };
        fill(&mut sl, &meas, Some(&mut act), reach);
        fill(&mut sr, &meas, None, reach);
    }
    let mut nm: Vec<f64> = Vec::new();
    nm.try_reserve_exact(nb).ok()?;
    for k in 0..nb {
        if meas[k] {
            nm.push(neff[k]);
        }
    }
    nm.sort_unstable_by(|a, b| a.total_cmp(b));
    let frames = if nm.is_empty() { 0.0 } else { nm[nm.len() >> 1] };
    Some(Model { lam_l: sl, lam_r: sr, meas, act, cover: nm.len() as f64 / nb as f64, frames })
}

/// The exponential integral E1, for the log-spectral amplitude gain (Abramowitz and Stegun
/// 5.1.53 and 5.1.56).
fn e1(x: f64) -> f64 {
    if x <= 1.0 {
        return -libm::log(x) + (-0.57721566 + x * (0.99999193 + x * (-0.24991055 + x * (0.05519968 + x * (-0.00976004 + x * 0.00107857)))));
    }
    let x2 = x * x;
    libm::exp(-x) / x * ((x2 + 2.334733 * x + 0.250621) / (x2 + 3.330657 * x + 1.681534))
}

fn lsa_gain(xi: f64, gam: f64) -> f64 {
    let a = xi / (1.0 + xi);
    let v = a * gam;
    if v > 40.0 {
        return a;
    }
    let g = a * libm::exp(0.5 * e1(if v > 1e-12 { v } else { 1e-12 }));
    if g > 1.0 { 1.0 } else { g }
}

/// The model as display rows (the artifact's `modelRows`), at the display window `nd`.
fn model_rows(model: &Model, win: usize, nd: usize, rate: f64, rows: &mut ModelRows) {
    let nb = win / 2 + 1;
    let df = rate / win as f64;
    let n = rows.val.len().min(rows.meas.len()).min(rows.cover.len());
    let refd = (nd as f64 / 4.0) * (nd as f64 / 4.0);
    for r in 0..n {
        let fc = rows.fmin * libm::pow(rows.fmax / rows.fmin, (r as f64 + 0.5) / n as f64);
        let kc = clamp(fc / df, 0.0, (nb - 1) as f64);
        let i = { let f = libm::floor(kc) as usize; if f < nb - 2 { f } else { nb - 2 } };
        let t = kc - i as f64;
        let p = 0.5 * (model.lam_l[i] + model.lam_r[i]);
        let q = 0.5 * (model.lam_l[i + 1] + model.lam_r[i + 1]);
        let a = 10.0 * libm::log10(p + 1e-30);
        let b = 10.0 * libm::log10(q + 1e-30);
        let db = a + (b - a) * t;
        // Power per bin grows with the window: referred to the display's.
        rows.val[r] = (db + 10.0 * libm::log10(nd as f64 / win as f64) - 10.0 * libm::log10(refd)) as f32;
        let at = js_round(kc) as usize;
        rows.meas[r] = u8::from(model.meas[at]);
        rows.cover[r] = u8::from(model.act[at]);
    }
}

/// Render the Noise editor over one or two channels (`r` None for mono; the right then follows
/// the left). Outputs are the input's length. With no Noise sample the input is copied. `rows`,
/// when given and a model was learnt, receives the model as display rows. None when its memory
/// cannot be had: the outputs may then hold part of the input, and the caller throws them away.
pub fn render(l: &[f32], r: Option<&[f32]>, rate: f64, areas: &[Area], p: &Params, out_l: &mut [f32], out_r: Option<&mut [f32]>, rows: Option<ModelRows>) -> Option<Stats> {
    let n = l.len();
    let rr = r.unwrap_or(l);
    out_l[..n].copy_from_slice(l);
    let mut out_r = out_r;
    if let Some(o) = out_r.as_deref_mut() {
        o[..n].copy_from_slice(rr);
    }
    let mut noise: Vec<Area> = Vec::new();
    let mut treat: Vec<Area> = Vec::new();
    noise.try_reserve_exact(areas.len()).ok()?;
    treat.try_reserve_exact(areas.len()).ok()?;
    for a in areas {
        if a.noise { noise.push(*a) } else { treat.push(*a) }
    }
    if noise.is_empty() || n < 2 {
        return Some(Stats::NONE);
    }
    let (win, hop) = window_for(rate);
    let nb = win / 2 + 1;
    let nfr = frames(n, win, hop);
    let fft = Fft::try_new(win)?;
    let w = hann(win)?;
    let norm = 0.375 * win as f64 / hop as f64;
    let xl = Padded::new(l, win);
    let xr = Padded::new(rr, win);
    let mut re = filled(win, 0.0)?;
    let mut im = filled(win, 0.0)?;
    let model = {
        let col = collect(&xl, &xr, n, &noise, win, hop, rate, &fft, &w, &mut re, &mut im)?;
        estimate(&col, hop, win, p.extend)?
    };
    let sens = libm::pow(10.0, p.sensitivity_db / 10.0);
    let floor = libm::pow(10.0, -p.reduction_db / 20.0);
    let xmin = floor * floor;
    let ex = { let e = (p.reduction_db - 6.0) / 8.0; if e > 1.0 { e } else { 1.0 } };
    let bk = built(nb, |k| {
        let f = (if k == 0 { 0.5 } else { k as f64 }) * rate / win as f64;
        libm::exp(-(hop as f64) / rate / (p.smoothing_ms / 1000.0 * (1.0 + 0.5 * clamp(libm::log2(400.0 / f), 0.0, 3.0))))
    })?;
    // Treat areas' pitch edges, per bin, one row per area.
    let df = rate / win as f64;
    // Checked: a count of areas too large to hold is refused as memory, never wrapped.
    let masks = built(treat.len().checked_mul(nb)?, |i| {
        let (a, k) = (&treat[i / nb], i % nb);
        let f = (if k == 0 { 0.5 } else { k as f64 }) * df;
        soft(12.0 * libm::log2(f / a.low), p.edge_st) * soft(12.0 * libm::log2(a.high / f), p.edge_st)
    })?;
    let edge = p.edge_ms / 1000.0 * rate;
    // The change is added up in a ring one window long: after each frame its first hop is final
    // and is written out, so no whole-length buffer is kept. The order of the sums is unchanged.
    let mut ol = filled(win, 0.0)?;
    let mut orr = filled(win, 0.0)?;
    let g = 1.0 / norm;
    let (mut e_in, mut e_out, mut peak) = (0.0, 0.0, 0.0f64);
    let (mut a1, mut a2) = (filled(nb, 0.0)?, filled(nb, 0.0)?);
    let (mut gl, mut gr) = (filled(nb, 1.0)?, filled(nb, 1.0)?);
    let mut mv = filled(nb, 0.0)?;
    let (mut xlr, mut xli, mut xrr, mut xri) = (filled(nb, 0.0)?, filled(nb, 0.0)?, filled(nb, 0.0)?, filled(nb, 0.0)?);
    let shape = |g: f64, gam: f64| -> f64 {
        // The time-smoothed SNR estimate, then the expansion below half gain, then the floor.
        let x2 = g * g * gam;
        let mut g = x2 / (1.0 + x2);
        if g < 0.5 {
            g = 0.5 * libm::pow(g * 2.0, ex);
        }
        if g < floor { floor } else { g }
    };
    for m in 0..nfr {
        let s = m * hop;
        frame(&xl, &xr, s, &w, &fft, &mut re, &mut im);
        for k in 0..nb {
            let (a, b, c, d) = split(&re, &im, k, win);
            xlr[k] = a;
            xli[k] = b;
            xrr[k] = c;
            xri[k] = d;
        }
        for k in 0..nb {
            if !model.act[k] {
                gl[k] = 1.0;
                gr[k] = 1.0;
                continue;
            }
            let beta = bk[k];
            let pl = xlr[k] * xlr[k] + xli[k] * xli[k];
            let pr = xrr[k] * xrr[k] + xri[k] * xri[k];
            if p.linked {
                let g = (pl + pr) / ((model.lam_l[k] + model.lam_r[k]) * sens + 1e-30);
                let mut xi = beta * a1[k] + (1.0 - beta) * (if g - 1.0 > 0.0 { g - 1.0 } else { 0.0 });
                if xi < xmin {
                    xi = xmin;
                }
                let gg = shape(lsa_gain(xi, g), g);
                a1[k] = gg * gg * g;
                gl[k] = gg;
                gr[k] = gg;
            } else {
                let g1 = pl / (model.lam_l[k] * sens + 1e-30);
                let g2 = pr / (model.lam_r[k] * sens + 1e-30);
                let mut x1 = beta * a1[k] + (1.0 - beta) * (if g1 - 1.0 > 0.0 { g1 - 1.0 } else { 0.0 });
                let mut x2 = beta * a2[k] + (1.0 - beta) * (if g2 - 1.0 > 0.0 { g2 - 1.0 } else { 0.0 });
                if x1 < xmin {
                    x1 = xmin;
                }
                if x2 < xmin {
                    x2 = xmin;
                }
                let ga = shape(lsa_gain(x1, g1), g1);
                let gb = shape(lsa_gain(x2, g2), g2);
                a1[k] = ga * ga * g1;
                a2[k] = gb * gb * g2;
                gl[k] = ga;
                gr[k] = gb;
            }
        }
        // Where this frame may change: everywhere, or inside the Treat areas with soft edges.
        let tc = m as f64 * hop as f64 + win as f64 / 2.0 - win as f64;
        let mut any = false;
        if treat.is_empty() {
            for v in mv.iter_mut() {
                *v = 1.0;
            }
            any = true;
        } else {
            for v in mv.iter_mut() {
                *v = 0.0;
            }
            for (ai, a) in treat.iter().enumerate() {
                let ft = soft(tc - a.from, edge) * soft(a.to - tc, edge);
                if ft < 1e-4 {
                    continue;
                }
                let mask = &masks[ai * nb..(ai + 1) * nb];
                for k in 0..nb {
                    let v = ft * mask[k];
                    if v > mv[k] {
                        mv[k] = v;
                        any = true;
                    }
                }
            }
        }
        if any {
            // Only the change, (G^M − 1) times the spectrum, packed back into one complex frame.
            for k in 0..nb {
                let mm = mv[k];
                let (mut dl, mut dr) = (0.0, 0.0);
                if mm > 0.0 {
                    dl = (if mm >= 0.9999 { gl[k] } else { libm::exp(mm * libm::log(gl[k])) }) - 1.0;
                    dr = if p.linked { dl } else { (if mm >= 0.9999 { gr[k] } else { libm::exp(mm * libm::log(gr[k])) }) - 1.0 };
                }
                let (ylr, yli, yrr, yri) = (dl * xlr[k], dl * xli[k], dr * xrr[k], dr * xri[k]);
                re[k] = ylr - yri;
                im[k] = yli + yrr;
                if k > 0 && k < nb - 1 {
                    let k2 = win - k;
                    re[k2] = ylr + yri;
                    im[k2] = -yli + yrr;
                }
            }
            fft.run(&mut re, &mut im, true);
            for i in 0..win {
                let at = (s + i) % win;
                ol[at] += re[i] * w[i];
                orr[at] += im[i] * w[i];
            }
        }
        // Padded samples s .. s + hop are now complete: write out the ones inside the clip.
        for q in s..s + hop {
            let at = q % win;
            if q >= win && q - win < n {
                let i = q - win;
                let yl = (l[i] as f64 + ol[at] * g) as f32;
                let yr = (rr[i] as f64 + orr[at] * g) as f32;
                out_l[i] = yl;
                if let Some(o) = out_r.as_deref_mut() {
                    o[i] = yr;
                }
                // The artifact's measures, of the output as it is kept (32 bits).
                let (xa, xb, ya, yb) = (l[i] as f64, rr[i] as f64, yl as f64, yr as f64);
                e_in += xa * xa + xb * xb;
                e_out += ya * ya + yb * yb;
                let d = libm::fabs(xa - ya).max(libm::fabs(xb - yb));
                if d > peak {
                    peak = d;
                }
            }
            ol[at] = 0.0;
            orr[at] = 0.0;
        }
    }
    // The noise inside the samples: with Treat areas, only where the samples meet them (an
    // overlap shorter than 20 ms or narrower than 1.05 in pitch is too small to read).
    let mut meas: Vec<Area> = Vec::new();
    meas.try_reserve_exact(noise.len().checked_mul(if treat.is_empty() { 1 } else { treat.len() })?).ok()?;
    if treat.is_empty() {
        meas.extend_from_slice(&noise);
    } else {
        for a in &noise {
            for b in &treat {
                let q = Area { noise: true, from: a.from.max(b.from), to: a.to.min(b.to), low: a.low.max(b.low), high: a.high.min(b.high) };
                if q.to - q.from > 0.02 * rate && q.high > q.low * 1.05 {
                    meas.push(q);
                }
            }
        }
    }
    let noise_db = if meas.is_empty() {
        f64::NAN
    } else {
        let before = area_energy(&xl, &xr, n, &meas, win, hop, rate, &fft, &w, &mut re, &mut im)?;
        let yl = Padded::new(&out_l[..n], win);
        let after = match out_r.as_deref() {
            Some(o) => area_energy(&yl, &Padded::new(&o[..n], win), n, &meas, win, hop, rate, &fft, &w, &mut re, &mut im)?,
            None => area_energy(&yl, &yl, n, &meas, win, hop, rate, &fft, &w, &mut re, &mut im)?,
        };
        10.0 * libm::log10((after + 1e-30) / (before + 1e-30))
    };
    if let Some(mut rows) = rows {
        model_rows(&model, win, win / 2, rate, &mut rows);
    }
    Some(Stats {
        noise_db,
        cover: model.cover,
        frames: model.frames,
        level_db: 10.0 * libm::log10((e_out + 1e-20) / (e_in + 1e-20)),
        // No measured pitch means nothing was learnt, so the output equals the input.
        modelled: model.cover > 0.0,
        removed_peak: peak,
    })
}

/// The rows of the display: per row, the bins it averages, or the two it interpolates and how far.
fn row_map(rows: usize, nd: usize, rate: f64, fmin: f64, fmax: f64) -> Option<Vec<(usize, usize, f64)>> {
    let nb = nd / 2 + 1;
    let df = rate / nd as f64;
    built(rows, |row| {
        let lo = fmin * libm::pow(fmax / fmin, row as f64 / rows as f64) / df;
        let hi = fmin * libm::pow(fmax / fmin, (row + 1) as f64 / rows as f64) / df;
        let a = { let c = libm::ceil(lo) as usize; if c < 1 { 1 } else { c } };
        let b = { let c = libm::ceil(hi) as i64 - 1; if c > nb as i64 - 1 { nb - 1 } else if c < 0 { 0 } else { c as usize } };
        if b >= a && hi - lo >= 1.0 {
            (a, b, -1.0)
        } else {
            let kc = clamp((lo + hi) / 2.0, 1.0, nb as f64 - 2.0);
            let i = libm::floor(kc) as usize;
            (i, i + 1, kc - i as f64)
        }
    })
}

/// One picture of the artifact's display spectrogram (its `specDisplay`): `a`, or `a − b` when
/// `b` is given, two channels.
struct Plane<'a> {
    a: (&'a [f32], &'a [f32]),
    b: Option<(&'a [f32], &'a [f32])>,
    out: &'a mut [u8],
}

/// The artifact's display spectrograms, one per plane: `cols × rows` bytes, row 0 the lowest on a
/// log axis from `fmin` to `fmax`, each −120..0 dB re a full-scale sine as 0..255; at `cols`
/// column centres spread over the input, read with the display window (half the analysis
/// window) and mirrored at the ends; both channels' powers averaged. False, writing nothing more,
/// when the memory cannot be had.
fn display(planes: &mut [Plane], rate: f64, cols: usize, rows: usize, fmin: f64, fmax: f64) -> bool {
    let Some(n) = planes.first().map(|p| p.a.0.len()) else { return true };
    let nd = window_for(rate).0 / 2;
    let nb = nd / 2 + 1;
    let (Some(fft), Some(w), Some(map), Some(mut re), Some(mut im), Some(mut pw)) = (Fft::try_new(nd), hann(nd), row_map(rows, nd, rate, fmin, fmax), filled(nd, 0.0f64), filled(nd, 0.0f64), filled(nb, 0.0f64)) else {
        return false;
    };
    let reference = (nd as f64 / 4.0) * (nd as f64 / 4.0);
    let per = if n > 1 { 2 * (n as i64 - 1) } else { 1 };
    for c in 0..cols {
        let s0 = js_round((c as f64 + 0.5) * n as f64 / cols as f64 - nd as f64 / 2.0) as i64;
        for pl in planes.iter_mut() {
            for i in 0..nd {
                let mut j = (s0 + i as i64).rem_euclid(per);
                if j >= n as i64 {
                    j = per - j;
                }
                let j = j.clamp(0, n as i64 - 1) as usize;
                let (vl, vr) = match pl.b {
                    Some((bl, br)) => (pl.a.0[j] as f64 - bl[j] as f64, pl.a.1[j] as f64 - br[j] as f64),
                    None => (pl.a.0[j] as f64, pl.a.1[j] as f64),
                };
                re[i] = vl * w[i];
                im[i] = vr * w[i];
            }
            fft.run(&mut re, &mut im, false);
            for k in 0..nb {
                let (a, b, cc, d) = split(&re, &im, k, nd);
                pw[k] = (a * a + b * b + cc * cc + d * d) * 0.5 / reference;
            }
            for (row, &(a, b, fr)) in map.iter().enumerate() {
                let db = if fr < 0.0 {
                    let mut s = 0.0;
                    for k in a..=b {
                        s += pw[k];
                    }
                    10.0 * libm::log10(s / (b - a + 1) as f64 + 1e-13)
                } else {
                    let d0 = 10.0 * libm::log10(pw[a] + 1e-13);
                    let d1 = 10.0 * libm::log10(pw[b] + 1e-13);
                    d0 + (d1 - d0) * fr
                };
                pl.out[row * cols + c] = clamp(js_round((db + 120.0) / 120.0 * 255.0), 0.0, 255.0) as u8;
            }
        }
    }
    true
}

/// The display spectrogram (p. 40): `cols` × `rows` bytes, rows on a log axis from `fmin` to
/// `fmax` (row 0 lowest), each byte −120..0 dB re a full-scale sine as 0..255. Mono sum of both
/// channels' powers. False, writing nothing, when there is nothing to read or no memory.
pub fn spectrogram(l: &[f32], r: Option<&[f32]>, rate: f64, cols: usize, rows: usize, fmin: f64, fmax: f64, out: &mut [u8]) -> bool {
    let n = l.len();
    if n < 2 || cols == 0 || rows == 0 || out.len() < cols * rows {
        return false;
    }
    display(&mut [Plane { a: (l, r.unwrap_or(l)), b: None, out }], rate, cols, rows, fmin, fmax)
}

/// The artifact's three pictures of a render (its `SPEC.orig`, `specY` and `specR`): the input
/// `x`, the output `y` and what was taken out `x − y`, each as `spectrogram` draws it (`cols ×
/// rows` bytes). Mono passes the same channel twice. Display only. False when the lengths do not
/// agree, there is nothing to read, or the memory cannot be had.
pub fn pictures(x: (&[f32], &[f32]), y: (&[f32], &[f32]), rate: f64, cols: usize, rows: usize, fmin: f64, fmax: f64, px: &mut [u8], py: &mut [u8], pr: &mut [u8]) -> bool {
    let n = x.0.len();
    let len = cols.saturating_mul(rows);
    if n < 2 || [x.1.len(), y.0.len(), y.1.len()].iter().any(|&m| m != n) || cols == 0 || rows == 0 || [px.len(), py.len(), pr.len()].iter().any(|&m| m < len) || !(rate > 0.0) || !(fmin > 0.0) || !(fmax > fmin) {
        return false;
    }
    display(&mut [Plane { a: x, b: None, out: px }, Plane { a: y, b: None, out: py }, Plane { a: x, b: Some(y), out: pr }], rate, cols, rows, fmin, fmax)
}

/// The Graph EQ artifact's analyser window: its 16384 samples at 48 kHz, rescaled to the nearest
/// power of two at `rate` (engine rule: windows are rescaled in milliseconds).
pub fn eq_window(rate: f64) -> usize {
    let target = 16_384.0 * rate / 48_000.0;
    let mut n = 256usize;
    while (n as f64) * libm::sqrt(2.0) < target && n < 1 << 17 {
        n <<= 1;
    }
    n
}

/// The Graph EQ artifact's analyser (its `specPlanes`), for the EQ's window: `cols` frames of
/// `eq_window(rate)` samples, Hann windowed, each centred on `(c + 0.5) × n / cols` and read round
/// the end as a loop (the artifact plays its signal as one); the Mid (L + R) / 2 and the Side
/// (L − R) / 2 from one complex FFT; `rows` rows on a log axis from `fmin` to `fmax`, a band average
/// where a row spans a bin or more, else the two nearest bins' powers interpolated; each byte
/// −120..0 dB re a full-scale sine as 0..255, row by row (`[row × cols + col]`). Display only,
/// never the render path. False, writing nothing, when there is nothing to read or no memory.
#[allow(clippy::too_many_arguments)]
pub fn eq_planes(l: &[f32], r: &[f32], rate: f64, cols: usize, rows: usize, fmin: f64, fmax: f64, pm: &mut [u8], ps: &mut [u8]) -> bool {
    let n = l.len().min(r.len());
    let len = cols.saturating_mul(rows);
    if n < 2 || cols == 0 || rows == 0 || pm.len() < len || ps.len() < len || !(rate > 0.0) || !(fmin > 0.0) || !(fmax > fmin) {
        return false;
    }
    let nd = eq_window(rate);
    let nb = nd / 2 + 1;
    let df = rate / nd as f64;
    let (Some(fft), Some(w)) = (Fft::try_new(nd), hann(nd)) else { return false };
    let reference = (nd as f64 / 4.0) * (nd as f64 / 4.0);
    let (Some(mut k0), Some(mut k1), Some(mut fr)) = (filled(rows, 0usize), filled(rows, 0usize), filled(rows, -1.0f64)) else { return false };
    for row in 0..rows {
        let lo = fmin * libm::pow(fmax / fmin, row as f64 / rows as f64) / df;
        let hi = fmin * libm::pow(fmax / fmin, (row + 1) as f64 / rows as f64) / df;
        let a = { let c = libm::ceil(lo) as usize; if c < 1 { 1 } else { c } };
        let b = { let c = libm::ceil(hi) as i64 - 1; if c > nb as i64 - 1 { nb - 1 } else if c < 0 { 0 } else { c as usize } };
        if b >= a && hi - lo >= 1.0 {
            k0[row] = a;
            k1[row] = b;
        } else {
            let kc = clamp((lo + hi) / 2.0, 1.0, nb as f64 - 2.0);
            let i = libm::floor(kc) as usize;
            k0[row] = i;
            k1[row] = i + 1;
            fr[row] = kc - i as f64;
        }
    }
    let byte = |db: f64| clamp(libm::round((db + 120.0) / 120.0 * 255.0), 0.0, 255.0) as u8;
    let (Some(mut re), Some(mut im), Some(mut pk), Some(mut sk)) = (filled(nd, 0.0f64), filled(nd, 0.0f64), filled(nb, 0.0f64), filled(nb, 0.0f64)) else { return false };
    for c in 0..cols {
        // Rounded as the artifact's Math.round rounds (a half up, also below zero).
        let s0 = libm::floor((c as f64 + 0.5) * n as f64 / cols as f64 - nd as f64 / 2.0 + 0.5) as i64;
        for i in 0..nd {
            let j = (s0 + i as i64).rem_euclid(n as i64) as usize;
            let (a, b) = (l[j] as f64, r[j] as f64);
            re[i] = (a + b) * 0.5 * w[i];
            im[i] = (a - b) * 0.5 * w[i];
        }
        fft.run(&mut re, &mut im, false);
        for k in 0..nb {
            let k2 = (nd - k) & (nd - 1);
            let (a, b) = ((re[k] + re[k2]) * 0.5, (im[k] - im[k2]) * 0.5);
            let (cc, d) = ((im[k] + im[k2]) * 0.5, (re[k] - re[k2]) * 0.5);
            pk[k] = (a * a + b * b) / reference;
            sk[k] = (cc * cc + d * d) / reference;
        }
        for row in 0..rows {
            let (a, b) = (k0[row], k1[row]);
            let (dm, ds) = if fr[row] < 0.0 {
                let (mut s, mut t) = (0.0, 0.0);
                for k in a..=b {
                    s += pk[k];
                    t += sk[k];
                }
                let m = (b - a + 1) as f64;
                (10.0 * libm::log10(s / m + 1e-13), 10.0 * libm::log10(t / m + 1e-13))
            } else {
                let f = fr[row];
                (10.0 * libm::log10(pk[a] * (1.0 - f) + pk[b] * f + 1e-13), 10.0 * libm::log10(sk[a] * (1.0 - f) + sk[b] * f + 1e-13))
            };
            pm[row * cols + c] = byte(dm);
            ps[row * cols + c] = byte(ds);
        }
    }
    true
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec;

    /// Seeded white noise (the demo's mulberry32 and Box–Muller), deterministic.
    fn noise(n: usize, seed: u32, level: f64) -> Vec<f64> {
        let mut a = seed;
        let mut rnd = || {
            a = a.wrapping_add(0x6D2B_79F5);
            let mut t = (a ^ (a >> 15)).wrapping_mul(1 | a);
            t = (t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t))) ^ t;
            ((t ^ (t >> 14)) as f64) / 4_294_967_296.0
        };
        (0..n)
            .map(|_| {
                let u = rnd().max(1e-9);
                level * libm::sqrt(-2.0 * libm::log(u)) * libm::cos(2.0 * PI * rnd())
            })
            .collect()
    }

    fn band_db(x: &[f32], rate: f64, f: f64, from: usize, to: usize) -> f64 {
        // Goertzel-like single-bin power, averaged over the stretch.
        let (mut re, mut im) = (0.0, 0.0);
        for (i, v) in x[from..to].iter().enumerate() {
            let a = 2.0 * PI * f * (from + i) as f64 / rate;
            re += *v as f64 * libm::cos(a);
            im += *v as f64 * libm::sin(a);
        }
        let n = (to - from) as f64;
        20.0 * libm::log10(libm::sqrt(re * re + im * im) * 2.0 / n + 1e-12)
    }

    /// A hum at 1 kHz with a noise floor all through, and a 300 Hz note from 1.5 s to 2.5 s.
    fn scene(rate: f64) -> Vec<f32> {
        scene_for(rate, 3.0)
    }

    /// The same scene, `secs` long.
    fn scene_for(rate: f64, secs: f64) -> Vec<f32> {
        let n = (secs * rate) as usize;
        let hiss = noise(n, 7, 0.003);
        (0..n)
            .map(|i| {
                let t = i as f64 / rate;
                let hum = 0.05 * libm::sin(2.0 * PI * 1000.0 * t);
                let note = if (1.5..2.5).contains(&t) { 0.3 * libm::sin(2.0 * PI * 300.0 * t) } else { 0.0 };
                (hum + note + hiss[i]) as f32
            })
            .collect()
    }

    #[test]
    fn a_planted_hum_is_learnt_and_removed_and_the_note_stays() {
        for rate in [44_100.0, 48_000.0] {
            let x = scene(rate);
            let n = x.len();
            let sample = Area { noise: true, from: 0.0, to: 1.2 * rate, low: 20.0, high: 22_000.0 };
            let mut y = vec![0.0f32; n];
            let st = render(&x, None, rate, &[sample], &Params::DEFAULT, &mut y, None, None).unwrap();
            assert!(st.modelled);
            let (a, b) = ((1.6 * rate) as usize, (2.4 * rate) as usize);
            let hum_before = band_db(&x, rate, 1000.0, a, b);
            let hum_after = band_db(&y, rate, 1000.0, a, b);
            assert!(hum_before - hum_after >= 18.0, "hum down by {} dB at {rate}", hum_before - hum_after);
            let note_before = band_db(&x, rate, 300.0, a, b);
            let note_after = band_db(&y, rate, 300.0, a, b);
            assert!(libm::fabs(note_before - note_after) <= 1.0, "note moved {} dB at {rate}", note_after - note_before);
            assert!(st.noise_db <= -15.0, "measured {}", st.noise_db);
        }
    }

    #[test]
    fn outside_a_treat_area_the_audio_is_untouched() {
        let rate = 48_000.0;
        let x = scene(rate);
        let n = x.len();
        let areas = [
            Area { noise: true, from: 0.0, to: 1.2 * rate, low: 20.0, high: 22_000.0 },
            Area { noise: false, from: 1.5 * rate, to: 2.5 * rate, low: 500.0, high: 2_000.0 },
        ];
        let mut y = vec![0.0f32; n];
        render(&x, None, rate, &areas, &Params::DEFAULT, &mut y, None, None).unwrap();
        // Well before the area (beyond the window and the edge), not one sample changed.
        let quiet_end = (1.5 * rate) as usize - 8192 - 4096;
        assert_eq!(&y[..quiet_end], &x[..quiet_end]);
        // Inside it the hum goes; the note below the area's pitch range stays.
        let (a, b) = ((1.7 * rate) as usize, (2.3 * rate) as usize);
        assert!(band_db(&x, rate, 1000.0, a, b) - band_db(&y, rate, 1000.0, a, b) >= 15.0);
        assert!(libm::fabs(band_db(&x, rate, 300.0, a, b) - band_db(&y, rate, 300.0, a, b)) <= 0.5);
    }

    #[test]
    fn same_bits_twice_and_no_sample_copies_the_input() {
        let rate = 48_000.0;
        let x = scene(rate);
        let (mut y1, mut y2) = (vec![0.0f32; x.len()], vec![0.0f32; x.len()]);
        let areas = [Area { noise: true, from: 0.0, to: rate, low: 20.0, high: 22_000.0 }];
        render(&x, None, rate, &areas, &Params::DEFAULT, &mut y1, None, None).unwrap();
        render(&x, None, rate, &areas, &Params::DEFAULT, &mut y2, None, None).unwrap();
        assert_eq!(y1, y2);
        let mut y3 = vec![0.0f32; x.len()];
        let st = render(&x, None, rate, &[], &Params::DEFAULT, &mut y3, None, None).unwrap();
        assert_eq!(y3, x);
        assert!(!st.modelled);
    }

    #[test]
    fn the_spectrogram_shows_the_hum_on_its_row() {
        let rate = 48_000.0;
        let x = scene(rate);
        let (cols, rows) = (64, 128);
        let mut out = vec![0u8; cols * rows];
        assert!(spectrogram(&x, None, rate, cols, rows, 20.0, 22_000.0, &mut out));
        assert!(!spectrogram(&x[..1], None, rate, cols, rows, 20.0, 22_000.0, &mut out), "nothing to read");
        let row = (libm::log(1000.0 / 20.0) / libm::log(22_000.0 / 20.0) * rows as f64) as usize;
        let at = |r: usize| out[r * cols + 10];
        assert!(at(row) > at(row + 20) + 40, "hum row {} vs {}", at(row), at(row + 20));
    }

    /// The Graph EQ artifact's analyser: its 16384-sample window at 44.1 and 48 kHz, rescaled.
    #[test]
    fn the_eq_analyser_window_is_the_artifacts() {
        assert_eq!(eq_window(48_000.0), 16_384);
        assert_eq!(eq_window(44_100.0), 16_384);
        assert_eq!(eq_window(96_000.0), 32_768);
    }

    /// A tone in the Mid reads on its row and nowhere an octave away; the same tone in the Side
    /// reads there instead. A tone of a whole number of periods reads the same at the ends as in
    /// the middle, because the artifact reads its signal as a loop.
    #[test]
    fn the_eq_analyser_shows_mid_and_side_as_the_artifact_does() {
        for rate in [44_100.0, 48_000.0] {
            let n = (3.0 * rate) as usize;
            let tone: Vec<f32> = (0..n).map(|i| (0.5 * libm::sin(2.0 * PI * 1000.0 * i as f64 / rate)) as f32).collect();
            let minus: Vec<f32> = tone.iter().map(|v| -v).collect();
            let (cols, rows) = (24, 360);
            let row = (libm::log(1000.0 / 10.0) / libm::log(24_000.0 / 10.0) * rows as f64) as usize;
            let far = row - 32; // an octave below
            let (mut pm, mut ps) = (vec![0u8; cols * rows], vec![0u8; cols * rows]);
            assert!(eq_planes(&tone, &tone, rate, cols, rows, 10.0, 24_000.0, &mut pm, &mut ps));
            let db = |b: u8| b as f64 / 255.0 * 120.0 - 120.0;
            for c in 0..cols {
                assert!(db(pm[row * cols + c]) > -20.0, "Mid at 1 kHz, column {c}: {}", db(pm[row * cols + c]));
                assert!(db(pm[far * cols + c]) < -100.0, "Mid an octave below, column {c}: {}", db(pm[far * cols + c]));
                assert_eq!(ps[row * cols + c], 0, "Side of a mono tone");
            }
            // The ends read as the middle.
            assert_eq!(pm[row * cols], pm[row * cols + cols / 2]);
            assert!(eq_planes(&tone, &minus, rate, cols, rows, 10.0, 24_000.0, &mut pm, &mut ps));
            assert!(db(ps[row * cols + 3]) > -20.0 && pm[row * cols + 3] == 0, "a tone in the Side");
        }
        let mut none = [0u8; 4];
        assert!(!eq_planes(&[0.0], &[0.0], 48_000.0, 2, 2, 10.0, 24_000.0, &mut none.clone(), &mut none));
    }

    /// The renders of 2026-12-11, before the Noise editor was rebuilt after the artifact: its
    /// measures, pictures and model rows are new, its sound is not (stereo left and right, and
    /// mono), at 44.1 and 48 kHz, linked and independent, with and without Treat areas.
    #[test]
    fn the_sound_is_what_it_was_before_the_artifact_rebuild() {
        let want: [(f64, &str, [u64; 3]); 8] = [
            (44_100.0, "whole", [0xc7c2be7f3fc4b47a, 0xd215797724861039, 0x3722f95b79bcc846]),
            (44_100.0, "treat", [0xd1e19cd1720ac0cd, 0xfc7fee48ca1fcd02, 0x2db6642fed22f388]),
            (44_100.0, "indep", [0x08559975f4725049, 0xf2efc8ee728809d2, 0x08559975f4725049]),
            (44_100.0, "both", [0x9de152cc027116b1, 0x8eac1252157ea64e, 0x27075e5700600c56]),
            (48_000.0, "whole", [0xe0e41658d5239284, 0x69e9283e92e2074a, 0xe130217ae06be295]),
            (48_000.0, "treat", [0x2a64ae95a403e55e, 0x933fd58059f85659, 0xafe8af9862698b67]),
            (48_000.0, "indep", [0x2f7f67bf9174a3e1, 0x10a2f31c9db397b9, 0x188bc90ed8ba9906]),
            (48_000.0, "both", [0x259da1a38869966f, 0x9f85738ec0efd696, 0x290b4b940ea6b31f]),
        ];
        for (rate, name, hashes) in want {
            let x = scene(rate);
            let n = x.len();
            let xr: Vec<f32> = x.iter().enumerate().map(|(i, v)| v * 0.8 + if i % 7 == 0 { 0.001 } else { 0.0 }).collect();
            let full = Area { noise: true, from: 0.0, to: 1.2 * rate, low: 20.0, high: 22_000.0 };
            let (areas, p): (Vec<Area>, Params) = match name {
                "whole" => (vec![full], Params::DEFAULT),
                "treat" => (vec![full, Area { noise: false, from: 1.5 * rate, to: 2.5 * rate, low: 500.0, high: 2_000.0 }], Params::DEFAULT),
                "indep" => (vec![Area { noise: true, from: 0.1 * rate, to: 1.0 * rate, low: 200.0, high: 3_000.0 }], Params { linked: false, extend: 0.0, reduction_db: 40.0, sensitivity_db: 3.0, smoothing_ms: 60.0, edge_ms: 120.0, edge_st: 2.0 }),
                _ => (vec![full, Area { noise: false, from: 0.5 * rate, to: 2.9 * rate, low: 10.0, high: 24_000.0 }, Area { noise: true, from: 2.6 * rate, to: 2.95 * rate, low: 900.0, high: 1_100.0 }], Params { reduction_db: 12.0, ..Params::DEFAULT }),
            };
            let (mut yl, mut yr) = (vec![0.0f32; n], vec![0.0f32; n]);
            render(&x, Some(&xr), rate, &areas, &p, &mut yl, Some(&mut yr), None).unwrap();
            let mut ym = vec![0.0f32; n];
            render(&x, None, rate, &areas, &p, &mut ym, None, None).unwrap();
            let got = [dsp_core::hash::fnv1a_f32(&yl), dsp_core::hash::fnv1a_f32(&yr), dsp_core::hash::fnv1a_f32(&ym)];
            assert_eq!(got, hashes, "{name} at {rate}");
        }
    }

    /// Renders `cases` of `scene_for` as the cases above (stereo left and right, then mono) and
    /// checks them against renders of 2026-12-11 from before the rebuild. The stereo renders also
    /// make the model rows, which must not change the sound.
    fn pinned(cases: &[(f64, &str, f64, [u64; 3])]) {
        let d = Params::DEFAULT;
        for &(rate, name, secs, hashes) in cases {
            let x = scene_for(rate, secs);
            let n = x.len();
            let xr: Vec<f32> = x.iter().enumerate().map(|(i, v)| v * 0.8 + if i % 7 == 0 { 0.001 } else { 0.0 }).collect();
            let full = Area { noise: true, from: 0.0, to: 1.2 * rate, low: 20.0, high: 22_000.0 };
            let at = |noise: bool, from: f64, to: f64, low: f64, high: f64| Area { noise, from: from * rate, to: to * rate, low, high };
            let (areas, p): (Vec<Area>, Params) = match name {
                "two_treats" => (vec![full, at(false, 0.2, 0.9, 300.0, 3_000.0), at(false, 1.5, 2.5, 500.0, 2_000.0), at(false, 2.0, 2.8, 4_000.0, 12_000.0)], Params { edge_ms: 120.0, edge_st: 2.0, ..d }),
                "overlap_noise" => (vec![at(true, 0.0, 0.6, 20.0, 2_000.0), at(true, 0.4, 1.2, 1_000.0, 22_000.0)], Params { extend: 2.5, ..d }),
                "short" => (vec![at(true, 0.5, 0.6, 20.0, 22_000.0)], d),
                "short_plus" => (vec![at(true, 0.5, 0.6, 300.0, 3_000.0), at(true, 0.0, 1.0, 5_000.0, 10_000.0), at(false, 1.4, 2.6, 100.0, 8_000.0)], Params { extend: 2.5, reduction_db: 30.0, linked: false, edge_ms: 0.0, edge_st: 0.0, ..d }),
                "long" => (vec![at(true, 0.0, 11.0, 20.0, 22_000.0)], d),
                _ => (vec![at(true, 0.0, 1.4, 20.0, 22_000.0), at(true, 3.0, 19.5, 20.0, 22_000.0), at(false, 1.0, 4.0, 200.0, 9_000.0), at(false, 10.0, 12.0, 20.0, 22_000.0)], Params { linked: false, ..d }),
            };
            let rows = 480;
            let (mut val, mut meas, mut cover) = (vec![0.0f32; rows], vec![0u8; rows], vec![0u8; rows]);
            let mr = ModelRows { fmin: 20.0, fmax: 22_000.0, val: &mut val, meas: &mut meas, cover: &mut cover };
            let (mut yl, mut yr) = (vec![0.0f32; n], vec![0.0f32; n]);
            render(&x, Some(&xr), rate, &areas, &p, &mut yl, Some(&mut yr), Some(mr)).unwrap();
            assert!(cover.iter().any(|c| *c == 1), "{name} at {rate}: the rows were made");
            let mut ym = vec![0.0f32; n];
            render(&x, None, rate, &areas, &p, &mut ym, None, None).unwrap();
            let got = [dsp_core::hash::fnv1a_f32(&yl), dsp_core::hash::fnv1a_f32(&yr), dsp_core::hash::fnv1a_f32(&ym)];
            assert_eq!(got, hashes, "{name} at {rate}");
        }
    }

    /// The paths the cases above miss: several Treat areas, Noise samples that overlap, and a
    /// sample shorter than one window (read at its centre).
    #[test]
    fn the_sound_is_what_it_was_on_the_paths_the_rebuild_rewrote() {
        pinned(&[
            (44_100.0, "two_treats", 3.0, [0x8449e97a823ca46c, 0x583fb325789536f1, 0x9ad6a5b81cee3d8a]),
            (44_100.0, "overlap_noise", 3.0, [0x3e08e68412f66463, 0x9e94a4f40f6a972a, 0x6ef884d5f2dfdf29]),
            (44_100.0, "short", 3.0, [0x1f01c5e6e4516c70, 0xcad922e78531e53c, 0x1fc500d5f82cc16a]),
            (44_100.0, "short_plus", 3.0, [0x2d854ed36508c962, 0x6962c18fa96c2951, 0x2d854ed36508c962]),
            (48_000.0, "two_treats", 3.0, [0xf7028c30236149df, 0xab90487878bbf5d0, 0x1e573ebb8a2df176]),
            (48_000.0, "overlap_noise", 3.0, [0x019d1e8732303452, 0xfafad131ba114624, 0xf0378994e6d5d2af]),
            (48_000.0, "short", 3.0, [0x38e910ff35325419, 0xf5956d72050dfa23, 0xabdcf273c175a8e2]),
            (48_000.0, "short_plus", 3.0, [0xfa163b89bac6b8c7, 0x4c8da9a78243c5fa, 0xfa163b89bac6b8c7]),
        ]);
    }

    /// An 11 s sample, read every second frame.
    #[test]
    fn the_sound_is_what_it_was_with_a_long_sample() {
        pinned(&[
            (44_100.0, "long", 12.0, [0xe6c82cb2d4bb7d50, 0xde723dea16e832d6, 0x87def432d0e89128]),
            (48_000.0, "long", 12.0, [0x3a9ab22f700db578, 0x01ba23503c1a350a, 0x3ab204211401ad02]),
        ]);
    }

    /// Samples of 1.4 and 16.5 s, read every third frame, with two Treat areas.
    #[test]
    fn the_sound_is_what_it_was_with_longer_samples() {
        pinned(&[(44_100.0, "long_treat", 20.0, [0x15109acec2952f57, 0xcefc6f12a30f387b, 0x15109acec2952f57])]);
    }

    /// The same at 48 kHz.
    #[test]
    fn the_sound_is_what_it_was_with_longer_samples_at_48k() {
        pinned(&[(48_000.0, "long_treat", 20.0, [0x35b889170709973d, 0x1ee60f9bafad5d9a, 0x35b889170709973d])]);
    }

    /// The artifact's measures: with Treat areas the noise is read only where the samples meet
    /// them, and not at all when they do not; the overall level and the peak of what was taken
    /// out are of the output as it is kept.
    #[test]
    fn the_measures_are_the_artifacts() {
        let rate = 48_000.0;
        let x = scene(rate);
        let n = x.len();
        let sample = Area { noise: true, from: 0.0, to: 1.2 * rate, low: 20.0, high: 22_000.0 };
        // A Treat area that misses the sample in time: nothing to read there, and the sample
        // itself comes out as it went in.
        let apart = Area { noise: false, from: 1.6 * rate, to: 2.4 * rate, low: 20.0, high: 22_000.0 };
        let mut y = vec![0.0f32; n];
        let st = render(&x, None, rate, &[sample, apart], &Params::DEFAULT, &mut y, None, None).unwrap();
        assert!(st.noise_db.is_nan(), "{}", st.noise_db);
        assert!(st.modelled);
        // One that meets it over the hum's pitches only reads the noise there.
        let band = Area { noise: false, from: 0.0, to: 3.0 * rate, low: 700.0, high: 1_400.0 };
        let st = render(&x, None, rate, &[sample, band], &Params::DEFAULT, &mut y, None, None).unwrap();
        assert!(st.noise_db <= -15.0, "{}", st.noise_db);
        let (mut e_in, mut e_out, mut pk) = (0.0f64, 0.0f64, 0.0f64);
        for i in 0..n {
            e_in += 2.0 * (x[i] as f64) * (x[i] as f64);
            e_out += 2.0 * (y[i] as f64) * (y[i] as f64);
            pk = pk.max(libm::fabs(x[i] as f64 - y[i] as f64));
        }
        assert_eq!(st.level_db, 10.0 * libm::log10((e_out + 1e-20) / (e_in + 1e-20)));
        assert_eq!(st.removed_peak, pk);
        assert!(pk > 0.01 && pk < 0.2, "{pk}");
        // No sample: nothing measured, nothing taken out.
        let st = render(&x, None, rate, &[band], &Params::DEFAULT, &mut y, None, None).unwrap();
        assert!(st.noise_db.is_nan() && !st.modelled && st.removed_peak == 0.0 && st.level_db == 0.0);
    }

    /// The model as display rows: measured where the sample reached, reached up to an octave
    /// beyond it with Extend, and level with the hiss it learnt.
    #[test]
    fn the_model_rows_show_where_it_was_measured_and_extended() {
        let rate = 48_000.0;
        let x = scene(rate);
        let n = x.len();
        let sample = Area { noise: true, from: 0.0, to: 1.2 * rate, low: 1_000.0, high: 4_000.0 };
        let rows = 360;
        let (mut val, mut meas, mut cover) = (vec![0.0f32; rows], vec![0u8; rows], vec![0u8; rows]);
        let mut y = vec![0.0f32; n];
        let mr = ModelRows { fmin: 20.0, fmax: 22_000.0, val: &mut val, meas: &mut meas, cover: &mut cover };
        render(&x, None, rate, &[sample], &Params::DEFAULT, &mut y, None, Some(mr)).unwrap();
        let row = |f: f64| (libm::log(f / 20.0) / libm::log(22_000.0 / 20.0) * rows as f64) as usize;
        assert_eq!((meas[row(2_000.0)], cover[row(2_000.0)]), (1, 1));
        assert_eq!((meas[row(600.0)], cover[row(600.0)]), (0, 1), "within an octave below");
        assert_eq!((meas[row(7_000.0)], cover[row(7_000.0)]), (0, 1), "within an octave above");
        assert_eq!(cover[row(200.0)], 0, "beyond the octave");
        assert_eq!(cover[row(12_000.0)], 0, "beyond the octave");
        // White noise of 0.003 RMS at the display window: about −81 dB re a full-scale sine per
        // bin (its power per bin, 0.003² × 1.5 × 4096 / 4 with the Hann window's 0.375, over
        // (4096 / 4)²).
        let db = val[row(2_000.0)];
        assert!((db - -81.0).abs() < 3.0, "{db}");
    }

    /// The three pictures: the input is the spectrogram's, what was taken out shows the hum and
    /// not the note, and a render that took nothing out leaves that picture empty.
    #[test]
    fn the_pictures_show_input_output_and_what_was_taken_out() {
        let rate = 48_000.0;
        let x = scene(rate);
        let n = x.len();
        let mut y = vec![0.0f32; n];
        let sample = Area { noise: true, from: 0.0, to: 1.2 * rate, low: 20.0, high: 22_000.0 };
        render(&x, None, rate, &[sample], &Params::DEFAULT, &mut y, None, None).unwrap();
        let (cols, rows) = (64, 128);
        let (mut px, mut py, mut pr, mut sg) = (vec![0u8; cols * rows], vec![0u8; cols * rows], vec![0u8; cols * rows], vec![0u8; cols * rows]);
        assert!(pictures((&x, &x), (&y, &y), rate, cols, rows, 20.0, 22_000.0, &mut px, &mut py, &mut pr));
        assert!(spectrogram(&x, None, rate, cols, rows, 20.0, 22_000.0, &mut sg));
        assert_eq!(px, sg);
        let hum = (libm::log(1000.0 / 20.0) / libm::log(22_000.0 / 20.0) * rows as f64) as usize;
        let note = (libm::log(300.0 / 20.0) / libm::log(22_000.0 / 20.0) * rows as f64) as usize;
        let c = 42; // inside the note, 1.5 to 2.5 s
        assert!(py[hum * cols + c] + 40 < px[hum * cols + c], "the hum went down");
        assert!(pr[hum * cols + c] + 6 >= px[hum * cols + c], "and is what was taken out");
        assert!(pr[note * cols + c] + 60 < px[note * cols + c], "the note was not taken out");
        assert!(pictures((&x, &x), (&x, &x), rate, cols, rows, 20.0, 22_000.0, &mut px, &mut py, &mut pr));
        assert!(pr.iter().all(|&b| b == 0));
        assert!(!pictures((&x, &x), (&y[1..], &y[1..]), rate, cols, rows, 20.0, 22_000.0, &mut px, &mut py, &mut pr));
    }

    /// A render that cannot have its memory says so instead of aborting.
    #[test]
    fn a_buffer_that_cannot_be_had_is_refused() {
        assert!(filled(usize::MAX / 8, 0.0f64).is_none());
        assert!(built(usize::MAX / 8, |i| i as f64).is_none());
        assert!(Fft::try_new(8).is_some());
    }
}
