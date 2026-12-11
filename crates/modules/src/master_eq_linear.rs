//! The Master EQ after the owner's Master EQ artifact (owner's notes, 2026-12-10: "All FX should
//! closely match their corresponding artifacts both in processing and interface";
//! `reference/demos/master-eq.html`, its EQDSP): linear-phase static and dynamic bands, rendered
//! as zero-phase STFT filtering, with the artifact's numbers and its 32-bit stores (its
//! Float32Array buffers and FFT twiddles), so a loop renders the artifact's samples.
//!
//! Analysis: sixth-octave band levels (58 bands, centres 25 Hz to 18.1 kHz) per 16384-sample
//! Hann frame every 100 ms, of Mid = (L + R)/√2 and Side = (L − R)/√2, or of the signal alone in
//! mono. Bands: analog-prototype magnitudes (RBJ bell and shelves, Butterworth cuts of 12, 24 or
//! 48 dB per octave) summed on a 1536-point log grid and applied to every bin. Left/Right gives
//! both channels the bands on Both; Mid/Side gives Mid the bands on Both and Mid and Side those on
//! Both and Side; mono gives its one signal the bands on Both and Mid. A dynamic bell or shelf
//! moves from its gain by its range as its region's level (the three analysis bands around it,
//! on the path it acts on) crosses the threshold through a 6 dB knee, with the artifact's quick
//! release and short look-ahead.
//!
//! Departures, logged in docs/spec/gaps.md ("Master EQ after the Master EQ artifact, the sound"):
//! a song is analysed as the artifact analyses an uploaded track (frames inside it, the first
//! centred half a window in) and filtered with silence outside it, where the artifact's loop
//! wraps, and its dynamic bands start from rest at the song's start instead of carrying the
//! loop's end round; windows are the powers of two nearest the artifact's at 48 kHz, the analysis
//! hop 100 ms at any rate, levels read at every rate as at 48 kHz, and the curve reaches the
//! Nyquist frequency above 48 kHz; the final quality only (the artifact's draft previews it).
//! Match loudness and Output are applied after the EQ, as the artifact plays them, and so are in
//! what the master renders and exports (every module's auto-gain, owner's notes, 2026-12-10).

use core::f64::consts::{FRAC_1_SQRT_2 as SQ, PI, SQRT_2};
extern crate alloc;
use crate::master_eq::Path;
use crate::noise::{built, filled};
use alloc::vec::Vec;
use dsp_core::loudness;

/// Analysis bands (the artifact's NB).
pub const NB: usize = 58;
/// Points on the curve's log grid (the artifact's GN).
pub const GN: usize = 1536;
/// The level an empty band reads, dB (the artifact's FLOOR: 10 log10 of its 1e-14).
pub const FLOOR: f64 = -140.0;
const TAU: f64 = PI * 2.0;
/// The most a loudness match moves the output (the artifact's clamp).
pub const MATCH_MAX_DB: f64 = 12.0;

/// JavaScript's `Math.round` for the values used here: halves go up.
fn js_round(x: f64) -> f64 {
    libm::floor(x + 0.5)
}

/// V8's `Math.log10`, which is fdlibm's `e_log10.c` (Rust's libm has FreeBSD's later rewrite,
/// which can differ in the last bit): n·log10(2) in two parts plus log(x)/ln 10 of the mantissa.
pub fn js_log10(x: f64) -> f64 {
    // fdlibm's constants, by their bits.
    let two54 = f64::from_bits(0x4350_0000_0000_0000);
    let ivln10 = f64::from_bits(0x3FDB_CB7B_1526_E50E);
    let log10_2hi = f64::from_bits(0x3FD3_4413_509F_6000);
    let log10_2lo = f64::from_bits(0x3D59_FEF3_11F1_2B36);
    let mut x = x;
    let bits = x.to_bits();
    let mut hx = (bits >> 32) as u32 as i32;
    let lx = bits as u32;
    let mut k: i32 = 0;
    if hx < 0x0010_0000 {
        if ((hx & 0x7fff_ffff) as u32 | lx) == 0 {
            return f64::NEG_INFINITY;
        }
        if hx < 0 {
            return f64::NAN;
        }
        k -= 54;
        x *= two54;
        hx = (x.to_bits() >> 32) as u32 as i32;
    }
    if hx >= 0x7ff0_0000 {
        return x + x;
    }
    if hx == 0x3ff0_0000 && (x.to_bits() as u32) == 0 {
        return 0.0;
    }
    k += (hx >> 20) - 1023;
    let i = ((k as u32) & 0x8000_0000) >> 31;
    hx = (hx & 0x000f_ffff) | ((0x3ff - i as i32) << 20);
    let y = (k + i as i32) as f64;
    x = f64::from_bits(((hx as u32 as u64) << 32) | (x.to_bits() & 0xffff_ffff));
    let z = y * log10_2lo + ivln10 * libm::log(x);
    z + y * log10_2hi
}

/// A band's shape (the artifact's `type`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Bell,
    LowShelf,
    HighShelf,
    LowCut,
    HighCut,
}

/// One band (the artifact's node).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Node {
    pub kind: Kind,
    /// Frequency, Hz.
    pub f: f64,
    /// Gain, dB (a dynamic band's idle gain).
    pub g: f64,
    pub q: f64,
    /// A cut's slope, dB per octave: 12, 24 or 48.
    pub slope: f64,
    pub path: Path,
    pub on: bool,
    pub dynamic: bool,
    /// Active while its region is quieter than the threshold (louder otherwise).
    pub quieter: bool,
    /// Threshold, dB (on the analysis levels).
    pub thr: f64,
    /// How far a dynamic band moves from its gain, dB.
    pub range: f64,
}

impl Node {
    pub fn is_cut(&self) -> bool {
        matches!(self.kind, Kind::LowCut | Kind::HighCut)
    }

    /// Whether the band moves: a cut has no gain to move (the artifact's `cleanNode`).
    pub fn moves(&self) -> bool {
        self.dynamic && !self.is_cut()
    }
}

/// The band's magnitude at `f` with gain `g`, in dB (the artifact's `nodeDb`).
pub fn node_db(n: &Node, f: f64, g: f64) -> f64 {
    let x = f / n.f;
    match n.kind {
        Kind::Bell => {
            let a_ = libm::pow(10.0, g / 40.0);
            let u = 1.0 - x * x;
            let a = x * a_ / n.q;
            let b = x / (a_ * n.q);
            10.0 * js_log10((u * u + a * a) / (u * u + b * b))
        }
        Kind::LowShelf => {
            let a_ = libm::pow(10.0, g / 40.0);
            let r = libm::sqrt(a_) / n.q;
            let x2 = x * x;
            let nr = a_ - x2;
            let ni = r * x;
            let dr = 1.0 - a_ * x2;
            20.0 * js_log10(a_) + 10.0 * js_log10((nr * nr + ni * ni) / (dr * dr + ni * ni))
        }
        Kind::HighShelf => {
            let a_ = libm::pow(10.0, g / 40.0);
            let r = libm::sqrt(a_) / n.q;
            let x2 = x * x;
            let nr = 1.0 - a_ * x2;
            let ni = r * x;
            let dr = a_ - x2;
            20.0 * js_log10(a_) + 10.0 * js_log10((nr * nr + ni * ni) / (dr * dr + ni * ni))
        }
        Kind::LowCut => {
            if x <= 0.0 {
                return -300.0;
            }
            let o = n.slope / 6.0;
            -10.0 * js_log10(1.0 + libm::pow(1.0 / x, 2.0 * o))
        }
        Kind::HighCut => {
            let o = n.slope / 6.0;
            -10.0 * js_log10(1.0 + libm::pow(x, 2.0 * o))
        }
    }
}

/// The frame sizes at a rate: the analysis window and hop, the render's window, FFT and hop.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Sizes {
    pub nw: usize,
    pub hop: usize,
    pub w: usize,
    pub f: usize,
    pub h: usize,
}

/// The power of two nearest (on a log scale) to `at48` samples at 48 kHz rescaled to `rate`.
fn pow2_near(at48: f64, rate: f64) -> usize {
    let target = at48 * rate / 48_000.0;
    let mut n = 256usize;
    while (n as f64) * SQRT_2 < target && n < 1 << 18 {
        n <<= 1;
    }
    n
}

/// The artifact's sizes at 48 kHz (16384 and 4800; 8192, 16384 and 2048), rescaled to `rate`.
pub fn sizes(rate: f64) -> Sizes {
    let nw = pow2_near(16_384.0, rate);
    let w = pow2_near(8_192.0, rate);
    let hop = (js_round(4_800.0 * rate / 48_000.0) as usize).max(1);
    Sizes { nw, hop, w, f: 2 * w, h: w / 4 }
}

/// The analysis bands at a rate: centres, and the bins each reads (from `ka` up to `kb`).
pub struct Bands {
    pub fc: [f64; NB],
    pub ka: [usize; NB],
    pub kb: [usize; NB],
}

pub fn bands(rate: f64, nw: usize) -> Bands {
    let df = rate / nw as f64;
    let half = nw / 2;
    let mut out = Bands { fc: [0.0; NB], ka: [0; NB], kb: [0; NB] };
    for j in 0..NB {
        let fc = 25.0 * libm::pow(2.0, j as f64 / 6.0);
        let lo = fc * libm::pow(2.0, -1.0 / 12.0);
        let hi = fc * libm::pow(2.0, 1.0 / 12.0);
        let (mut a, mut b) = (libm::ceil(lo / df), libm::ceil(hi / df));
        if b - a < 4.0 {
            a = js_round(fc / df - 2.0);
            b = a + 4.0;
        }
        // Below the first bin or above Nyquist (low rates) a band reads less, or nothing.
        let a = (a.max(1.0) as usize).min(half);
        let b = (b.max(1.0) as usize).min(half).max(a);
        out.fc[j] = fc;
        out.ka[j] = a;
        out.kb[j] = b;
    }
    out
}

/// The analysis band nearest `f` (the artifact's `bandOf`).
pub fn band_of(f: f64) -> usize {
    let b = js_round(6.0 * libm::log2(f / 25.0));
    if b.is_nan() || b <= 0.0 {
        0
    } else if b > (NB - 1) as f64 {
        NB - 1
    } else {
        b as usize
    }
}

/// The artifact's Hann window, in its Float32Array.
fn hann32(n: usize) -> Option<Vec<f32>> {
    built(n, |i| (0.5 - 0.5 * libm::cos(TAU * i as f64 / n as f64)) as f32)
}

/// The artifact's radix-2 FFT: Float32 buffers and twiddles, its arithmetic in double between
/// the stores, as JavaScript does it.
pub(crate) struct Fft32 {
    n: usize,
    c: Vec<f32>,
    s: Vec<f32>,
    swaps: Vec<(u32, u32)>,
}

impl Fft32 {
    pub(crate) fn try_new(n: usize) -> Option<Fft32> {
        let h = n / 2;
        let c = built(h, |i| libm::cos(-TAU * i as f64 / n as f64) as f32)?;
        let s = built(h, |i| libm::sin(-TAU * i as f64 / n as f64) as f32)?;
        let mut swaps = Vec::new();
        swaps.try_reserve_exact(h).ok()?;
        let mut j = 0usize;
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
        Some(Fft32 { n, c, s, swaps })
    }

    /// In place; `inv` runs the inverse and divides by n.
    pub(crate) fn run(&self, re: &mut [f32], im: &mut [f32], inv: bool) {
        let n = self.n;
        for &(i, j) in &self.swaps {
            re.swap(i as usize, j as usize);
            im.swap(i as usize, j as usize);
        }
        let mut len = 2;
        while len <= n {
            let half = len >> 1;
            let step = n / len;
            // Each block's two halves against the twiddles every `step`: the artifact's loop, in
            // slices so nothing is checked per element.
            for (br, bi) in re[..n].chunks_exact_mut(len).zip(im[..n].chunks_exact_mut(len)) {
                let (ra_, rb_) = br.split_at_mut(half);
                let (ia_, ib_) = bi.split_at_mut(half);
                let tw = self.c.iter().step_by(step).zip(self.s.iter().step_by(step));
                for ((((ra, rb), ia), ib), (&cw, &sw)) in ra_.iter_mut().zip(rb_.iter_mut()).zip(ia_.iter_mut()).zip(ib_.iter_mut()).zip(tw) {
                    let wr = cw as f64;
                    let wi = if inv { -(sw as f64) } else { sw as f64 };
                    let (xb, yb) = (*rb as f64, *ib as f64);
                    let xr = xb * wr - yb * wi;
                    let xi = xb * wi + yb * wr;
                    let (xa, ya) = (*ra as f64, *ia as f64);
                    *rb = (xa - xr) as f32;
                    *ib = (ya - xi) as f32;
                    *ra = (xa + xr) as f32;
                    *ia = (ya + xi) as f32;
                }
            }
            len <<= 1;
        }
        if inv {
            let f = 1.0 / n as f64;
            for i in 0..n {
                re[i] = (re[i] as f64 * f) as f32;
                im[i] = (im[i] as f64 * f) as f32;
            }
        }
    }
}

/// Band levels per frame (the artifact's `analyse`): `m` and `s` hold `nf` × NB levels in dB,
/// frame-major; `s` is absent in mono. Frame `j` is centred at `c0 + j·hop`.
#[derive(Clone, Debug, PartialEq)]
pub struct Analysis {
    pub nf: usize,
    pub hop: usize,
    pub c0: usize,
    pub m: Vec<f32>,
    pub s: Option<Vec<f32>>,
}

/// How a signal is framed for analysis.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Frames {
    /// The artifact's loop: frames centred from sample 0, wrapping at the end.
    Loop,
    /// The artifact's track: frames inside the signal, at most `max_frames` of them (0: every
    /// hop), the hop widened to fit. Too short (under one window): no frames.
    Track { max_frames: usize },
}

/// The frame count, hop and first centre for `n` samples at `rate`.
pub fn frames_of(n: usize, rate: f64, how: Frames) -> (usize, usize, usize) {
    let z = sizes(rate);
    match how {
        Frames::Loop => (n / z.hop, z.hop, 0),
        Frames::Track { max_frames } => {
            if n < z.nw {
                return (0, z.hop, z.nw / 2);
            }
            let span = n - z.nw;
            if max_frames == 1 {
                return (1, z.hop, z.nw / 2);
            }
            let hop = if max_frames > 1 { z.hop.max(span.div_ceil(max_frames - 1)) } else { z.hop };
            (span / hop + 1, hop, z.nw / 2)
        }
    }
}

/// Analyse `l` (and `r`: then Mid and Side) at `rate`. None when the memory cannot be had.
pub fn analyse(l: &[f32], r: Option<&[f32]>, rate: f64, how: Frames) -> Option<Analysis> {
    let n = r.map_or(l.len(), |r| l.len().min(r.len()));
    let z = sizes(rate);
    let nw = z.nw;
    let (nf, hop, c0) = if n == 0 { (0, z.hop, 0) } else { frames_of(n, rate, how) };
    let mut m = filled(nf.checked_mul(NB)?, 0f32)?;
    let mut s = match r {
        Some(_) => Some(filled(nf * NB, 0f32)?),
        None => None,
    };
    if nf == 0 {
        return Some(Analysis { nf, hop, c0, m, s });
    }
    let bd = bands(rate, nw);
    let wa = hann32(nw)?;
    let mut sw2 = 0f64;
    for &w in &wa {
        sw2 += w as f64 * w as f64;
    }
    let inv = 1.0 / sw2;
    // A level per bin grows with the rate (the same music spreads over more of them as a tone
    // gathers into fewer): read every rate as 48 kHz reads it. 1 at 48 kHz, exactly.
    let k48 = 48_000.0 / rate;
    let fft = Fft32::try_new(nw)?;
    let mut re = filled(nw, 0f32)?;
    let mut im = filled(nw, 0f32)?;
    let wrap = how == Frames::Loop;
    for j in 0..nf {
        let i0 = (c0 + j * hop) as isize - (nw / 2) as isize;
        for k in 0..nw {
            let mut ix = i0 + k as isize;
            if wrap {
                ix = ix.rem_euclid(n as isize);
            }
            let ix = ix as usize;
            let w = wa[k] as f64;
            match r {
                Some(r) => {
                    let (a, b) = (l[ix] as f64, r[ix] as f64);
                    re[k] = ((a + b) * SQ * w) as f32;
                    im[k] = ((a - b) * SQ * w) as f32;
                }
                None => {
                    re[k] = (l[ix] as f64 * w) as f32;
                    im[k] = 0.0;
                }
            }
        }
        fft.run(&mut re, &mut im, false);
        for b in 0..NB {
            let (ka, kb) = (bd.ka[b], bd.kb[b]);
            let at = j * NB + b;
            if kb <= ka {
                m[at] = FLOOR as f32;
                if let Some(s) = s.as_mut() {
                    s[at] = FLOOR as f32;
                }
                continue;
            }
            let (mut pm, mut ps) = (0f64, 0f64);
            for k in ka..kb {
                let k2 = nw - k;
                let a = re[k] as f64 + re[k2] as f64;
                let c = im[k] as f64 - im[k2] as f64;
                pm += a * a + c * c;
                if r.is_some() {
                    let d = re[k] as f64 - re[k2] as f64;
                    let e = im[k] as f64 + im[k2] as f64;
                    ps += d * d + e * e;
                }
            }
            let nb = ((kb - ka) * 4) as f64;
            m[at] = (10.0 * js_log10(pm / nb * inv * k48 + 1e-14)) as f32;
            if let Some(s) = s.as_mut() {
                s[at] = (10.0 * js_log10(ps / nb * inv * k48 + 1e-14)) as f32;
            }
        }
    }
    Some(Analysis { nf, hop, c0, m, s })
}

/// The level series of the analysis band nearest `f`, power-averaged with its neighbours, on Mid
/// or on Side (Mid when there is no Side) (the artifact's `detLevel`).
pub fn det_level(a: &Analysis, side: bool, f: f64) -> Option<Vec<f32>> {
    let arr = if side { a.s.as_ref().unwrap_or(&a.m) } else { &a.m };
    let b = band_of(f);
    let lo = b.saturating_sub(1);
    let hi = (b + 1).min(NB - 1);
    built(a.nf, |j| {
        let mut p = 0f64;
        for k in lo..=hi {
            p += libm::pow(10.0, arr[j * NB + k] as f64 / 10.0);
        }
        (10.0 * js_log10(p / (hi - lo + 1) as f64 + 1e-14)) as f32
    })
}

fn smoothstep(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// 0 to 1 per analysis frame (the artifact's `dynSeries`): a 6 dB knee around the threshold, a
/// quick release (half per frame) and a short look-ahead (0.6 per frame, backwards). A loop runs
/// each smoothing twice so it carries round the join, as the artifact's; a song once, from rest
/// at each end.
pub fn dyn_series(lev: &[f32], thr: f64, quieter: bool, wrap: bool) -> Option<Vec<f32>> {
    const KF: f64 = 0.5;
    const KB: f64 = 0.6;
    let n = lev.len();
    let raw = built(n, |i| {
        let t = smoothstep((lev[i] as f64 - thr + 3.0) / 6.0);
        (if quieter { 1.0 - t } else { t }) as f32
    })?;
    let mut f = filled(n, 0f32)?;
    let mut d = filled(n, 0f32)?;
    let first = if wrap { 0 } else { 1 };
    let mut a = 0f64;
    for p in first..2 {
        for i in 0..n {
            a = (raw[i] as f64).max(a * (1.0 - KF));
            if p == 1 {
                f[i] = a as f32;
            }
        }
    }
    a = 0.0;
    for p in first..2 {
        for i in (0..n).rev() {
            a = (raw[i] as f64).max(a * (1.0 - KB));
            if p == 1 {
                d[i] = (f[i] as f64).max(a) as f32;
            }
        }
    }
    Some(d)
}

/// The share of analysis frames a dynamic band's raw level puts past the middle of its knee
/// (the artifact's `activity`): 0 to 1.
pub fn activity(lev: &[f32], thr: f64, quieter: bool) -> f64 {
    if lev.is_empty() {
        return 0.0;
    }
    let mut c = 0usize;
    for &v in lev {
        let t = (v as f64 - thr + 3.0) / 6.0;
        let v = if quieter { 1.0 - t } else { t };
        if v > 0.5 {
            c += 1;
        }
    }
    c as f64 / lev.len() as f64
}

/// A dynamic band's gain at fractional analysis frame `u` (the artifact's `effGain`): a loop
/// wraps, a song holds its first and last frames.
fn eff_gain(n: &Node, d: &[f32], u: f64, wrap: bool) -> f64 {
    let na = d.len() as i64;
    if na == 0 {
        return n.g;
    }
    let f0 = libm::floor(u);
    let fr = u - f0;
    let i0 = f0 as i64;
    let at = |i: i64| (if wrap { d[i.rem_euclid(na) as usize] } else { d[i.clamp(0, na - 1) as usize] }) as f64;
    let (a, b) = (at(i0), at(i0 + 1));
    n.g + n.range * (a * (1.0 - fr) + b * fr)
}

/// The curve grid's top: the artifact's 24 kHz, or the Nyquist frequency above 48 kHz so a high
/// cut keeps falling up to it.
fn grid_top(rate: f64) -> f64 {
    if rate > 48_000.0 { rate / 2.0 } else { 24_000.0 }
}

/// The curve grid (the artifact's GF): top^(i/(GN − 1)), 1 Hz to 24 kHz (or the Nyquist
/// frequency above 48 kHz).
pub fn grid(rate: f64) -> Option<Vec<f64>> {
    let top = grid_top(rate);
    built(GN, |i| libm::pow(top, i as f64 / (GN - 1) as f64))
}

/// Add the listed bands' curves, each at its own gain, into `out` (cleared first), in Float32
/// as the artifact's `curveOn`.
fn curve_on(gf: &[f64], nodes: &[Node], idx: &[usize], out: &mut [f32]) {
    out.fill(0.0);
    for &j in idx {
        let n = &nodes[j];
        for i in 0..GN {
            out[i] = (out[i] as f64 + node_db(n, gf[i], n.g)) as f32;
        }
    }
}

/// Each bin's place on the grid (the artifact's `binMap`).
struct BinMap {
    i0: Vec<u32>,
    fr: Vec<f32>,
}

fn bin_map(fsz: usize, rate: f64) -> Option<BinMap> {
    let h = fsz / 2;
    let log24k = libm::log(grid_top(rate));
    let top = (GN - 1) as f64 - 0.001;
    let p = |k: usize| {
        let f = (k as f64 * rate / fsz as f64).max(1.0);
        let p = libm::log(f) / log24k * (GN - 1) as f64;
        if p < 0.0 {
            0.0
        } else if p > top {
            top
        } else {
            p
        }
    };
    let i0 = built(h + 1, |k| libm::floor(p(k)) as u32)?;
    let fr = built(h + 1, |k| {
        let q = p(k);
        (q - libm::floor(q)) as f32
    })?;
    Some(BinMap { i0, fr })
}

/// The curve as linear gains per bin, `amount` of it (the artifact's `toBins`).
fn to_bins(db: &[f32], bm: &BinMap, amount: f64, out: &mut [f32]) {
    for (k, o) in out.iter_mut().enumerate() {
        let i = bm.i0[k] as usize;
        let t = bm.fr[k] as f64;
        *o = libm::pow(10.0, amount * (db[i] as f64 * (1.0 - t) + db[i + 1] as f64 * t) / 20.0) as f32;
    }
}

/// Whether a band acts on a path (the artifact's `pathNodes`): `side` picks Side in Mid/Side.
fn on_path(n: &Node, side: bool, ms: bool, mono: bool) -> bool {
    if !n.on {
        return false;
    }
    let want = if side { Path::Side } else { Path::Mid };
    if ms || mono {
        n.path == Path::Both || n.path == want || (mono && n.path == Path::Mid)
    } else {
        n.path == Path::Both
    }
}

/// What the Master EQ does to the whole mix.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params<'a> {
    /// Mid/Side (the artifact's Process); Left/Right otherwise. Mono has one path either way.
    pub ms: bool,
    /// How much of the curve, 0 to 2 (the artifact's Amount, 0 to 200 %).
    pub amount: f64,
    /// Match the output's loudness to the input's, within ±12 dB.
    pub matched: bool,
    /// Gain after the EQ, dB (the artifact's Output).
    pub out_db: f64,
    pub nodes: &'a [Node],
}

#[derive(Clone, Debug, PartialEq)]
pub struct Report {
    /// Loudness of the input and of the EQ's render (before Match and Output), LUFS.
    pub in_lufs: f64,
    pub out_lufs: f64,
    /// The gain Match loudness gave, dB (0 when off or either side is silent).
    pub match_db: f64,
    /// The largest sample of the EQ's render before Match and Output (the artifact's Peak).
    pub out_peak: f64,
    /// True peak after Match and Output, dBTP.
    pub out_tp: f64,
    /// The analysis of the input the dynamic bands followed (the window's peak fields).
    pub analysis: Analysis,
    /// How much of the song each dynamic band is active, 0 to 1, by band (the artifact's
    /// `activity`: its frames past the threshold); 0 for a static band or a cut.
    pub active: [f64; MAX_NODES],
}

/// A dynamic band's series on Mid and, in Mid/Side, on Side (the artifact's `dm` and `ds`).
struct Series {
    dm: Vec<f32>,
    ds: Option<Vec<f32>>,
}

/// The bands on a path, static or moving, by index.
fn path_list(nodes: &[Node], series: &[Option<Series>], side: bool, moving: bool, ms: bool, mono: bool) -> Option<Vec<usize>> {
    let mut v = Vec::new();
    v.try_reserve_exact(nodes.len()).ok()?;
    for (j, nd) in nodes.iter().enumerate() {
        if on_path(nd, side, ms, mono) && series[j].is_some() == moving {
            v.push(j);
        }
    }
    Some(v)
}

/// The most bands a render reads (the project's eight).
pub const MAX_NODES: usize = 8;

/// Run the Master EQ over the whole mix, in place: stereo with `r`, mono without. `wrap` treats
/// the mix as the artifact's loop (its parity case); otherwise it is a song with silence around
/// it. At most `MAX_NODES` bands are read. None when the memory cannot be had (nothing is
/// changed then).
pub fn render(l: &mut [f32], r: Option<&mut [f32]>, rate: f64, p: &Params, wrap: bool) -> Option<Report> {
    let n = match r.as_deref() {
        Some(r) => l.len().min(r.len()),
        None => l.len(),
    };
    let l = &mut l[..n];
    let mut r: Option<&mut [f32]> = r.map(|x| &mut x[..n]);
    let nodes = &p.nodes[..p.nodes.len().min(MAX_NODES)];
    let mono = r.is_none();
    let ms = p.ms && !mono;
    let mut scratch = filled(loudness::blocks(n, rate), 0f64)?;
    let in_lufs = match r.as_deref() {
        Some(rr) => loudness::integrated(l, Some(rr), rate, &mut scratch),
        None => loudness::integrated(l, Some(l), rate, &mut scratch),
    };
    let how = if wrap { Frames::Loop } else { Frames::Track { max_frames: 0 } };
    let analysis = analyse(l, r.as_deref(), rate, how)?;

    // Each moving band's detector reads the path it acts on (Mid in Left/Right and mono).
    let mut series: Vec<Option<Series>> = Vec::new();
    series.try_reserve_exact(nodes.len()).ok()?;
    let mut active = [0f64; MAX_NODES];
    for (j, nd) in nodes.iter().enumerate() {
        if !nd.moves() || analysis.nf == 0 {
            series.push(None);
            continue;
        }
        let lev = det_level(&analysis, ms && nd.path == Path::Side, nd.f)?;
        active[j] = activity(&lev, nd.thr, nd.quieter);
        let dm = dyn_series(&lev, nd.thr, nd.quieter, wrap)?;
        let ds = if ms && (nd.path == Path::Both || nd.path == Path::Side) { Some(dyn_series(&det_level(&analysis, true, nd.f)?, nd.thr, nd.quieter, wrap)?) } else { None };
        series.push(Some(Series { dm, ds }));
    }

    let z = sizes(rate);
    let (w, fsz, h) = (z.w, z.f, z.h);
    let off = (fsz - w) / 2;
    let norm = 2.0 * h as f64 / w as f64;
    let h2 = fsz / 2;
    let win = hann32(w)?;
    let gf = grid(rate)?;
    let bm = bin_map(fsz, rate)?;
    let fft = Fft32::try_new(fsz)?;

    // Static bands make each path's base curve; moving ones are added frame by frame.
    let stat_m = path_list(nodes, &series, false, false, ms, mono)?;
    let dyn_m = path_list(nodes, &series, false, true, ms, mono)?;
    let stat_s = path_list(nodes, &series, true, false, ms, mono)?;
    let dyn_s = path_list(nodes, &series, true, true, ms, mono)?;
    let mut base_m = filled(GN, 0f32)?;
    let mut base_s = filled(GN, 0f32)?;
    curve_on(&gf, nodes, &stat_m, &mut base_m);
    if ms {
        curve_on(&gf, nodes, &stat_s, &mut base_s);
    }
    let mut tmp = filled(GN, 0f32)?;
    let mut hm = filled(h2 + 1, 0f32)?;
    let mut hs = filled(if ms { h2 + 1 } else { 0 }, 0f32)?;
    let has_dyn = !dyn_m.is_empty() || (ms && !dyn_s.is_empty());
    if !has_dyn {
        to_bins(&base_m, &bm, p.amount, &mut hm);
        if ms {
            to_bins(&base_s, &bm, p.amount, &mut hs);
        }
    }
    let mut re = filled(fsz, 0f32)?;
    let mut im = filled(fsz, 0f32)?;
    // A loop gathers its whole output, as the artifact does; a song only what is not final yet,
    // in a ring of one FFT's length.
    let acc_len = if wrap { n } else { fsz };
    let mut oa = filled(acc_len, 0f32)?;
    let mut ob = filled(if mono { 0 } else { acc_len }, 0f32)?;

    let a_hop = analysis.hop as f64;
    let c0 = analysis.c0 as f64;
    // A path's curve from its moving bands' gains at `u`. The same gains make the same curve, so a
    // frame whose gains are the last frame's keeps its bins (`last`: the gains they were made of).
    let upd = |base: &[f32], dl: &[usize], side: bool, out: &mut [f32], tmp: &mut [f32], u: f64, last: &mut Option<[f64; MAX_NODES]>| {
        let mut gs = [0f64; MAX_NODES];
        for &j in dl {
            if let Some(se) = series[j].as_ref() {
                let d = if side { se.ds.as_ref().unwrap_or(&se.dm) } else { &se.dm };
                gs[j] = eff_gain(&nodes[j], d, u, wrap);
            }
        }
        if *last == Some(gs) {
            return;
        }
        *last = Some(gs);
        tmp.copy_from_slice(base);
        for &j in dl {
            if series[j].is_none() {
                continue;
            }
            let nd = &nodes[j];
            for i in 0..GN {
                tmp[i] = (tmp[i] as f64 + node_db(nd, gf[i], gs[j])) as f32;
            }
        }
        to_bins(tmp, &bm, p.amount, out);
    };
    let (mut last_m, mut last_s) = (None, None);

    let ni = n as isize;
    let (hi_, wi_, fi_) = (h as isize, w as isize, fsz as isize);
    // A loop: the artifact's frames from sample 0. A song: every frame whose window reaches it.
    let (r0, r1): (isize, isize) = if wrap { (0, n.div_ceil(h) as isize - 1) } else { (-(wi_ / 2 / hi_) + 1, (ni + wi_ / 2 + hi_ - 1) / hi_ - 1) };
    let mut flushed: isize = 0;
    let mask = fsz - 1;
    for rr in r0..=r1 {
        if n == 0 {
            break;
        }
        let c = rr * hi_;
        let u = (c as f64 - c0) / a_hop;
        if has_dyn {
            upd(&base_m, &dyn_m, false, &mut hm, &mut tmp, u, &mut last_m);
            if ms {
                upd(&base_s, &dyn_s, true, &mut hs, &mut tmp, u, &mut last_s);
            }
        }
        re.fill(0.0);
        im.fill(0.0);
        let i0 = c - wi_ / 2;
        for k in 0..w {
            let mut ix = i0 + k as isize;
            if wrap {
                ix = ix.rem_euclid(ni);
            } else if ix < 0 || ix >= ni {
                continue;
            }
            let ix = ix as usize;
            let wv = win[k] as f64;
            let a = l[ix] as f64;
            match r.as_deref() {
                None => re[off + k] = (a * wv) as f32,
                Some(rr) => {
                    let b = rr[ix] as f64;
                    if ms {
                        re[off + k] = ((a + b) * SQ * wv) as f32;
                        im[off + k] = ((a - b) * SQ * wv) as f32;
                    } else {
                        re[off + k] = (a * wv) as f32;
                        im[off + k] = (b * wv) as f32;
                    }
                }
            }
        }
        fft.run(&mut re, &mut im, false);
        if !ms {
            for k in 0..fsz {
                let g = hm[if k <= h2 { k } else { fsz - k }] as f64;
                re[k] = (re[k] as f64 * g) as f32;
                im[k] = (im[k] as f64 * g) as f32;
            }
        } else {
            for k in 0..=h2 {
                let k2 = (fsz - k) & (fsz - 1);
                let aa = (hm[k] as f64 + hs[k] as f64) / 2.0;
                let bb = (hm[k] as f64 - hs[k] as f64) / 2.0;
                let (a, b, c2, d) = (re[k] as f64, im[k] as f64, re[k2] as f64, im[k2] as f64);
                re[k] = (aa * a + bb * c2) as f32;
                im[k] = (aa * b - bb * d) as f32;
                if k2 != k {
                    re[k2] = (aa * c2 + bb * a) as f32;
                    im[k2] = (aa * d - bb * b) as f32;
                }
            }
        }
        fft.run(&mut re, &mut im, true);
        let o0 = c - fi_ / 2;
        for k in 0..fsz {
            let mut ix = o0 + k as isize;
            if wrap {
                ix = ix.rem_euclid(ni);
            } else if ix < 0 || ix >= ni {
                continue;
            }
            let at = if wrap { ix as usize } else { ix as usize & mask };
            if mono {
                oa[at] = (oa[at] as f64 + re[k] as f64 * norm) as f32;
            } else if ms {
                let mm = re[k] as f64 * norm;
                let sd = im[k] as f64 * norm;
                oa[at] = (oa[at] as f64 + (mm + sd) * SQ) as f32;
                ob[at] = (ob[at] as f64 + (mm - sd) * SQ) as f32;
            } else {
                oa[at] = (oa[at] as f64 + re[k] as f64 * norm) as f32;
                ob[at] = (ob[at] as f64 + im[k] as f64 * norm) as f32;
            }
        }
        if !wrap {
            // What no later frame reaches is final: into the mix, and its slot cleared. A later
            // frame reads only samples past it, so the mix can take it in place.
            let upto = (c + hi_ - fi_ / 2).clamp(0, ni);
            while flushed < upto {
                let at = flushed as usize & mask;
                l[flushed as usize] = oa[at];
                oa[at] = 0.0;
                if let Some(rr) = r.as_deref_mut() {
                    rr[flushed as usize] = ob[at];
                    ob[at] = 0.0;
                }
                flushed += 1;
            }
        }
    }
    if wrap {
        l.copy_from_slice(&oa[..n]);
        if let Some(rr) = r.as_deref_mut() {
            rr.copy_from_slice(&ob[..n]);
        }
    } else {
        while flushed < ni {
            let at = flushed as usize & mask;
            l[flushed as usize] = oa[at];
            if let Some(rr) = r.as_deref_mut() {
                rr[flushed as usize] = ob[at];
            }
            flushed += 1;
        }
    }

    let out_lufs = match r.as_deref() {
        Some(rr) => loudness::integrated(l, Some(rr), rate, &mut scratch),
        None => loudness::integrated(l, Some(l), rate, &mut scratch),
    };
    let mut out_peak = 0f64;
    for &v in l.iter() {
        out_peak = out_peak.max((v as f64).abs());
    }
    if let Some(rr) = r.as_deref() {
        for &v in rr.iter() {
            out_peak = out_peak.max((v as f64).abs());
        }
    }
    let match_db = if p.matched && in_lufs > -70.0 && out_lufs > -70.0 { (in_lufs - out_lufs).clamp(-MATCH_MAX_DB, MATCH_MAX_DB) } else { 0.0 };
    let total = match_db + p.out_db;
    if total != 0.0 {
        let g = libm::pow(10.0, total / 20.0);
        for v in l.iter_mut() {
            *v = (*v as f64 * g) as f32;
        }
        if let Some(rr) = r.as_deref_mut() {
            for v in rr.iter_mut() {
                *v = (*v as f64 * g) as f32;
            }
        }
    }
    let out_tp = match r.as_deref() {
        Some(rr) => loudness::true_peak(l).max(loudness::true_peak(rr)),
        None => loudness::true_peak(l),
    };
    Some(Report { in_lufs, out_lufs, match_db, out_peak, out_tp, analysis, active })
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec;
    use std::vec::Vec;

    const RATE: f64 = 48_000.0;

    fn sine(f: f64, amp: f64, n: usize, rate: f64) -> Vec<f32> {
        (0..n).map(|i| (amp * libm::sin(TAU * f * i as f64 / rate)) as f32).collect()
    }

    fn rms(x: &[f32]) -> f64 {
        libm::sqrt(x.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>() / x.len() as f64)
    }

    fn db(a: &[f32], b: &[f32]) -> f64 {
        20.0 * libm::log10(rms(a) / rms(b))
    }

    /// A seeded uniform noise in −1..1 (xorshift).
    fn noise(n: usize, seed: u64) -> Vec<f32> {
        let mut x = seed | 1;
        (0..n)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                ((x >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0) as f32
            })
            .collect()
    }

    fn node(kind: Kind, f: f64, g: f64) -> Node {
        Node { kind, f, g, q: if kind == Kind::Bell { 1.0 } else { 0.71 }, slope: 24.0, path: Path::Both, on: true, dynamic: false, quieter: false, thr: -30.0, range: -6.0 }
    }

    fn params(nodes: &[Node]) -> Params<'_> {
        Params { ms: false, amount: 1.0, matched: false, out_db: 0.0, nodes }
    }

    #[test]
    fn log10_is_fdlibms() {
        for (x, want) in [(1.0, 0.0), (10.0, 1.0), (1000.0, 3.0), (1e-14, -14.0), (1e22, 22.0)] {
            assert_eq!(js_log10(x), want, "log10({x})");
        }
        assert_eq!(js_log10(0.0), f64::NEG_INFINITY);
        assert!(js_log10(-1.0).is_nan());
        assert_eq!(js_log10(f64::INFINITY), f64::INFINITY);
        // Within a unit in the last place of the correctly rounded value everywhere, subnormals too.
        let mut x = 1e-310;
        while x < 1e300 {
            let (a, b) = (js_log10(x), libm::log10(x));
            assert!((a - b).abs() <= 2.0 * f64::EPSILON * b.abs().max(1e-300), "log10({x}): {a} and {b}");
            x *= 1.37;
        }
    }

    #[test]
    fn the_fft_runs_there_and_back() {
        let n = 4096;
        let fft = Fft32::try_new(n).unwrap();
        let x = noise(n, 3);
        let mut re = x.clone();
        let mut im = vec![0f32; n];
        fft.run(&mut re, &mut im, false);
        // A sine's bin.
        let mut sr: Vec<f32> = (0..n).map(|i| libm::cos(TAU * 64.0 * i as f64 / n as f64) as f32).collect();
        let mut si = vec![0f32; n];
        fft.run(&mut sr, &mut si, false);
        assert!((sr[64] as f64 - n as f64 / 2.0).abs() < 1e-2, "bin 64 reads {}", sr[64]);
        fft.run(&mut re, &mut im, true);
        for i in 0..n {
            assert!((re[i] - x[i]).abs() < 1e-5 && im[i].abs() < 1e-5, "sample {i}");
        }
    }

    #[test]
    fn sizes_follow_the_rate() {
        assert_eq!(sizes(48_000.0), Sizes { nw: 16_384, hop: 4_800, w: 8_192, f: 16_384, h: 2_048 });
        assert_eq!(sizes(44_100.0), Sizes { nw: 16_384, hop: 4_410, w: 8_192, f: 16_384, h: 2_048 });
        assert_eq!(sizes(96_000.0), Sizes { nw: 32_768, hop: 9_600, w: 16_384, f: 32_768, h: 4_096 });
        let b = bands(48_000.0, 16_384);
        // The artifact's first and last bands.
        assert_eq!((b.ka[0], b.kb[0]), (7, 11));
        assert!((b.fc[57] - 18_101.9).abs() < 0.1);
        for j in 0..NB {
            assert!(b.ka[j] >= 1 && b.kb[j] <= 8_192 && b.kb[j] > b.ka[j]);
        }
        // At 8 kHz the bands above Nyquist read nothing.
        let lo = bands(8_000.0, sizes(8_000.0).nw);
        assert!(lo.kb[57] <= lo.ka[57]);
        assert_eq!(band_of(1_000.0), 32);
        assert_eq!(band_of(10.0), 0);
        assert_eq!(band_of(30_000.0), 57);
    }

    #[test]
    fn a_tone_reads_one_level_at_every_rate() {
        // A level per bin would grow with the rate (+3 dB at 96 kHz, −0.4 at 44.1); every rate
        // reads as 48 kHz does, so a threshold means the same at all of them.
        let at = |rate: f64| {
            let n = (rate * 2.0) as usize;
            let a = analyse(&sine(1_000.0, 0.25, n, rate), None, rate, Frames::Loop).unwrap();
            let b = band_of(1_000.0);
            (0..a.nf).map(|j| a.m[j * NB + b] as f64).sum::<f64>() / a.nf as f64
        };
        let at48 = at(48_000.0);
        for rate in [32_000.0, 44_100.0, 88_200.0, 96_000.0, 192_000.0] {
            let d = at(rate) - at48;
            assert!(d.abs() < 0.2, "{rate} Hz reads {d} dB off 48 kHz");
        }
    }

    #[test]
    fn a_high_cut_keeps_falling_up_to_nyquist_above_48k() {
        // At 96 kHz the curve runs to 48 kHz: a 48 dB per octave cut at 20 kHz takes a 30 kHz
        // tone down by its curve (about 28 dB), not by its value at 24 kHz (about 13).
        let rate = 96_000.0;
        let n = 4_096 * 24;
        let x = sine(30_000.0, 0.5, n, rate);
        let nd = Node { slope: 48.0, ..node(Kind::HighCut, 20_000.0, 0.0) };
        let mut y = x.clone();
        render(&mut y, None, rate, &params(&[nd]), true).unwrap();
        let (got, want) = (db(&y, &x), node_db(&nd, 30_000.0, 0.0));
        assert!(want < -27.0 && (got - want).abs() < 0.3, "{got} dB against the curve's {want}");
        // At 48 kHz and below the grid is the artifact's, to 24 kHz.
        assert_eq!(grid(48_000.0).unwrap()[GN - 1], 24_000.0);
        assert_eq!(grid(44_100.0).unwrap()[GN - 1], 24_000.0);
        assert!((grid(rate).unwrap()[GN - 1] - 48_000.0).abs() < 1e-6);
    }

    #[test]
    fn white_noise_reads_its_variance_in_every_band() {
        // The artifact's note: noise of variance v reads 10 log10 v in every band (mono), and Mid
        // of a centred signal twice that.
        let n = 48_000 * 3;
        let x = noise(n, 11);
        let v = x.iter().map(|a| (*a as f64) * (*a as f64)).sum::<f64>() / n as f64;
        let mono = analyse(&x, None, RATE, Frames::Track { max_frames: 0 }).unwrap();
        let st = analyse(&x, Some(&x), RATE, Frames::Track { max_frames: 0 }).unwrap();
        assert_eq!(mono.nf, (n - 16_384) / 4_800 + 1);
        assert!(mono.s.is_none() && st.s.is_some());
        // The bands of 16 bins and more (a few bins read a wider spread over three seconds).
        for b in 24..NB {
            let mean = |a: &[f32]| (0..mono.nf).map(|j| a[j * NB + b] as f64).sum::<f64>() / mono.nf as f64;
            let m = mean(&mono.m);
            assert!((m - 10.0 * libm::log10(v)).abs() < 0.6, "band {b} reads {m} dB, the noise {} dB", 10.0 * libm::log10(v));
            let mm = mean(&st.m);
            assert!((mm - 10.0 * libm::log10(2.0 * v)).abs() < 0.6, "band {b}: mid {mm} dB");
            // Side of a centred signal is silent: the floor.
            assert!(mean(st.s.as_ref().unwrap()) < -120.0);
        }
        // Too short to analyse as a track: no frames, and the render keeps every band static.
        assert_eq!(analyse(&x[..10_000], None, RATE, Frames::Track { max_frames: 0 }).unwrap().nf, 0);
        // A reference's frames are capped.
        assert_eq!(analyse(&x, None, RATE, Frames::Track { max_frames: 5 }).unwrap().nf, 5);
    }

    #[test]
    fn a_flat_eq_gives_back_the_mix() {
        let n = 30_000;
        let l = noise(n, 5);
        let r = noise(n, 6);
        for ms in [false, true] {
            let (mut a, mut b) = (l.clone(), r.clone());
            let rep = render(&mut a, Some(&mut b), RATE, &Params { ms, ..params(&[]) }, false).unwrap();
            for i in 0..n {
                assert!((a[i] - l[i]).abs() < 2e-6 && (b[i] - r[i]).abs() < 2e-6, "ms {ms}, sample {i}: {} and {}", a[i], l[i]);
            }
            assert!((rep.in_lufs - rep.out_lufs).abs() < 1e-3);
        }
        let mut m = l.clone();
        render(&mut m, None, RATE, &params(&[]), false).unwrap();
        assert!(m.iter().zip(&l).all(|(a, b)| (a - b).abs() < 2e-6));
        // Shorter than one window, and empty.
        let mut s = l[..100].to_vec();
        render(&mut s, None, RATE, &params(&[]), false).unwrap();
        assert!(s.iter().zip(&l).all(|(a, b)| (a - b).abs() < 2e-6));
        let mut e: Vec<f32> = Vec::new();
        assert!(render(&mut e, None, RATE, &params(&[]), false).is_some());
    }

    #[test]
    fn a_bell_and_a_shelf_reach_their_curves() {
        let n = 48_000;
        let mid = 16_000..32_000;
        for rate in [44_100.0, 48_000.0] {
            for (nd, f) in [(node(Kind::Bell, 1_000.0, 6.0), 1_000.0), (node(Kind::Bell, 1_000.0, 6.0), 120.0), (node(Kind::HighShelf, 4_000.0, -4.0), 12_000.0), (node(Kind::LowShelf, 200.0, 3.0), 80.0)] {
                let x = sine(f, 0.25, n, rate);
                let mut y = x.clone();
                render(&mut y, None, rate, &params(&[nd]), false).unwrap();
                let got = db(&y[mid.clone()], &x[mid.clone()]);
                let want = node_db(&nd, f, nd.g);
                assert!((got - want).abs() < 0.05, "{:?} at {f} Hz, {rate}: {got} dB, the curve {want} dB", nd.kind);
            }
        }
        // Amount scales the curve in dB.
        let x = sine(1_000.0, 0.25, n, RATE);
        for amount in [0.0, 0.5, 2.0] {
            let mut y = x.clone();
            render(&mut y, None, RATE, &Params { amount, ..params(&[node(Kind::Bell, 1_000.0, 6.0)]) }, false).unwrap();
            let got = db(&y[mid.clone()], &x[mid.clone()]);
            assert!((got - 6.0 * amount).abs() < 0.05, "amount {amount}: {got} dB");
        }
    }

    #[test]
    fn cuts_steepen_with_their_slope() {
        let n = 48_000;
        let mid = 16_000..32_000;
        let x = sine(400.0, 0.25, n, RATE);
        let mut last = 0.0;
        for slope in [12.0, 24.0, 48.0] {
            let mut y = x.clone();
            let cut = Node { slope, ..node(Kind::HighCut, 200.0, 0.0) };
            render(&mut y, None, RATE, &params(&[cut]), false).unwrap();
            let got = db(&y[mid.clone()], &x[mid.clone()]);
            assert!((got - node_db(&cut, 400.0, 0.0)).abs() < 0.3, "slope {slope}: {got} dB");
            assert!(got < last - 5.0);
            last = got;
        }
        // A cut's pass band is left alone, and a low cut's slope too.
        let mut y = x.clone();
        render(&mut y, None, RATE, &params(&[node(Kind::LowCut, 40.0, 0.0)]), false).unwrap();
        assert!(db(&y[mid.clone()], &x[mid]).abs() < 0.01);
    }

    /// A mix of a centred 1 kHz tone (Mid) and a 1 kHz tone in opposite phase (Side).
    fn mid_side(n: usize) -> (Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>) {
        let m = sine(1_000.0, 0.3, n, RATE);
        let s = sine(1_000.0, 0.1, n, RATE);
        let l: Vec<f32> = m.iter().zip(&s).map(|(a, b)| a + b).collect();
        let r: Vec<f32> = m.iter().zip(&s).map(|(a, b)| a - b).collect();
        (l, r, m, s)
    }

    fn split(l: &[f32], r: &[f32]) -> (Vec<f32>, Vec<f32>) {
        (l.iter().zip(r).map(|(a, b)| (a + b) * 0.5).collect(), l.iter().zip(r).map(|(a, b)| (a - b) * 0.5).collect())
    }

    #[test]
    fn mid_and_side_bands_keep_to_their_path_and_idle_in_left_right() {
        let n = 48_000;
        let mid = 16_000..32_000;
        let (l, r, m0, s0) = mid_side(n);
        let on = |path: Path, ms: bool| {
            let (mut a, mut b) = (l.clone(), r.clone());
            render(&mut a, Some(&mut b), RATE, &Params { ms, ..params(&[Node { path, ..node(Kind::Bell, 1_000.0, 6.0) }]) }, false).unwrap();
            let (m1, s1) = split(&a, &b);
            (db(&m1[mid.clone()], &m0[mid.clone()]), db(&s1[mid.clone()], &s0[mid.clone()]))
        };
        let (dm, ds) = on(Path::Mid, true);
        assert!((dm - 6.0).abs() < 0.05 && ds.abs() < 0.01, "Mid band: mid {dm}, side {ds}");
        let (dm, ds) = on(Path::Side, true);
        assert!(dm.abs() < 0.01 && (ds - 6.0).abs() < 0.05, "Side band: mid {dm}, side {ds}");
        let (dm, ds) = on(Path::Both, true);
        assert!((dm - 6.0).abs() < 0.05 && (ds - 6.0).abs() < 0.05);
        // Left/Right: bands on Mid or Side idle, Both acts on each channel alike.
        let (dm, ds) = on(Path::Mid, false);
        assert!(dm.abs() < 0.01 && ds.abs() < 0.01, "a Mid band in Left/Right moved {dm}, {ds}");
        let (dm, ds) = on(Path::Both, false);
        assert!((dm - 6.0).abs() < 0.05 && (ds - 6.0).abs() < 0.05);
        // Mono: one path from the bands on Both and Mid; Side idles.
        let x = sine(1_000.0, 0.3, n, RATE);
        for (path, want) in [(Path::Both, 6.0), (Path::Mid, 6.0), (Path::Side, 0.0)] {
            let mut y = x.clone();
            render(&mut y, None, RATE, &Params { ms: true, ..params(&[Node { path, ..node(Kind::Bell, 1_000.0, 6.0) }]) }, false).unwrap();
            assert!((db(&y[mid.clone()], &x[mid.clone()]) - want).abs() < 0.05, "mono, {path:?}");
        }
        // A band switched off does nothing.
        let mut y = x.clone();
        render(&mut y, None, RATE, &params(&[Node { on: false, ..node(Kind::Bell, 1_000.0, 6.0) }]), false).unwrap();
        assert!(db(&y[mid.clone()], &x[mid]).abs() < 1e-4);
    }

    #[test]
    fn a_dynamic_band_moves_while_its_region_is_past_the_threshold() {
        // Two seconds loud (−10 dBFS), two quiet (−40 dBFS), at the band's centre. A tone's
        // level per bin of its band reads about 20 dB over its dBFS here (the artifact's analysis
        // is a density per bin), and its region averages it with two empty bands: about +5 and
        // −25 dB.
        let n = 192_000;
        let x: Vec<f32> = (0..n).map(|i| ((if i < n / 2 { 0.316 } else { 0.01 }) * libm::sin(TAU * 1_000.0 * i as f64 / RATE)) as f32).collect();
        let nd = Node { dynamic: true, thr: -10.0, range: -6.0, ..node(Kind::Bell, 1_000.0, 0.0) };
        let mut y = x.clone();
        let rep = render(&mut y, None, RATE, &params(&[nd]), false).unwrap();
        let loud = db(&y[24_000..72_000], &x[24_000..72_000]);
        // A second after the fall the release (half per 100 ms frame) has let go.
        let quiet = db(&y[150_000..186_000], &x[150_000..186_000]);
        assert!((loud + 6.0).abs() < 0.1, "loud half moved {loud} dB");
        assert!(quiet.abs() < 0.05, "quiet half moved {quiet} dB");
        // The share of frames past the knee's middle: the loud half, about.
        let lev = det_level(&rep.analysis, false, 1_000.0).unwrap();
        let act = activity(&lev, nd.thr, false);
        assert!((act - 0.5).abs() < 0.08, "active {act}");
        // The report carries it by band; a static band reads 0.
        let two = render(&mut x.clone(), None, RATE, &params(&[nd, node(Kind::Bell, 300.0, 2.0)]), false).unwrap();
        assert_eq!((two.active[0], two.active[1]), (act, 0.0));
        // Quieter flips it.
        let mut y2 = x.clone();
        render(&mut y2, None, RATE, &params(&[Node { quieter: true, ..nd }]), false).unwrap();
        assert!(db(&y2[24_000..72_000], &x[24_000..72_000]).abs() < 0.05);
        assert!((db(&y2[150_000..186_000], &x[150_000..186_000]) + 6.0).abs() < 0.1);
        assert!((activity(&lev, nd.thr, true) + act - 1.0).abs() < 0.03);
        // A cut never moves, dynamic or not.
        let cut = Node { dynamic: true, ..node(Kind::LowCut, 40.0, 0.0) };
        assert!(!cut.moves());
    }

    #[test]
    fn the_series_follow_the_artifacts_knee_release_and_look_ahead() {
        let lev = [-60.0f32, -60.0, -20.0, -60.0, -60.0, -60.0];
        let d = dyn_series(&lev, -30.0, false, false).unwrap();
        // Full at the loud frame; half a frame later (release 0.5), and 0.4 ahead (look-ahead 0.6).
        assert_eq!(d[2], 1.0);
        assert!((d[3] - 0.5).abs() < 1e-6 && (d[4] - 0.25).abs() < 1e-6);
        assert!((d[1] - 0.4).abs() < 1e-6 && (d[0] - 0.16).abs() < 1e-6);
        // The knee: 3 dB either side of the threshold.
        assert!((dyn_series(&[-30.0], -30.0, false, false).unwrap()[0] - 0.5).abs() < 1e-6);
        assert_eq!(dyn_series(&[-27.0], -30.0, false, false).unwrap()[0], 1.0);
        assert_eq!(dyn_series(&[-33.0], -30.0, false, false).unwrap()[0], 0.0);
        assert_eq!(dyn_series(&[-33.0], -30.0, true, false).unwrap()[0], 1.0);
        // A loop carries round the join: the end looks ahead to the loud start, the start
        // releases from the loud end.
        let lp = dyn_series(&[-20.0, -60.0, -60.0, -60.0, -60.0, -20.0, -60.0, -60.0], -30.0, false, true).unwrap();
        assert!((lp[7] - 0.4).abs() < 1e-6 && (lp[6] - 0.5).abs() < 1e-6);
        // A song's end has only the release: nothing comes round from its start.
        assert_eq!(d[5], 0.125);
        let sg = dyn_series(&[-20.0, -60.0, -60.0, -60.0, -60.0, -20.0, -60.0, -60.0], -30.0, false, false).unwrap();
        assert_eq!(sg[7], 0.25);
    }

    #[test]
    fn match_and_output_set_the_level_after_the_eq() {
        let n = 96_000;
        let x = noise(n, 9);
        let boost = [node(Kind::Bell, 2_000.0, 9.0)];
        let mut a = x.clone();
        let raw = render(&mut a, None, RATE, &params(&boost), false).unwrap();
        assert_eq!(raw.match_db, 0.0);
        let peak = a.iter().fold(0f64, |p, v| p.max((*v as f64).abs()));
        assert_eq!(raw.out_peak, peak);
        let mut b = x.clone();
        let rep = render(&mut b, None, RATE, &Params { matched: true, out_db: -2.0, ..params(&boost) }, false).unwrap();
        assert!((rep.match_db - (rep.in_lufs - rep.out_lufs)).abs() < 1e-9 && rep.match_db < -1.0, "match {}", rep.match_db);
        assert_eq!(rep.out_peak, raw.out_peak);
        let g = libm::pow(10.0, (rep.match_db - 2.0) / 20.0);
        for i in (0..n).step_by(997) {
            assert_eq!(b[i], (a[i] as f64 * g) as f32);
        }
        // The match stops at 12 dB.
        let mut c = x.clone();
        let big = [node(Kind::LowShelf, 20_000.0, 18.0), node(Kind::HighShelf, 20.0, 18.0)];
        let rep = render(&mut c, None, RATE, &Params { matched: true, amount: 2.0, ..params(&big) }, false).unwrap();
        assert_eq!(rep.match_db, -12.0);
        // Silence is never matched.
        let mut z = vec![0f32; n];
        assert_eq!(render(&mut z, None, RATE, &Params { matched: true, ..params(&boost) }, false).unwrap().match_db, 0.0);
    }

    #[test]
    fn renders_bit_identically_twice_and_a_loop_wraps() {
        // A loop of a whole number of render hops, as the artifact's (450 of them).
        let n = 2_048 * 20;
        let l = noise(n, 21);
        let r = noise(n, 22);
        let nodes = [Node { dynamic: true, thr: -40.0, range: 4.0, path: Path::Side, ..node(Kind::Bell, 3_000.0, -2.0) }, node(Kind::LowCut, 60.0, 0.0)];
        let p = Params { ms: true, ..params(&nodes) };
        for wrap in [false, true] {
            let (mut a1, mut b1) = (l.clone(), r.clone());
            let (mut a2, mut b2) = (l.clone(), r.clone());
            let x = render(&mut a1, Some(&mut b1), RATE, &p, wrap).unwrap();
            let y = render(&mut a2, Some(&mut b2), RATE, &p, wrap).unwrap();
            assert_eq!(a1, a2);
            assert_eq!(b1, b2);
            assert_eq!(x, y);
        }
        // A static loop is seamless: turned by a whole number of hops, it renders turned.
        let st = [node(Kind::Bell, 500.0, 5.0)];
        let k = 2_048 * 3;
        let mut a = l.clone();
        render(&mut a, None, RATE, &params(&st), true).unwrap();
        let mut t: Vec<f32> = l[k..].iter().chain(&l[..k]).copied().collect();
        render(&mut t, None, RATE, &params(&st), true).unwrap();
        for i in 0..n {
            assert!((t[i] - a[(i + k) % n]).abs() < 1e-6, "sample {i}");
        }
    }
}
