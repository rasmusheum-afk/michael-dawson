//! The Noise editor (draft pp. 40–42; docs/spec/modules/noise-editor.md), ported from the
//! spectrogram noise editor demo and made deterministic: libm maths, fixed summation order, and a
//! window rescaled from the demo's 48 kHz to the project's rate. A noise model is learnt from the
//! Noise sample areas (a robust mean of each bin's power over the frames inside them, smoothed
//! where neighbouring bins agree, extended beyond the sampled pitches by up to `extend` octaves);
//! then each frame's gain per bin is the log-spectral amplitude estimate with a decision-directed
//! a-priori SNR, held by the smoothing time and limited by the reduction. Only the change is added
//! back, and only inside the Treat areas (all of the clip when there are none), with soft edges in
//! time and pitch, so audio outside them is returned untouched.
#![allow(clippy::too_many_arguments, clippy::needless_range_loop)]
extern crate alloc;
use alloc::vec;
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

/// What the render measured (the result tiles, p. 41).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Stats {
    /// Noise reduction measured inside the noise sample, in dB (positive is quieter).
    pub reduction_db: f64,
    /// The share of pitches the sample measured, 0 to 1.
    pub cover: f64,
    /// Independent frames behind a typical measured pitch.
    pub frames: f64,
    /// Overall level change, in dB.
    pub level_db: f64,
    /// Whether a model was learnt at all (there was a noise sample).
    pub modelled: bool,
}

const FIRST_HZ: f64 = 20.5;
const LAST_HZ: f64 = 21_900.0;
const MIN_FRAMES: usize = 3;
const MAX_FRAMES: usize = 700;

/// The analysis window: the demo's 8192 samples at 48 kHz, rescaled to the nearest power of two
/// at `rate` (engine rule: windows are rescaled in milliseconds), with a hop of a sixteenth.
pub fn window_for(rate: f64) -> (usize, usize) {
    let target = 8192.0 * rate / 48_000.0;
    let mut n = 256usize;
    while (n as f64) * libm::sqrt(2.0) < target && n < 1 << 16 {
        n <<= 1;
    }
    (n, n / 16)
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

fn hann(n: usize) -> Vec<f64> {
    (0..n).map(|i| 0.5 - 0.5 * libm::cos(2.0 * PI * i as f64 / n as f64)).collect()
}

fn clamp(v: f64, a: f64, b: f64) -> f64 {
    if v < a { a } else if v > b { b } else { v }
}

/// A soft step: 0 below −w/2, 1 above w/2, a raised sine between (the demo's `smooth`).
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

struct Collected {
    nu: usize,
    nb: usize,
    pl: Vec<f64>,
    pr: Vec<f64>,
    covered: Vec<bool>,
    stride: usize,
}

/// The frames inside the noise areas, with the bins each may contribute to.
fn collect(xl: &Padded, xr: &Padded, n_in: usize, areas: &[&Area], win: usize, hop: usize, rate: f64, fft: &Fft, w: &[f64]) -> Collected {
    let nfr = frames(n_in, win, hop);
    let nb = win / 2 + 1;
    let mut flag = vec![usize::MAX; nfr];
    let mut list: Vec<(usize, Vec<usize>)> = Vec::new();
    for (ri, a) in areas.iter().enumerate() {
        let mut ms: Vec<usize> = Vec::new();
        for m in 0..nfr {
            let st = m as f64 * hop as f64 - win as f64;
            if st >= a.from && st + win as f64 <= a.to {
                ms.push(m);
            }
        }
        if ms.is_empty() {
            for m in 0..nfr {
                let tc = m as f64 * hop as f64 - win as f64 / 2.0;
                if tc >= a.from && tc <= a.to {
                    ms.push(m);
                }
            }
        }
        for m in ms {
            if flag[m] == usize::MAX {
                flag[m] = list.len();
                list.push((m, Vec::new()));
            }
            list[flag[m]].1.push(ri);
        }
    }
    let stride = if list.len() > MAX_FRAMES { list.len().div_ceil(MAX_FRAMES) } else { 1 };
    let used: Vec<&(usize, Vec<usize>)> = list.iter().enumerate().filter(|(i, _)| i % stride == 0).map(|(_, f)| f).collect();
    let nu = used.len();
    let mut pl = vec![0.0; nu * nb];
    let mut pr = vec![0.0; nu * nb];
    let mut covered = vec![false; nu * nb];
    let bins: Vec<(usize, usize)> = areas.iter().map(|a| region_bins(a, win, rate)).collect();
    let mut re = vec![0.0; win];
    let mut im = vec![0.0; win];
    for (u, (m, rs)) in used.iter().enumerate() {
        let s = m * hop;
        for i in 0..win {
            re[i] = xl.at(s + i) * w[i];
            im[i] = xr.at(s + i) * w[i];
        }
        fft.run(&mut re, &mut im, false);
        let o = u * nb;
        for k in 0..nb {
            let (a, b, c, d) = split(&re, &im, k, win);
            pl[o + k] = a * a + b * b;
            pr[o + k] = c * c + d * d;
        }
        for &ri in rs {
            let (a, b) = bins[ri];
            for k in a..=b {
                covered[o + k] = true;
            }
        }
    }
    Collected { nu, nb, pl, pr, covered, stride }
}

const CAPK: f64 = 4.0;

/// A mean that is not pulled up by the odd loud frame: values above four medians are capped,
/// and the cap's bias on exponential data is divided out.
fn robust_mean(v: &mut [f64]) -> f64 {
    v.sort_by(|a, b| a.total_cmp(b));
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
    act: Vec<bool>,
    cover: f64,
    frames: f64,
}

fn estimate(c: &Collected, hop: usize, win: usize, extend: f64) -> Model {
    let nb = c.nb;
    let mut lam_l = vec![0.0; nb];
    let mut lam_r = vec![0.0; nb];
    let mut meas = vec![false; nb];
    let mut neff = vec![0.0; nb];
    let mut bl = vec![0.0; c.nu];
    let mut br = vec![0.0; c.nu];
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
    // Bins that agree with their neighbours (as noise does) are averaged with them; a line is kept.
    let smooth = |lam: &[f64]| -> Vec<f64> {
        let mut o = vec![0.0; nb];
        for k in 0..nb {
            if !meas[k] {
                o[k] = lam[k];
                continue;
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
            o[k] = libm::exp(a * libm::log(m + 1e-30) + (1.0 - a) * libm::log(lam[k] + 1e-30));
        }
        o
    };
    let mut sl = smooth(&lam_l);
    let mut sr = smooth(&lam_r);
    let mut act = vec![false; nb];
    let first = meas.iter().position(|&m| m);
    if first.is_some() {
        let lf = |k: usize| libm::log2(if k == 0 { 0.5 } else { k as f64 });
        let fill = |lam: &mut [f64], act: &mut [bool], mark: bool| {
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
                if mark {
                    let dp = p.map_or(1e9, |p| lf(k) - lf(p));
                    let dq = q.map_or(1e9, |q| lf(q) - lf(k));
                    if (if dp < dq { dp } else { dq }) <= extend {
                        act[k] = true;
                    }
                }
            }
        };
        for k in 0..nb {
            if meas[k] {
                act[k] = true;
            }
        }
        fill(&mut sl, &mut act, true);
        let mut dummy = vec![false; nb];
        fill(&mut sr, &mut dummy, false);
    }
    let mut nm: Vec<f64> = (0..nb).filter(|&k| meas[k]).map(|k| neff[k]).collect();
    nm.sort_by(|a, b| a.total_cmp(b));
    let frames = if nm.is_empty() { 0.0 } else { nm[nm.len() >> 1] };
    Model { lam_l: sl, lam_r: sr, act, cover: nm.len() as f64 / nb as f64, frames }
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

fn area_energy(c: &Collected) -> f64 {
    let mut e = 0.0;
    for u in 0..c.nu {
        for k in 0..c.nb {
            if c.covered[u * c.nb + k] {
                e += c.pl[u * c.nb + k] + c.pr[u * c.nb + k];
            }
        }
    }
    e / (if c.nu > 0 { c.nu as f64 } else { 1.0 })
}

/// Render the Noise editor over one or two channels (`r` None for mono; the right then follows
/// the left). Outputs are the input's length. With no Noise sample the input is copied.
pub fn render(l: &[f32], r: Option<&[f32]>, rate: f64, areas: &[Area], p: &Params, out_l: &mut [f32], out_r: Option<&mut [f32]>) -> Stats {
    let n = l.len();
    let rr = r.unwrap_or(l);
    out_l[..n].copy_from_slice(l);
    let mut out_r = out_r;
    if let Some(o) = out_r.as_deref_mut() {
        o[..n].copy_from_slice(rr);
    }
    let noise: Vec<&Area> = areas.iter().filter(|a| a.noise).collect();
    let treat: Vec<&Area> = areas.iter().filter(|a| !a.noise).collect();
    if noise.is_empty() || n < 2 {
        return Stats::default();
    }
    let (win, hop) = window_for(rate);
    let nb = win / 2 + 1;
    let nfr = frames(n, win, hop);
    let fft = Fft::new(win);
    let w = hann(win);
    let norm = 0.375 * win as f64 / hop as f64;
    let xl = Padded::new(l, win);
    let xr = Padded::new(rr, win);
    let col = collect(&xl, &xr, n, &noise, win, hop, rate, &fft, &w);
    let model = estimate(&col, hop, win, p.extend);
    let sens = libm::pow(10.0, p.sensitivity_db / 10.0);
    let floor = libm::pow(10.0, -p.reduction_db / 20.0);
    let xmin = floor * floor;
    let ex = { let e = (p.reduction_db - 6.0) / 8.0; if e > 1.0 { e } else { 1.0 } };
    let bk: Vec<f64> = (0..nb)
        .map(|k| {
            let f = (if k == 0 { 0.5 } else { k as f64 }) * rate / win as f64;
            libm::exp(-(hop as f64) / rate / (p.smoothing_ms / 1000.0 * (1.0 + 0.5 * clamp(libm::log2(400.0 / f), 0.0, 3.0))))
        })
        .collect();
    // Treat areas' pitch edges, per bin.
    let df = rate / win as f64;
    let masks: Vec<Vec<f64>> = treat
        .iter()
        .map(|a| (0..nb).map(|k| {
            let f = (if k == 0 { 0.5 } else { k as f64 }) * df;
            soft(12.0 * libm::log2(f / a.low), p.edge_st) * soft(12.0 * libm::log2(a.high / f), p.edge_st)
        }).collect())
        .collect();
    let edge = p.edge_ms / 1000.0 * rate;
    // The change is added up in a ring one window long: after each frame its first hop is final
    // and is written out, so no whole-length buffer is kept. The order of the sums is unchanged.
    let mut ol = vec![0.0; win];
    let mut orr = vec![0.0; win];
    let g = 1.0 / norm;
    let (mut e_in, mut e_out) = (0.0, 0.0);
    let mut re = vec![0.0; win];
    let mut im = vec![0.0; win];
    let (mut a1, mut a2) = (vec![0.0; nb], vec![0.0; nb]);
    let (mut gl, mut gr) = (vec![1.0; nb], vec![1.0; nb]);
    let mut mv = vec![0.0; nb];
    let (mut xlr, mut xli, mut xrr, mut xri) = (vec![0.0; nb], vec![0.0; nb], vec![0.0; nb], vec![0.0; nb]);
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
        for i in 0..win {
            re[i] = xl.at(s + i) * w[i];
            im[i] = xr.at(s + i) * w[i];
        }
        fft.run(&mut re, &mut im, false);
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
            for (a, mask) in treat.iter().zip(masks.iter()) {
                let ft = soft(tc - a.from, edge) * soft(a.to - tc, edge);
                if ft < 1e-4 {
                    continue;
                }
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
                let yl = l[i] as f64 + ol[at] * g;
                let yr = rr[i] as f64 + orr[at] * g;
                out_l[i] = yl as f32;
                if let Some(o) = out_r.as_deref_mut() {
                    o[i] = yr as f32;
                }
                e_in += l[i] as f64 * l[i] as f64 + rr[i] as f64 * rr[i] as f64;
                e_out += yl * yl + yr * yr;
            }
            ol[at] = 0.0;
            orr[at] = 0.0;
        }
    }
    // Measured inside the sample: the same frames and bins the model was learnt from.
    let yl = Padded::new(&out_l[..n], win);
    let after = match out_r.as_deref() {
        Some(o) => collect(&yl, &Padded::new(&o[..n], win), n, &noise, win, hop, rate, &fft, &w),
        None => collect(&yl, &yl, n, &noise, win, hop, rate, &fft, &w),
    };
    let (eb, ea) = (area_energy(&col), area_energy(&after));
    Stats {
        reduction_db: 10.0 * libm::log10((eb + 1e-30) / (ea + 1e-30)),
        cover: model.cover,
        frames: model.frames,
        level_db: 10.0 * libm::log10((e_out + 1e-30) / (e_in + 1e-30)),
        // No measured pitch means nothing was learnt, so the output equals the input.
        modelled: model.cover > 0.0,
    }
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
/// never the render path. False, writing nothing, when there is nothing to read.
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
    let fft = Fft::new(nd);
    let w = hann(nd);
    let reference = (nd as f64 / 4.0) * (nd as f64 / 4.0);
    let mut k0 = vec![0usize; rows];
    let mut k1 = vec![0usize; rows];
    let mut fr = vec![-1.0; rows];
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
    let mut re = vec![0.0; nd];
    let mut im = vec![0.0; nd];
    let mut pk = vec![0.0; nb];
    let mut sk = vec![0.0; nb];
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

/// The display spectrogram (p. 40): `cols` × `rows` bytes, rows on a log axis from `fmin` to
/// `fmax` (row 0 lowest), each byte −120..0 dB re a full-scale sine as 0..255. Mono sum of both
/// channels' powers.
pub fn spectrogram(l: &[f32], r: Option<&[f32]>, rate: f64, cols: usize, rows: usize, fmin: f64, fmax: f64, out: &mut [u8]) {
    let n = l.len();
    if n < 2 || cols == 0 || rows == 0 || out.len() < cols * rows {
        return;
    }
    let rr = r.unwrap_or(l);
    let nd = { let (w, _) = window_for(rate); w / 2 };
    let nb = nd / 2 + 1;
    let df = rate / nd as f64;
    let fft = Fft::new(nd);
    let w = hann(nd);
    let reference = (nd as f64 / 4.0) * (nd as f64 / 4.0);
    // Each row's bins: a band average where it spans a bin or more, else interpolated.
    let mut k0 = vec![0usize; rows];
    let mut k1 = vec![0usize; rows];
    let mut fr = vec![-1.0; rows];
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
    let per = if n > 1 { 2 * (n as i64 - 1) } else { 1 };
    let mut re = vec![0.0; nd];
    let mut im = vec![0.0; nd];
    let mut pw = vec![0.0; nb];
    for c in 0..cols {
        let s0 = libm::round((c as f64 + 0.5) * n as f64 / cols as f64 - nd as f64 / 2.0) as i64;
        for i in 0..nd {
            let mut j = (s0 + i as i64).rem_euclid(per);
            if j >= n as i64 {
                j = per - j;
            }
            let j = j.clamp(0, n as i64 - 1) as usize;
            re[i] = l[j] as f64 * w[i];
            im[i] = rr[j] as f64 * w[i];
        }
        fft.run(&mut re, &mut im, false);
        for k in 0..nb {
            let (a, b, cc, d) = split(&re, &im, k, nd);
            pw[k] = (a * a + b * b + cc * cc + d * d) * 0.5 / reference;
        }
        for row in 0..rows {
            let (a, b) = (k0[row], k1[row]);
            let db = if fr[row] < 0.0 {
                let mut s = 0.0;
                for k in a..=b {
                    s += pw[k];
                }
                10.0 * libm::log10(s / (b - a + 1) as f64 + 1e-13)
            } else {
                let d0 = 10.0 * libm::log10(pw[a] + 1e-13);
                let d1 = 10.0 * libm::log10(pw[b] + 1e-13);
                d0 + (d1 - d0) * fr[row]
            };
            out[row * cols + c] = clamp(libm::round((db + 120.0) / 120.0 * 255.0), 0.0, 255.0) as u8;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let n = (3.0 * rate) as usize;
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
            let st = render(&x, None, rate, &[sample], &Params::DEFAULT, &mut y, None);
            assert!(st.modelled);
            let (a, b) = ((1.6 * rate) as usize, (2.4 * rate) as usize);
            let hum_before = band_db(&x, rate, 1000.0, a, b);
            let hum_after = band_db(&y, rate, 1000.0, a, b);
            assert!(hum_before - hum_after >= 18.0, "hum down by {} dB at {rate}", hum_before - hum_after);
            let note_before = band_db(&x, rate, 300.0, a, b);
            let note_after = band_db(&y, rate, 300.0, a, b);
            assert!(libm::fabs(note_before - note_after) <= 1.0, "note moved {} dB at {rate}", note_after - note_before);
            assert!(st.reduction_db >= 15.0, "measured {}", st.reduction_db);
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
        render(&x, None, rate, &areas, &Params::DEFAULT, &mut y, None);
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
        render(&x, None, rate, &areas, &Params::DEFAULT, &mut y1, None);
        render(&x, None, rate, &areas, &Params::DEFAULT, &mut y2, None);
        assert_eq!(y1, y2);
        let mut y3 = vec![0.0f32; x.len()];
        let st = render(&x, None, rate, &[], &Params::DEFAULT, &mut y3, None);
        assert_eq!(y3, x);
        assert!(!st.modelled);
    }

    #[test]
    fn the_spectrogram_shows_the_hum_on_its_row() {
        let rate = 48_000.0;
        let x = scene(rate);
        let (cols, rows) = (64, 128);
        let mut out = vec![0u8; cols * rows];
        spectrogram(&x, None, rate, cols, rows, 20.0, 22_000.0, &mut out);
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
}
