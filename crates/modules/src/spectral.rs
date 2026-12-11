//! Spectral Attenuator (docs/spec/modules/spectral-attenuator.md; draft pp. 47–48; the draft
//! also calls it the Spectral Tamer, p. 1): find harshness above roughly 2 kHz and quietly turn
//! it down. After the owner's High-End Tamer artifact (`reference/demos/high-end-tamer.html`, its
//! `TMDSP`), rendered over the whole clip:
//!
//! 1. The power spectrum of every frame over the range (with room for the edges).
//! 2. Smoothed over time in both directions with the Speed's time constant (800 ms Smooth to
//!    25 ms Quick), so a single hit is ignored at Smooth and a burst is caught at Quick.
//! 3. For every frame and bin, how far the bin stands above its neighbourhood (the mean dB of
//!    bands from `inner` to `outer` octaves either side, the bin itself averaged over Sharpness),
//!    less the Sensitivity's threshold, through a soft knee; times Depth and the range weight (a
//!    raised cosine over a third of an octave at each edge); under a ceiling of 12 dB.
//! 4. Only the change is added back to the clip (overlap-added Hann frames), so where nothing is
//!    cut the clip comes out exactly as it went in.
//!
//! The artifact's Print window is 4096 samples at 48 kHz and its Live window half that, both with
//! a 512-sample hop (its final render), rescaled to the rate. Version one, which projects from
//! before the artifact keep so they sound as they did, used the Print window with a quarter hop.
//! Coupled reads one detector from both sides' mean power and cuts both alike; Independent runs
//! one per side. Besides the audio, a render reports what the artifact's page shows: the deepest
//! and typical cut, the strongest resonances, the level change, the cut over time and frequency,
//! and the spectrum of the input and the output for the display.

extern crate alloc;
use alloc::vec::Vec;

use crate::noise::Fft;

const PI: f64 = core::f64::consts::PI;
/// The hard ceiling on the cut (p. 47: "a hard ceiling on the cut so it can't do damage").
pub const MAX_CUT_DB: f64 = 12.0;
/// Five minutes at 48 kHz.
pub const MAX_SAMPLES: usize = 14_400_000;
const KNEE_DB: f64 = 2.0;
const EDGE_OCT: f64 = 1.0 / 3.0;

/// Which render a module makes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Version {
    /// Version one (projects from before the artifact, format 33 and older): the Print window with
    /// a quarter hop and its own rounding.
    One,
    /// The artifact's Print: 4096 samples at 48 kHz, a 512-sample hop.
    Print,
    /// The artifact's Live: 2048 samples at 48 kHz, a 512-sample hop.
    Live,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    /// 0 to 1: how much of each detected excess is removed.
    pub depth: f64,
    /// How far a peak must stand above its neighbourhood, in dB (the artifact's 8, 4 and 2 dB;
    /// version one's 10, 6.3 and 4).
    pub threshold_db: f64,
    /// 0 Smooth to 1 Quick.
    pub speed: f64,
    /// The width a bump is measured over, in octaves (Broad 1/4, Medium 1/8, Narrow 1/12).
    pub sharpness: f64,
    /// The range, Hz.
    pub lo: f64,
    pub hi: f64,
    /// One detector for both sides (Coupled) or one each (Independent).
    pub coupled: bool,
    /// 0 to 1: how much of the change is applied.
    pub mix: f64,
    /// dB after everything.
    pub trim_db: f64,
    pub version: Version,
}

/// The artifact's defaults: Depth 50, Medium, Speed 50, Medium sharpness, 2.5 to 16 kHz, Linked,
/// Print.
pub const DEFAULTS: Params = Params { depth: 0.5, threshold_db: 4.0, speed: 0.5, sharpness: 0.125, lo: 2_500.0, hi: 16_000.0, coupled: true, mix: 1.0, trim_db: 0.0, version: Version::Print };
/// Version one's defaults (its Medium is 6.3 dB).
pub const ONE: Params = Params { threshold_db: 6.3, version: Version::One, ..DEFAULTS };

/// The Print window: 4096 samples at 48 kHz, rescaled to the nearest power of two, with a hop of
/// a quarter (version one's).
pub fn window_for(rate: f64) -> (usize, usize) {
    let target = 4096.0 * rate / 48_000.0;
    let mut n = 256usize;
    while (n as f64) * libm::sqrt(2.0) < target && n < 1 << 15 {
        n <<= 1;
    }
    (n, n / 4)
}

/// The window and the hop a version renders with: the artifact's are 4096 and 512 (Print) or
/// 2048 and 512 (Live) at 48 kHz.
pub fn frames(rate: f64, v: Version) -> (usize, usize) {
    let (n, _) = window_for(rate);
    match v {
        Version::One => (n, n / 4),
        Version::Print => (n, n / 8),
        Version::Live => (n / 2, n / 8),
    }
}

/// Seconds of the smoothing for a Speed (800 ms Smooth down to 25 ms Quick).
pub fn tau_s(speed: f64) -> f64 {
    0.8 * libm::pow(0.025 / 0.8, speed)
}

/// What a render reports.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Report {
    /// The deepest cut anywhere, and the mean cut where it acted (over 0.02 dB), in dB.
    pub peak_db: f64,
    pub mean_db: f64,
    /// Up to four of the strongest persistent resonances (Hz, typical cut in dB), low to high.
    pub marks: Vec<(f64, f64)>,
    /// The output's energy against the input's, in dB (the artifact's level change).
    pub level_db: f64,
    /// The largest sample of what was taken out (the input less the output), either side.
    pub removed_peak: f64,
    /// The cut over time and frequency: `cols` × `ROWS`, tenths of a dB, row 0 at 1 kHz.
    pub cut: Vec<u8>,
    /// The input's and the output's spectrum for the display: `cols` × `ROWS`, 0 to 255 over
    /// −120 to 0 dB of a full-scale sine.
    pub spec_in: Vec<u8>,
    pub spec_out: Vec<u8>,
}

/// Rows of the pictures: log frequency from 1 to 20 kHz (the artifact's display).
pub const ROWS: usize = 240;
pub const F0: f64 = 1_000.0;
pub const F1: f64 = 20_000.0;
const DB_MIN: f64 = -120.0;

fn hann(n: usize) -> Option<Vec<f64>> {
    built(n, |i| 0.5 - 0.5 * libm::cos(2.0 * PI * i as f64 / n as f64))
}

/// JavaScript's `Math.round`: halves go up.
fn js_round(x: f64) -> f64 {
    libm::floor(x + 0.5)
}

/// `n` copies of `v`, or None when the memory cannot be had. Every buffer of a render is had
/// this way, so a render never aborts for memory: it is refused in words (−3 at the boundary)
/// and gives back everything it held.
fn filled<T: Copy>(n: usize, v: T) -> Option<Vec<T>> {
    let mut x = Vec::new();
    x.try_reserve_exact(n).ok()?;
    x.resize(n, v);
    Some(x)
}

/// `f(0)` to `f(n − 1)`, or None when the memory cannot be had.
fn built<T>(n: usize, mut f: impl FnMut(usize) -> T) -> Option<Vec<T>> {
    let mut x = Vec::new();
    x.try_reserve_exact(n).ok()?;
    for i in 0..n {
        x.push(f(i));
    }
    Some(x)
}

/// A stable insertion sort that holds no memory of its own: `before(a, b)` when `a` goes first.
/// Equal keys keep their order, as in the artifact's JavaScript sort.
fn sort_stable<T: Copy>(v: &mut [T], before: impl Fn(&T, &T) -> bool) {
    for i in 1..v.len() {
        let x = v[i];
        let mut j = i;
        while j > 0 && before(&x, &v[j - 1]) {
            v[j] = v[j - 1];
            j -= 1;
        }
        v[j] = x;
    }
}

/// The input mirrored once at each end and silent beyond, read without copying. A single mirror,
/// never a repeat: a clip shorter than the window would otherwise repeat into a line spectrum
/// that the detector reads as resonances. For a clip longer than the window it is the artifact's
/// mirror padding.
fn at(x: &[f32], i: i64) -> f64 {
    let n = x.len() as i64;
    let j = if i < 0 { -i } else if i >= n { 2 * (n - 1) - i } else { i };
    if j < 0 || j >= n {
        0.0
    } else {
        x[j as usize] as f64
    }
}

/// The bins a render reads: the range with 0.9 octave of room either side, as (first, last).
fn bins(rate: f64, big_n: usize, p: &Params) -> (usize, usize) {
    let nb = big_n / 2 + 1;
    let df = rate / big_n as f64;
    let k_a = ((p.lo / libm::pow(2.0, 0.9) / df) as usize).max(2);
    let k_b = (libm::ceil(p.hi * libm::pow(2.0, 0.9) / df) as usize).min(nb - 1);
    (k_a, k_b)
}

/// Entries of the detector's table for a render: the frames times the bins the range needs, per
/// channel it detects on. `MAX_TABLE` caps it.
pub fn table_len(n: usize, rate: f64, p: &Params, stereo: bool) -> usize {
    let (big_n, hop) = frames(rate, p.version);
    let (k_a, k_b) = bins(rate, big_n, p);
    if n == 0 || k_b <= k_a {
        return 0;
    }
    let nfr = (big_n + n - 1) / hop + 1;
    let nch = if p.coupled || !stereo { 1 } else { 2 };
    nch * nfr * (k_b - k_a + 1)
}

/// The most table entries a render may hold (512 MB of f32): five minutes at 48 kHz over the
/// widest range, Independent, at the artifact's hop, fits (about 113 million).
pub const MAX_TABLE: usize = 128 * 1024 * 1024;

/// One frame of both sides: `re` and `im` get the FFT of left + i·right through the window.
#[allow(clippy::too_many_arguments)]
fn frame(l: &[f32], r: &[f32], fft: &Fft, win: &[f64], m: usize, hop: usize, re: &mut [f64], im: &mut [f64]) {
    let big_n = win.len();
    let s = (m * hop) as i64 - big_n as i64;
    for i in 0..big_n {
        re[i] = at(l, s + i as i64) * win[i];
        im[i] = at(r, s + i as i64) * win[i];
    }
    fft.run(re, im, false);
}

/// Render: `out_l` and `out_r` (when stereo) get the clip with the harshness turned down.
/// `cols` sets the width of the pictures in the report (none when 0). None when the memory for
/// a buffer cannot be had: the outputs may then hold part of the input, and the caller throws
/// them away.
pub fn render(l: &[f32], r: Option<&[f32]>, rate: f64, p: &Params, out_l: &mut [f32], mut out_r: Option<&mut [f32]>, cols: usize) -> Option<Report> {
    let n = l.len();
    let rr = r.unwrap_or(l);
    let (big_n, hop) = frames(rate, p.version);
    let tamer = p.version != Version::One;
    let nb = big_n / 2 + 1;
    let df = rate / big_n as f64;
    let nfr = (big_n + n - 1) / hop + 1;
    let win = hann(big_n)?;
    let norm = 0.375 * big_n as f64 / hop as f64;
    let w = p.sharpness;
    let (inner, outer) = (w, w * 3.6);
    let (k_a, k_b) = bins(rate, big_n, p);
    let mut rep = Report::default();
    out_l.copy_from_slice(l);
    if let Some(o) = out_r.as_deref_mut() {
        o.copy_from_slice(rr);
    }
    if n == 0 || k_b <= k_a {
        if cols > 0 {
            rep.cut = filled(cols * ROWS, 0)?;
            rep.spec_in = spectrum(l, rr, rate, cols)?;
            let mut o = filled(cols * ROWS, 0)?;
            o.copy_from_slice(&rep.spec_in);
            rep.spec_out = o;
        }
        return Some(rep);
    }
    let nw = k_b - k_a + 1;
    let nch = if p.coupled || r.is_none() { 1 } else { 2 };
    let fft = Fft::new(big_n);
    let (mut re, mut im) = (filled(big_n, 0.0f64)?, filled(big_n, 0.0f64)?);
    // Pass 1: power per frame and bin over the range.
    let mut pw: Vec<Vec<f32>> = Vec::new();
    pw.try_reserve_exact(nch).ok()?;
    for _ in 0..nch {
        pw.push(filled(nfr * nw, 0.0f32)?);
    }
    for m in 0..nfr {
        frame(l, rr, &fft, &win, m, hop, &mut re, &mut im);
        for k in k_a..=k_b {
            let k2 = (big_n - k) & (big_n - 1);
            let (a, b, c, d) = ((re[k] + re[k2]) * 0.5, (im[k] - im[k2]) * 0.5, (im[k] + im[k2]) * 0.5, (re[k] - re[k2]) * 0.5);
            let (pl, pr) = (a * a + b * b, c * c + d * d);
            let o = m * nw + k - k_a;
            let vals = if nch == 1 { [0.5 * (pl + pr), 0.0] } else { [pl, pr] };
            for c in 0..nch {
                pw[c][o] = vals[c] as f32;
            }
        }
    }
    // Pass 2: each bin's column smoothed forward into `col`, then backward in place, the two
    // averaged. The artifact keeps the forward pass in 32 bits; version one kept it in 64.
    let aco = libm::exp(-(hop as f64) / rate / tau_s(p.speed));
    let mut col = filled(nfr, 0.0f64)?;
    for c in 0..nch {
        let p_c = &mut pw[c];
        for j in 0..nw {
            let mut v = 0.0;
            for m in 0..nfr {
                let x = p_c[m * nw + j] as f64;
                v = if m == 0 { x } else { aco * v + (1.0 - aco) * x };
                col[m] = if tamer { v as f32 as f64 } else { v };
            }
            let mut v = p_c[(nfr - 1) * nw + j] as f64;
            for m in (0..nfr).rev() {
                let o = m * nw + j;
                v = aco * v + (1.0 - aco) * p_c[o] as f64;
                p_c[o] = (0.5 * (col[m] + v)) as f32;
            }
        }
    }
    // Pass 3's tables: each bin's own band and its neighbourhood, and the range weight.
    let h = libm::pow(2.0, w / 2.0);
    let ix = |k: usize, e: f64| libm::round(k as f64 * libm::pow(2.0, e)) as i64;
    let cl = |v: i64| v.clamp(k_a as i64, k_b as i64) as usize - k_a;
    struct Tb {
        a: usize,
        b: usize,
        lo: Option<(usize, usize)>,
        hi: Option<(usize, usize)>,
    }
    let tb: Vec<Tb> = built(nw, |j| {
        let k = k_a + j;
        Tb {
            a: cl(libm::round(k as f64 / h) as i64),
            b: cl(libm::round(k as f64 * h) as i64),
            lo: if ix(k, -inner) >= k_a as i64 { Some((cl(ix(k, -outer)), cl(ix(k, -inner)))) } else { None },
            hi: if ix(k, inner) <= k_b as i64 { Some((cl(ix(k, inner)), cl(ix(k, outer)))) } else { None },
        }
    })?;
    let sm = |t: f64| if t <= -0.5 { 0.0 } else if t >= 0.5 { 1.0 } else { 0.5 + 0.5 * libm::sin(PI * t) };
    let rw: Vec<f64> = built(nw, |j| {
        let f = (k_a + j) as f64 * df;
        let x = sm(libm::log2(f / p.lo) / EDGE_OCT) * sm(libm::log2(p.hi / f) / EDGE_OCT);
        // The artifact keeps the weight in 32 bits.
        if tamer { x as f32 as f64 } else { x }
    })?;
    let (mut cs, mut lf, mut cl2) = (filled(nw + 1, 0.0f64)?, filled(nw, 0.0f64)?, filled(nw + 1, 0.0f64)?);
    // The cut, worked out frame by frame from the smoothed spectra (in place of the powers).
    let mut cut = pw;
    for c in 0..nch {
        for m in 0..nfr {
            let o = m * nw;
            cs[0] = 0.0;
            for j in 0..nw {
                cs[j + 1] = cs[j] + cut[c][o + j] as f64;
            }
            for j in 0..nw {
                let t = &tb[j];
                lf[j] = 10.0 * libm::log10((cs[t.b + 1] - cs[t.a]) / (t.b - t.a + 1) as f64 + 1e-20);
            }
            cl2[0] = 0.0;
            for j in 0..nw {
                cl2[j + 1] = cl2[j] + lf[j];
            }
            for j in 0..nw {
                let t = &tb[j];
                let (mut sum, mut cnt) = (0.0, 0usize);
                for (a, b) in [t.lo, t.hi].into_iter().flatten() {
                    if b >= a {
                        sum += cl2[b + 1] - cl2[a];
                        cnt += b - a + 1;
                    }
                }
                let v = if rw[j] <= 1e-4 || cnt == 0 {
                    0.0
                } else {
                    let e = lf[j] - sum / cnt as f64 - p.threshold_db;
                    let v = if e <= -KNEE_DB { 0.0 } else if e < KNEE_DB { (e + KNEE_DB) * (e + KNEE_DB) / (4.0 * KNEE_DB) } else { e };
                    let v = if tamer { v * (p.depth * 2.0 * rw[j]) } else { v * p.depth * 2.0 * rw[j] };
                    MAX_CUT_DB * libm::tanh(v / MAX_CUT_DB)
                };
                cut[c][o + j] = v as f32;
            }
        }
    }
    // What the cut came to, and which frames it touches.
    let (mut peak, mut sum, mut cnt) = (0.0f64, 0.0f64, 0usize);
    let mut acts = filled(nfr, false)?;
    for m in 0..nfr {
        let o = m * nw;
        for c in 0..nch {
            for j in 0..nw {
                let v = cut[c][o + j] as f64;
                if v > peak {
                    peak = v;
                }
                if v > 0.02 {
                    acts[m] = true;
                    sum += v;
                    cnt += 1;
                }
            }
        }
    }
    // Pass 4: apply, adding back only the change. The frames overlap-add into a ring one window
    // long, in frame order, and each hop's samples are final once the frame that starts there is
    // in: the same sums, in the same order, as one buffer as long as the clip.
    let g = p.mix / norm;
    let trim = libm::pow(10.0, p.trim_db / 20.0);
    let exact = p.trim_db == 0.0 && cnt == 0;
    let (mut rl, mut rrg) = (filled(big_n, 0.0f64)?, filled(big_n, 0.0f64)?);
    let (mut g0, mut g1) = (filled(nb, 1.0f64)?, filled(nb, 1.0f64)?);
    let mask = big_n - 1;
    let put = |q0: usize, q1: usize, rl: &mut [f64], rrg: &mut [f64], out_l: &mut [f32], out_r: &mut Option<&mut [f32]>| {
        for q in q0..q1 {
            let s = q & mask;
            if q >= big_n && q < big_n + n {
                let i = q - big_n;
                if !exact {
                    out_l[i] = ((l[i] as f64 + rl[s] * g) * trim) as f32;
                    if let Some(o) = out_r.as_deref_mut() {
                        o[i] = ((rr[i] as f64 + rrg[s] * g) * trim) as f32;
                    }
                }
            }
            rl[s] = 0.0;
            rrg[s] = 0.0;
        }
    };
    for m in 0..nfr {
        if acts[m] {
            let o = m * nw;
            frame(l, rr, &fft, &win, m, hop, &mut re, &mut im);
            for v in g0.iter_mut() {
                *v = 1.0;
            }
            for v in g1.iter_mut() {
                *v = 1.0;
            }
            for j in 0..nw {
                let a = libm::pow(10.0, -(cut[0][o + j] as f64) / 20.0);
                g0[k_a + j] = a;
                g1[k_a + j] = if nch == 1 { a } else { libm::pow(10.0, -(cut[1][o + j] as f64) / 20.0) };
            }
            for k in 0..nb {
                let k2 = (big_n - k) & (big_n - 1);
                let (xlr, xli, xrr, xri) = ((re[k] + re[k2]) * 0.5, (im[k] - im[k2]) * 0.5, (im[k] + im[k2]) * 0.5, -(re[k] - re[k2]) * 0.5);
                let (d0, d1) = (g0[k] - 1.0, g1[k] - 1.0);
                let (ylr, yli, yrr, yri) = (d0 * xlr, d0 * xli, d1 * xrr, d1 * xri);
                re[k] = ylr - yri;
                im[k] = yli + yrr;
                if k > 0 && k < nb - 1 {
                    let q = big_n - k;
                    re[q] = ylr + yri;
                    im[q] = -yli + yrr;
                }
            }
            fft.run(&mut re, &mut im, true);
            let s = m * hop;
            for i in 0..big_n {
                rl[(s + i) & mask] += re[i] * win[i];
                rrg[(s + i) & mask] += im[i] * win[i];
            }
        }
        put(m * hop, (m + 1) * hop, &mut rl, &mut rrg, out_l, &mut out_r);
    }
    put(nfr * hop, (nfr - 1) * hop + big_n, &mut rl, &mut rrg, out_l, &mut out_r);
    rep.peak_db = peak;
    rep.mean_db = if cnt > 0 { sum / cnt as f64 } else { 0.0 };
    // The level change and the largest sample taken out (the artifact's figures).
    let (mut ex, mut ey, mut rem) = (0.0f64, 0.0f64, 0.0f64);
    {
        let yr: &[f32] = match out_r.as_deref() {
            Some(o) => o,
            None => out_l,
        };
        for i in 0..n {
            let (xl, xr, yl, yr) = (l[i] as f64, rr[i] as f64, out_l[i] as f64, yr[i] as f64);
            ex += xl * xl + xr * xr;
            ey += yl * yl + yr * yr;
            let d = libm::fabs(xl - yl).max(libm::fabs(xr - yr));
            if d > rem {
                rem = d;
            }
        }
    }
    rep.level_db = 10.0 * libm::log10((ey + 1e-20) / (ex + 1e-20));
    rep.removed_peak = rem;
    if cols > 0 {
        rep.cut = cut_picture(&cut, nw, k_a, nfr, big_n, hop, df, n, cols)?;
        rep.spec_in = spectrum(l, rr, rate, cols)?;
        rep.spec_out = match out_r.as_deref() {
            Some(o) => spectrum(out_l, o, rate, cols)?,
            None => spectrum(out_l, out_l, rate, cols)?,
        };
    }
    rep.marks = markers(&cut, nw, k_a, nfr, df)?;
    Some(rep)
}

/// The cut as display rows and columns, in tenths of a dB (the artifact's `cutDisplay`): each
/// column is the frame at its middle; each row the mean of its bins, the larger side's.
#[allow(clippy::too_many_arguments)]
fn cut_picture(cut: &[Vec<f32>], nw: usize, k_a: usize, nfr: usize, big_n: usize, hop: usize, df: f64, n: usize, cols: usize) -> Option<Vec<u8>> {
    let mut pic = filled(cols * ROWS, 0u8)?;
    let rows: Vec<(i64, i64)> = built(ROWS, |q| {
        let lo = F0 * libm::pow(F1 / F0, q as f64 / ROWS as f64) / df;
        let hi = F0 * libm::pow(F1 / F0, (q + 1) as f64 / ROWS as f64) / df;
        let a = (k_a as f64).max(js_round(lo));
        let b = ((k_a + nw - 1) as f64).min(a.max(js_round(hi) - 1.0));
        let (a, b) = (a as i64 - k_a as i64, b as i64 - k_a as i64);
        (a, b.max(a))
    })?;
    for c in 0..cols {
        let tc = (c as f64 + 0.5) * n as f64 / cols as f64;
        let m = js_round((tc + (big_n / 2) as f64) / hop as f64).clamp(0.0, (nfr - 1) as f64) as usize;
        let o = m * nw;
        for (q, &(a, b)) in rows.iter().enumerate() {
            if a >= nw as i64 || b < 0 {
                continue;
            }
            let mut v = 0.0f64;
            for t in cut {
                let (mut s, mut k) = (0.0f64, 0usize);
                for j in a.max(0) as usize..=(b.min(nw as i64 - 1) as usize) {
                    s += t[o + j] as f64;
                    k += 1;
                }
                if k > 0 && s / k as f64 > v {
                    v = s / k as f64;
                }
            }
            pic[q * cols + c] = js_round(v * 10.0).clamp(0.0, 255.0) as u8;
        }
    }
    Some(pic)
}

/// The strongest persistent resonances (the artifact's `markers`): the cut on every second frame
/// where it acts, the larger side's, summed per bin over half the frames and smoothed; the peaks
/// over 0.7 dB, each at the log-frequency centre of the part of it above 60 % of its height; the
/// four strongest at least 0.3 octave apart, low to high.
fn markers(cut: &[Vec<f32>], nw: usize, k_a: usize, nfr: usize, df: f64) -> Option<Vec<(f64, f64)>> {
    let mut avg = filled(nw, 0.0f64)?;
    let mut cnt = 0usize;
    let mut m = 0;
    while m < nfr {
        let any = (0..nw).any(|j| cut.iter().any(|t| t[m * nw + j] > 0.02));
        if any {
            cnt += 1;
            for j in 0..nw {
                let mut v = 0.0f64;
                for t in cut {
                    v = v.max(t[m * nw + j] as f64);
                }
                avg[j] += v;
            }
        }
        m += 2;
    }
    if cnt == 0 {
        return Some(Vec::new());
    }
    for v in avg.iter_mut() {
        *v /= nfr as f64 / 2.0;
    }
    let hw = (js_round(nw as f64 * 0.004) as i64).max(1);
    let sm: Vec<f64> = built(nw, |j| {
        let j = j as i64;
        let (mut s, mut c) = (0.0, 0usize);
        for d in -hw..=hw {
            let i = j + d;
            if i >= 0 && i < nw as i64 {
                s += avg[i as usize];
                c += 1;
            }
        }
        s / c as f64
    })?;
    // At most one peak per bin, so the pushes below never ask for more memory.
    let mut pk: Vec<(f64, f64)> = Vec::new();
    pk.try_reserve_exact(nw).ok()?;
    let wide = nw as f64 * 0.03;
    for j in 1..nw.saturating_sub(1) {
        if sm[j] >= sm[j - 1] && sm[j] > sm[j + 1] && sm[j] > 0.7 {
            let (mut a, mut b) = (j, j);
            while a > 0 && sm[a - 1] >= sm[j] * 0.6 && ((j - a) as f64) < wide {
                a -= 1;
            }
            while b < nw - 1 && sm[b + 1] >= sm[j] * 0.6 && ((b - j) as f64) < wide {
                b += 1;
            }
            let (mut sw, mut sx) = (0.0, 0.0);
            for i in a..=b {
                sw += sm[i];
                sx += sm[i] * libm::log((k_a + i) as f64 * df);
            }
            pk.push((sm[j], libm::exp(sx / sw)));
        }
    }
    sort_stable(&mut pk, |a, b| a.0 > b.0);
    let mut out: Vec<(f64, f64)> = Vec::new();
    out.try_reserve_exact(4).ok()?;
    for (v, f) in pk {
        if out.iter().all(|&(g, _)| libm::fabs(libm::log2(g / f)) > 0.3) {
            out.push((f, v));
        }
        if out.len() >= 4 {
            break;
        }
    }
    sort_stable(&mut out, |a, b| a.0 < b.0);
    Some(out)
}

/// The spectrum for the display (the artifact's `specDisplay`): one window (the Print window's
/// size) centred on each column, the mean of the two sides' powers, as log-frequency rows from 1
/// to 20 kHz in bytes over −120 to 0 dB of a full-scale sine.
fn spectrum(l: &[f32], r: &[f32], rate: f64, cols: usize) -> Option<Vec<u8>> {
    let n = l.len();
    let mut out = filled(cols * ROWS, 0u8)?;
    if n == 0 {
        return Some(out);
    }
    let (nd, _) = window_for(rate);
    let nb = nd / 2 + 1;
    let df = rate / nd as f64;
    let win = hann(nd)?;
    let fft = Fft::new(nd);
    let (mut re, mut im) = (filled(nd, 0.0f64)?, filled(nd, 0.0f64)?);
    let mut pw = filled(nb, 0.0f64)?;
    let rf = (nd as f64 / 4.0) * (nd as f64 / 4.0);
    let per = (2 * (n as i64 - 1)).max(1);
    // Each row: the mean power of the bins inside it, or where a row is narrower than a bin, the
    // dB between the two bins around its middle.
    let rows: Vec<(usize, usize, f64)> = built(ROWS, |q| {
        let lo = F0 * libm::pow(F1 / F0, q as f64 / ROWS as f64) / df;
        let hi = F0 * libm::pow(F1 / F0, (q + 1) as f64 / ROWS as f64) / df;
        let a = 1.0f64.max(libm::ceil(lo));
        let b = ((nb - 1) as f64).min(libm::ceil(hi) - 1.0);
        if b >= a && hi - lo >= 1.0 {
            (a as usize, b as usize, -1.0)
        } else {
            let kc = ((lo + hi) / 2.0).clamp(1.0, (nb - 2) as f64);
            let i = libm::floor(kc);
            // The artifact keeps the fraction in 32 bits.
            (i as usize, i as usize + 1, (kc - i) as f32 as f64)
        }
    })?;
    for c in 0..cols {
        let s0 = js_round((c as f64 + 0.5) * n as f64 / cols as f64 - (nd / 2) as f64) as i64;
        for i in 0..nd {
            let mut j = (s0 + i as i64).rem_euclid(per);
            if j >= n as i64 {
                j = per - j;
            }
            let j = j as usize;
            re[i] = l[j] as f64 * win[i];
            im[i] = r[j] as f64 * win[i];
        }
        fft.run(&mut re, &mut im, false);
        for k in 0..nb {
            let k2 = (nd - k) & (nd - 1);
            let (a, b, c2, d) = ((re[k] + re[k2]) * 0.5, (im[k] - im[k2]) * 0.5, (im[k] + im[k2]) * 0.5, (re[k] - re[k2]) * 0.5);
            pw[k] = (a * a + b * b + c2 * c2 + d * d) * 0.5 / rf;
        }
        for (q, &(a, b, fr)) in rows.iter().enumerate() {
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
            out[q * cols + c] = js_round((db - DB_MIN) / -DB_MIN * 255.0).clamp(0.0, 255.0) as u8;
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use dsp_core::signal::Rng;
    use std::vec;
    use std::vec::Vec as V;

    /// Pink-ish noise (a gentle downward tilt) with a steady resonance at `f0`, `boost` dB up.
    fn harsh(f0: f64, boost_db: f64, n: usize, rate: f64, seed: u64) -> V<f32> {
        let mut r = Rng::new(seed);
        let mut lp = 0.0;
        let a = libm::pow(10.0, boost_db / 20.0) * 0.02;
        (0..n)
            .map(|i| {
                lp += 0.3 * (r.next_f64() - lp);
                (0.2 * lp + a * libm::sin(2.0 * PI * f0 * i as f64 / rate)) as f32
            })
            .collect()
    }

    fn level_at(y: &[f32], f: f64, rate: f64) -> f64 {
        let (mut re, mut im) = (0.0, 0.0);
        for (i, v) in y.iter().enumerate() {
            let ph = 2.0 * PI * f * i as f64 / rate;
            re += *v as f64 * libm::cos(ph);
            im += *v as f64 * libm::sin(ph);
        }
        20.0 * libm::log10(libm::sqrt(re * re + im * im) / y.len() as f64 * 2.0 + 1e-12)
    }

    fn run(x: &[f32], rate: f64, p: &Params, cols: usize) -> (V<f32>, Report) {
        let mut y = vec![0f32; x.len()];
        let rep = render(x, None, rate, p, &mut y, None, cols).expect("memory");
        (y, rep)
    }

    const ALL: [Params; 3] = [DEFAULTS, Params { version: Version::Live, ..DEFAULTS }, ONE];

    #[test]
    fn version_one_renders_as_it_did() {
        // Hashes of version one's output taken before the artifact's versions were added
        // (commit 667853c): older projects sound exactly as they did.
        let h = dsp_core::hash::fnv1a_f32;
        let x = harsh(5_000.0, 24.0, 96_000, 48_000.0, 5);
        let (y, _) = run(&x, 48_000.0, &Params { depth: 1.0, ..ONE }, 8);
        assert_eq!(h(&y), 0xb682_ed9a_d587_f274);
        let a = harsh(4_000.0, 24.0, 70_000, 44_100.0, 11);
        let b = harsh(9_000.0, 24.0, 70_000, 44_100.0, 12);
        let (mut l, mut r) = (vec![0f32; a.len()], vec![0f32; a.len()]);
        render(&a, Some(&b), 44_100.0, &Params { depth: 0.8, coupled: false, speed: 0.9, sharpness: 1.0 / 12.0, ..ONE }, &mut l, Some(&mut r), 8).unwrap();
        assert_eq!((h(&l), h(&r)), (0x03cd_2ef6_7f30_7581, 0xff21_2317_5e95_2d5c));
        render(&a, Some(&b), 48_000.0, &Params { depth: 0.6, mix: 0.5, trim_db: -3.0, threshold_db: 4.0, lo: 3_000.0, hi: 12_000.0, ..ONE }, &mut l, Some(&mut r), 8).unwrap();
        assert_eq!((h(&l), h(&r)), (0xe782_f2d8_d4ff_7338, 0xe5fb_9405_edb9_e13b));
    }

    #[test]
    fn the_windows_are_the_artifacts_rescaled_to_the_rate() {
        assert_eq!(frames(48_000.0, Version::Print), (4096, 512));
        assert_eq!(frames(48_000.0, Version::Live), (2048, 512));
        assert_eq!(frames(48_000.0, Version::One), (4096, 1024));
        assert_eq!(frames(44_100.0, Version::Print), (4096, 512));
        assert_eq!(frames(96_000.0, Version::Print), (8192, 1024));
        assert_eq!(frames(96_000.0, Version::Live), (4096, 1024));
    }

    #[test]
    fn depth_zero_and_a_flat_spectrum_are_nulls() {
        for p in ALL {
            for rate in [44_100.0, 48_000.0] {
                let x = harsh(5_000.0, 20.0, 30_000, rate, 3);
                let (y, rep) = run(&x, rate, &Params { depth: 0.0, ..p }, 8);
                assert_eq!(y, x);
                assert_eq!(rep.level_db, 0.0);
                assert_eq!(rep.removed_peak, 0.0);
                // A tone below the range is left exactly as it is.
                let t: V<f32> = (0..30_000).map(|i| (0.3 * libm::sin(2.0 * PI * 300.0 * i as f64 / rate)) as f32).collect();
                let (y, _) = run(&t, rate, &p, 8);
                assert_eq!(y, t);
            }
        }
    }

    #[test]
    fn a_resonance_in_range_is_cut_and_one_outside_is_not() {
        let rate = 48_000.0;
        for p in ALL {
            for (f0, inside) in [(5_000.0, true), (1_200.0, false)] {
                let x = harsh(f0, 24.0, 96_000, rate, 5);
                let (y, rep) = run(&x, rate, &Params { depth: 1.0, ..p }, 16);
                let cut = level_at(&x[20_000..80_000], f0, rate) - level_at(&y[20_000..80_000], f0, rate);
                if inside {
                    assert!(cut > 3.0 && cut <= MAX_CUT_DB + 0.5, "{:?} {f0} Hz cut {cut} dB", p.version);
                    assert!(rep.marks.iter().any(|&(f, _)| libm::fabs(libm::log2(f / f0)) < 0.1), "marks {:?}", rep.marks);
                    assert!(rep.level_db < 0.0 && rep.removed_peak > 0.0);
                } else {
                    assert!(cut.abs() < 0.3, "{f0} Hz cut {cut} dB outside the range");
                }
            }
        }
    }

    #[test]
    fn more_depth_cuts_more_and_the_ceiling_holds() {
        let rate = 48_000.0;
        let x = harsh(6_000.0, 30.0, 96_000, rate, 8);
        for p in ALL {
            let mut prev = 0.0;
            for d in [0.25, 0.5, 1.0] {
                let (y, rep) = run(&x, rate, &Params { depth: d, ..p }, 4);
                let cut = level_at(&x[20_000..80_000], 6_000.0, rate) - level_at(&y[20_000..80_000], 6_000.0, rate);
                assert!(cut > prev, "depth {d}: {cut} dB after {prev}");
                assert!(rep.peak_db <= MAX_CUT_DB + 1e-9);
                prev = cut;
            }
        }
    }

    #[test]
    fn more_sensitivity_finds_a_smaller_bump() {
        // The artifact's thresholds: 8 dB at Low, 4 at Medium, 2 at High.
        let rate = 48_000.0;
        let x = harsh(7_000.0, 12.0, 96_000, rate, 21);
        let peaks: V<f64> = [8.0, 4.0, 2.0].iter().map(|&t| run(&x, rate, &Params { threshold_db: t, ..DEFAULTS }, 0).1.peak_db).collect();
        assert!(peaks[0] < peaks[1] && peaks[1] < peaks[2], "{peaks:?}");
    }

    #[test]
    fn coupled_on_two_identical_sides_equals_the_mono_result_and_renders_the_same_bits_twice() {
        let rate = 44_100.0;
        let x = harsh(4_000.0, 20.0, 40_000, rate, 9);
        for p in ALL {
            let (mono, _) = run(&x, rate, &p, 4);
            let (mut l, mut r) = (vec![0f32; x.len()], vec![0f32; x.len()]);
            render(&x, Some(&x), rate, &p, &mut l, Some(&mut r), 4).unwrap();
            assert_eq!(l, mono);
            assert_eq!(r, mono);
            let (mut l2, mut r2) = (vec![0f32; x.len()], vec![0f32; x.len()]);
            render(&x, Some(&x), rate, &p, &mut l2, Some(&mut r2), 4).unwrap();
            assert_eq!(l, l2);
            // Independent on identical sides matches too.
            render(&x, Some(&x), rate, &Params { coupled: false, ..p }, &mut l2, Some(&mut r2), 4).unwrap();
            assert_eq!(l2, mono);
        }
    }

    #[test]
    fn independent_cuts_each_side_at_its_own_resonance() {
        let rate = 48_000.0;
        let a = harsh(4_000.0, 24.0, 96_000, rate, 11);
        let b = harsh(9_000.0, 24.0, 96_000, rate, 12);
        for p in ALL {
            let (mut l, mut r) = (vec![0f32; a.len()], vec![0f32; a.len()]);
            render(&a, Some(&b), rate, &Params { depth: 1.0, coupled: false, ..p }, &mut l, Some(&mut r), 4).unwrap();
            let cut = |x: &[f32], y: &[f32], f: f64| level_at(&x[20_000..80_000], f, rate) - level_at(&y[20_000..80_000], f, rate);
            assert!(cut(&a, &l, 4_000.0) > 3.0, "left at 4 kHz");
            assert!(cut(&b, &r, 9_000.0) > 3.0, "right at 9 kHz");
            // Neither side is cut at the other's resonance.
            assert!(cut(&a, &l, 9_000.0).abs() < 1.0, "left at 9 kHz {}", cut(&a, &l, 9_000.0));
            assert!(cut(&b, &r, 4_000.0).abs() < 1.0, "right at 4 kHz {}", cut(&b, &r, 4_000.0));
        }
    }

    #[test]
    fn short_clips_are_not_mistaken_for_resonances() {
        for p in ALL {
            for rate in [44_100.0, 48_000.0] {
                for n in [1usize, 3, 50, 300, 2_000] {
                    let mut g = Rng::new(n as u64);
                    let x: V<f32> = (0..n).map(|_| (g.next_f64() - 0.5) as f32 * 0.5).collect();
                    let (y, rep) = run(&x, rate, &p, 4);
                    let e = |v: &[f32]| v.iter().map(|s| *s as f64 * *s as f64).sum::<f64>();
                    let db = 10.0 * libm::log10(e(&y) / e(&x));
                    assert!(db.abs() < 0.5, "{n} samples at {rate}: {db} dB, peak cut {}", rep.peak_db);
                }
            }
        }
    }

    #[test]
    fn the_report_measures_the_level_change_and_what_was_taken_out() {
        let rate = 48_000.0;
        let a = harsh(5_000.0, 24.0, 60_000, rate, 31);
        let b = harsh(8_000.0, 20.0, 60_000, rate, 32);
        let (mut l, mut r) = (vec![0f32; a.len()], vec![0f32; a.len()]);
        let rep = render(&a, Some(&b), rate, &Params { depth: 0.8, coupled: false, ..DEFAULTS }, &mut l, Some(&mut r), 0).unwrap();
        let e = |x: &[f32], y: &[f32]| x.iter().zip(y).map(|(p, q)| *p as f64 * *p as f64 + *q as f64 * *q as f64).sum::<f64>();
        let want = 10.0 * libm::log10((e(&l, &r) + 1e-20) / (e(&a, &b) + 1e-20));
        assert!((rep.level_db - want).abs() < 1e-9, "{} {}", rep.level_db, want);
        let rem = a.iter().zip(&l).chain(b.iter().zip(&r)).map(|(x, y)| (*x as f64 - *y as f64).abs()).fold(0.0, f64::max);
        assert_eq!(rep.removed_peak, rem);
        assert!(rep.cut.is_empty() && rep.spec_in.is_empty());
    }

    #[test]
    fn the_pictures_show_the_cut_and_the_resonance_before_and_after() {
        let rate = 48_000.0;
        let f0 = 6_000.0;
        let x = harsh(f0, 24.0, 96_000, rate, 41);
        let cols = 40;
        let (_, rep) = run(&x, rate, &Params { depth: 1.0, ..DEFAULTS }, cols);
        assert_eq!((rep.cut.len(), rep.spec_in.len(), rep.spec_out.len()), (cols * ROWS, cols * ROWS, cols * ROWS));
        let row = libm::floor(ROWS as f64 * libm::log(f0 / F0) / libm::log(F1 / F0)) as usize;
        let mid = cols / 2;
        // The row of the resonance is cut in the middle of the clip, and its level drops by
        // about as much (bytes are 120/255 dB each, the cut tenths of a dB).
        let cut_db = rep.cut[row * cols + mid] as f64 / 10.0;
        assert!(cut_db > 3.0, "cut {cut_db} dB at row {row}");
        let drop = (rep.spec_in[row * cols + mid] as f64 - rep.spec_out[row * cols + mid] as f64) * 120.0 / 255.0;
        assert!((drop - cut_db).abs() < 3.0, "drop {drop} dB against a cut of {cut_db} dB");
        // Far below the range nothing moves.
        assert_eq!(rep.spec_in[cols + mid], rep.spec_out[cols + mid]);
    }

    #[test]
    fn the_table_cap_admits_five_minutes_over_the_widest_range() {
        let wide = Params { lo: 1_000.0, hi: 20_000.0, coupled: false, ..DEFAULTS };
        for rate in [44_100.0, 48_000.0, 96_000.0] {
            assert!(table_len(MAX_SAMPLES, rate, &wide, true) <= MAX_TABLE);
            assert!(table_len(MAX_SAMPLES, rate, &Params { version: Version::One, ..wide }, true) <= MAX_TABLE);
        }
        assert!(table_len(3 * MAX_SAMPLES, 48_000.0, &wide, true) > MAX_TABLE);
        assert!(filled(usize::MAX / 8, 0.0f32).is_none());
        assert!(built(usize::MAX / 8, |i| i as f64).is_none());
        // The sort keeps equal keys in order, as the artifact's.
        let mut v = [(1.0, 'a'), (2.0, 'b'), (1.0, 'c'), (3.0, 'd'), (2.0, 'e')];
        sort_stable(&mut v, |a, b| a.0 > b.0);
        assert_eq!(v.map(|x| x.1), ['d', 'b', 'e', 'a', 'c']);
        // A range above Nyquist is empty: the render returns its input.
        for p in ALL {
            let x = harsh(5_000.0, 20.0, 8_000, 22_050.0, 2);
            let (y, _) = run(&x, 22_050.0, &Params { lo: 12_000.0, hi: 20_000.0, ..p }, 4);
            assert_eq!(y, x);
        }
    }
}
