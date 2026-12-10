//! Pitch's graph and harmonic engine, after the owner's "Loom P: pitch graph" artifact
//! (attachment of 2026-12-10, `daw-artifacts-source.zip`, read as the «Pitch» artifact; see
//! docs/spec/gaps.md, "Pitch after the pitch graph artifact"). Ported line by line, with the
//! artifact's own numbers and its Float32 stores, so the same input renders the same samples
//! (proof: apps/web/src/session/pitch-parity.test.ts against the artifact's code).
//!
//! Analysis: YIN on a copy averaged down to about 11 kHz, one frame every 10 ms over a 30 ms
//! window, threshold 0.15, 65 Hz to 1 kHz, a parabola through the dip; frames under −50 dBFS
//! (RMS of every third sample) are unvoiced. The smoothed pitch is the mean over ±5 frames of
//! the values within 1.5 semitones.
//!
//! A drawn curve is a target for that smoothed pitch: the shift is the curve minus it, feathered
//! over 20 ms at the curve's ends, so the voice's own small movements ride on top.
//!
//! The harmonic engine ("cycle-accurate"): the exact f0 every 2.5 ms by maximising the coherent
//! energy of the first harmonics, a phase function from it, every harmonic's amplitude and phase
//! by projecting on that phase with a Hann window three cycles wide, then the same harmonics
//! again on the shifted phase, re-read from the spectral envelope so the formants stay put (or
//! follow the pitch by `formant`). The output is the input plus the new harmonics minus the old,
//! so noise is never touched. Only the voiced stretches a curve (or an automatic target) reaches
//! are rebuilt; every other sample is copied as it is. Inside a rebuilt stretch the harmonics are
//! rebuilt to its end on the phase the curve leaves behind, as the artifact rebuilds them, so the
//! part after the curve keeps its pitch but not its exact samples (docs/spec/gaps.md).

extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;
use core::f64::consts::PI;

/// The analysis frame, in seconds (the artifact's HOP).
pub const HOP_S: f64 = 0.01;

/// JavaScript's Math.round: halves go up.
fn jround(x: f64) -> f64 {
    libm::floor(x + 0.5)
}

/// JavaScript's `x || alt` for a number: zero (or NaN) gives `alt`.
fn or(x: f64, alt: f64) -> f64 {
    if x == 0.0 || x.is_nan() { alt } else { x }
}

fn sm(x: f64) -> f64 {
    if x <= 0.0 {
        0.0
    } else if x >= 1.0 {
        1.0
    } else {
        x * x * (3.0 - 2.0 * x)
    }
}

/// The analysed pitch: one value per `hop` samples (10 ms), as the artifact keeps them.
#[derive(Clone, Debug, PartialEq)]
pub struct Track {
    /// Samples per frame.
    pub hop: usize,
    /// Raw pitch, MIDI notes (69 = A4); NaN where unvoiced.
    pub p: Vec<f32>,
    /// Level, dBFS.
    pub a: Vec<f32>,
    /// The smoothed pitch, MIDI notes; NaN where unvoiced.
    pub b: Vec<f32>,
}

/// Samples per analysis frame at `fs`.
pub fn hop(fs: f64) -> usize {
    (jround(HOP_S * fs) as usize).max(1)
}

/// The artifact's `analyze()` on a mono signal.
pub fn analyse(x: &[f32], fs: f64) -> Track {
    let len = x.len();
    let dec = (jround(fs / 11_025.0) as usize).max(1);
    let sr = fs / dec as f64;
    let n = len / dec;
    let mut y = vec![0f32; n];
    for (i, v) in y.iter_mut().enumerate() {
        let mut s = 0f64;
        for j in 0..dec {
            s += x[i * dec + j] as f64;
        }
        *v = (s / dec as f64) as f32;
    }
    let hop = hop(fs);
    let nf = len / hop;
    let wn = jround(0.03 * sr) as usize;
    let tmin = (libm::floor(sr / 1000.0) as usize).max(2);
    let tmax = libm::floor(sr / 65.0) as usize;
    let mut d = vec![0f32; tmax + 2];
    let mut p = vec![f32::NAN; nf];
    let mut a = vec![0f32; nf];
    for i in 0..nf {
        let c = jround((i * hop) as f64 / dec as f64) as isize;
        let s = c - (wn as isize >> 1);
        let mut e = 0f64;
        let mut cn = 0usize;
        let mut j = 0usize;
        while j < wn * dec {
            let k = s * dec as isize + j as isize;
            if k >= 0 && (k as usize) < len {
                let v = x[k as usize] as f64;
                e += v * v;
                cn += 1;
            }
            j += 3;
        }
        a[i] = (10.0 * libm::log10(e / or(cn as f64, 1.0) + 1e-12)) as f32;
        if (a[i] as f64) < -50.0 || s < 0 || s as usize + wn + tmax + 2 >= n {
            continue;
        }
        let s = s as usize;
        for t in 1..=tmax {
            let mut sum = 0f64;
            for j in 0..wn {
                let q = y[s + j] as f64 - y[s + j + t] as f64;
                sum += q * q;
            }
            d[t] = sum as f32;
        }
        let mut run = 0f64;
        for (t, v) in d.iter_mut().enumerate().take(tmax + 1).skip(1) {
            run += *v as f64;
            *v = (*v as f64 * t as f64 / or(run, 1.0)) as f32;
        }
        let mut best: Option<usize> = None;
        let mut t = tmin;
        while t < tmax {
            if (d[t] as f64) < 0.15 {
                while t + 1 < tmax && d[t + 1] < d[t] {
                    t += 1;
                }
                best = Some(t);
                break;
            }
            t += 1;
        }
        let Some(bt) = best else { continue };
        let (aa, bb, cc) = (d[bt - 1] as f64, d[bt] as f64, d[bt + 1] as f64);
        let den = aa - 2.0 * bb + cc;
        let tau = bt as f64 + if den > 1e-12 { 0.5 * (aa - cc) / den } else { 0.0 };
        p[i] = (69.0 + 12.0 * libm::log2(sr / tau / 440.0)) as f32;
    }
    let mut b = vec![f32::NAN; nf];
    for i in 0..nf {
        if p[i].is_nan() {
            continue;
        }
        let mut s = 0f64;
        let mut c = 0usize;
        for pj in &p[i.saturating_sub(5)..=(i + 5).min(nf - 1)] {
            if !pj.is_nan() && (*pj as f64 - p[i] as f64).abs() < 1.5 {
                s += *pj as f64;
                c += 1;
            }
        }
        b[i] = (s / c as f64) as f32;
    }
    Track { hop, p, a, b }
}

/// A point of a drawn curve: time in seconds from the buffer's start, pitch in MIDI notes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Node {
    pub t: f64,
    pub m: f64,
}

/// The artifact's `cEval`: cubic Hermite segments with automatic smooth tangents. Two nodes or more.
pub fn curve_eval(nd: &[Node], t: f64) -> f64 {
    let n = nd.len();
    let mut i = 0;
    while i + 2 < n && nd[i + 1].t <= t {
        i += 1;
    }
    let p0 = nd[i.saturating_sub(1)];
    let p1 = nd[i];
    let p2 = nd[i + 1];
    let p3 = nd[(i + 2).min(n - 1)];
    let dt = or(p2.t - p1.t, 1e-6);
    let m1 = (p2.m - p0.m) / or(p2.t - p0.t, 1e-6);
    let m2 = (p3.m - p1.m) / or(p3.t - p1.t, 1e-6);
    let u = ((t - p1.t) / dt).clamp(0.0, 1.0);
    let u2 = u * u;
    let u3 = u2 * u;
    (2.0 * u3 - 3.0 * u2 + 1.0) * p1.m + (u3 - 2.0 * u2 + u) * dt * m1 + (-2.0 * u3 + 3.0 * u2) * p2.m + (u3 - u2) * dt * m2
}

/// The artifact's `bridge`: unvoiced gaps of six frames or fewer between voiced ones are filled
/// with a straight line.
pub fn bridge(a: &[f32]) -> Vec<f32> {
    let nf = a.len();
    let mut o = a.to_vec();
    let mut i = 0;
    while i < nf {
        if !o[i].is_nan() {
            i += 1;
            continue;
        }
        let mut j = i;
        while j < nf && a[j].is_nan() {
            j += 1;
        }
        if i > 0 && j < nf && j - i <= 6 {
            for (k, v) in o.iter_mut().enumerate().take(j).skip(i) {
                *v = (a[i - 1] as f64 + (a[j] as f64 - a[i - 1] as f64) * (k - i + 1) as f64 / (j - i + 1) as f64) as f32;
            }
        }
        i = j;
    }
    o
}

/// The bridged smoothed pitch at `t` seconds, between frames `fp` seconds apart (the artifact's
/// `Bi`); NaN with no frames.
pub fn smoothed_at(br: &[f32], t: f64, fp: f64) -> f64 {
    let nf = br.len();
    if nf == 0 {
        return f64::NAN;
    }
    let f = (t / fp).max(0.0).min((nf - 1) as f64);
    let a = libm::floor(f) as usize;
    let b = (a + 1).min(nf - 1);
    let u = f - a as f64;
    let (x, y) = (br[a] as f64, br[b] as f64);
    if x.is_nan() {
        y
    } else if y.is_nan() {
        x
    } else {
        x * (1.0 - u) + y * u
    }
}

/// A drawn curve's shift in cents at `t` seconds: the first curve that holds `t`, minus the
/// bridged smoothed pitch `br` (frames `fp` seconds apart), feathered over 20 ms at its ends (the
/// artifact's `shiftAt`). None where no curve holds `t`.
pub fn curve_shift(curves: &[Vec<Node>], br: &[f32], t: f64, fp: f64) -> Option<f64> {
    for nd in curves {
        let (ta, tb) = (nd[0].t, nd[nd.len() - 1].t);
        if t >= ta && t <= tb {
            let bb = smoothed_at(br, t, fp);
            return Some(if bb.is_nan() { 0.0 } else { (curve_eval(nd, t) - bb) * 100.0 * sm((t - ta).min(tb - t) / 0.02) });
        }
    }
    None
}

/// What moves the pitch: drawn curves first (in order), then a shift from elsewhere (Pitch's
/// automatic targets), in cents at a time in seconds.
pub struct Shift<'a> {
    pub curves: &'a [Vec<Node>],
    /// Extra stretches (seconds, inclusive) where `other` may be non-zero.
    pub spans: &'a [(f64, f64)],
    pub other: &'a dyn Fn(f64) -> f64,
}

/// The harmonics of one channel around a frame: the window's weights and energy, and each
/// harmonic's projection on the phase (the artifact's inner loop). `x(u)` reads sample `u` of the
/// stretch; `ph`, `cp` and `sp` the phase and its cosine and sine at `u`.
#[allow(clippy::too_many_arguments)]
fn project(x: &dyn Fn(usize) -> f64, ph: &dyn Fn(usize) -> f64, cp: &dyn Fn(usize) -> f64, sp: &dyn Fn(usize) -> f64, lo: usize, hi: usize, pc: f64, ph_w: f64, kj: usize, sr: &mut [f64], si: &mut [f64]) -> (f64, f64) {
    for k in 1..=kj {
        sr[k] = 0.0;
        si[k] = 0.0;
    }
    let (mut sw, mut ex) = (0f64, 0f64);
    for u in lo..=hi {
        let w = 0.5 * (1.0 + libm::cos(PI * (ph(u) - pc) / ph_w));
        let xv = x(u);
        let xw = w * xv;
        sw += w;
        ex += w * xv * xv;
        let (zr, zi) = (cp(u), -sp(u));
        let (mut pr, mut pi) = (zr, zi);
        for k in 1..=kj {
            sr[k] += xw * pr;
            si[k] += xw * pi;
            let t = pr * zr - pi * zi;
            pi = pr * zi + pi * zr;
            pr = t;
        }
    }
    (sw, ex)
}

/// The artifact's `renderHarm`: every channel in place. `mono` is the analysed sum, `tr` its
/// analysis, `beta` how far formants follow the pitch (0 keep, 1 follow). Returns the number of
/// pitched stretches rendered (0: nothing changed).
///
/// Each stretch streams: the phases and the input it reads are kept in rings as long as the
/// analysis window (±1.5 cycles of the stretch's lowest pitch) and two frames of harmonics, so
/// memory does not grow with the stretch. The operations and their order are the artifact's.
/// Two departures, for the engine's rules: frames map to time by the frame's whole samples
/// (`tr.hop`), so rates that are not a multiple of 100 Hz do not drift; and the gate that eases
/// the correction where the sound is not harmonic reads the mono sum, not the left channel.
pub fn render_harmonic(chs: &mut [&mut [f32]], mono: &[f32], tr: &Track, shift: &Shift, beta: f64, fs: f64) -> usize {
    let len = mono.len();
    let nf = tr.p.len();
    let nch = chs.len();
    if nf == 0 || len == 0 || nch == 0 || chs.iter().any(|c| c.len() != len) {
        return 0;
    }
    // Seconds per frame: the artifact's HOP (10 ms) on whole samples.
    let fp = tr.hop as f64 / fs;
    let hop = jround(0.0025 * fs) as usize;
    let hz = |m: f64| 440.0 * libm::pow(2.0, (m - 69.0) / 12.0);
    let fmax = if 14_000.0 < 0.45 * fs { 14_000.0 } else { 0.45 * fs };
    let pr_ = bridge(&tr.p);
    let br_ = bridge(&tr.b);
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut i = 0;
    while i < nf {
        if pr_[i].is_nan() {
            i += 1;
            continue;
        }
        let mut j = i;
        while j < nf && !pr_[j].is_nan() {
            j += 1;
        }
        runs.push((i, j - 1));
        i = j;
    }
    let touches = |ta: f64, tb: f64, a: usize, b: usize| ta <= (b + 1) as f64 * fp && tb >= a as f64 * fp;
    let act: Vec<(usize, usize)> = runs
        .into_iter()
        .filter(|&(a, b)| shift.curves.iter().any(|c| touches(c[0].t, c[c.len() - 1].t, a, b)) || shift.spans.iter().any(|&(ta, tb)| touches(ta, tb, a, b)))
        .collect();
    if act.is_empty() {
        return 0;
    }
    let shift_at = |t: f64| -> f64 { curve_shift(shift.curves, &br_, t, fp).unwrap_or_else(|| (shift.other)(t)) };
    // A mono clip is its own sum: its gate is read from the channel, as the artifact reads it.
    let same = nch == 1 && chs[0][..] == *mono;
    // Stretches are at least seven frames apart (the bridge fills shorter gaps) and reach 20 ms
    // past their frames, so no stretch reads samples another has written.
    let pad = jround(0.02 * fs) as usize;
    // Buffers kept from stretch to stretch.
    let mut xw: Vec<f64> = Vec::with_capacity(2 * jround(1.5 * fs / 60.0) as usize + 3);
    let mut fsr = [0f64; 11];
    let mut fsi = [0f64; 11];
    let mut done = 0usize;
    for &(r0, r1) in &act {
        let i0 = (r0 * tr.hop).saturating_sub(pad);
        let i1 = ((r1 + 1) * tr.hop + pad).min(len);
        if i1 <= i0 {
            continue;
        }
        let n = i1 - i0;
        let nt = (n - 1) / hop + 2;
        let tt = |j: usize| (i0 + j * hop) as f64 / fs;
        let pm = |t: f64| -> f64 {
            let f = (t / fp).max(r0 as f64).min(r1 as f64);
            let a = libm::floor(f) as usize;
            let b = (a + 1).min(r1);
            let u = f - a as f64;
            pr_[a] as f64 * (1.0 - u) + pr_[b] as f64 * u
        };
        // 1. The exact pitch: the most coherent energy of the first harmonics near the estimate.
        let mut f0 = vec![0f64; nt];
        for (j, f0j) in f0.iter_mut().enumerate() {
            let fm = hz(pm(tt(j)));
            let nc = i0 + j * hop;
            let hn = (jround(1.5 * fs / fm) as usize).max(8);
            let kr = (libm::floor(5000.0 / fm) as usize).clamp(1, 10);
            let a0 = nc.saturating_sub(hn);
            let a1 = (nc + hn).min(len - 1);
            xw.clear();
            xw.extend((a0..=a1).map(|u| mono[u] as f64 * 0.5 * (1.0 + libm::cos(PI * (u as f64 - nc as f64) / hn as f64))));
            let mut sat = |f: f64| -> f64 {
                let w = 2.0 * PI * f / fs;
                let (c, s) = (libm::cos(w), libm::sin(w));
                fsr[..=kr].iter_mut().for_each(|v| *v = 0.0);
                fsi[..=kr].iter_mut().for_each(|v| *v = 0.0);
                let mut zr = libm::cos(w * (nc - a0) as f64);
                let mut zi = libm::sin(w * (nc - a0) as f64);
                for v in &xw {
                    let (mut pr, mut pi) = (zr, zi);
                    for k in 1..=kr {
                        fsr[k] += v * pr;
                        fsi[k] += v * pi;
                        let t = pr * zr - pi * zi;
                        pi = pr * zi + pi * zr;
                        pr = t;
                    }
                    let t2 = zr * c + zi * s;
                    zi = zi * c - zr * s;
                    zr = t2;
                }
                let mut sum = 0.0;
                for k in 1..=kr {
                    sum += fsr[k] * fsr[k] + fsi[k] * fsi[k];
                }
                sum
            };
            let (mut be, mut bs) = (0.0, -1.0);
            for m in -3i32..=3 {
                let s = sat(fm * (1.0 + m as f64 * 0.005));
                if s > bs {
                    bs = s;
                    be = m as f64 * 0.005;
                }
            }
            let c0 = be;
            let (mut e0, mut b0) = (c0, -1.0);
            let mut sv = [0f64; 9];
            for m in -4i32..=4 {
                let s = sat(fm * (1.0 + c0 + m as f64 * 0.001));
                sv[(m + 4) as usize] = s;
                if s > b0 {
                    b0 = s;
                    e0 = c0 + m as f64 * 0.001;
                }
            }
            let ib = jround((e0 - c0) / 0.001) as i64 + 4;
            if ib > 0 && ib < 8 {
                let ib = ib as usize;
                let (a, b, c) = (sv[ib - 1], sv[ib], sv[ib + 1]);
                let d = a - 2.0 * b + c;
                if d < 0.0 {
                    e0 += 0.001 * 0.5 * (a - c) / d;
                }
            }
            *f0j = fm * (1.0 + e0);
        }
        let mut f0m = f0.clone();
        for j in 1..nt - 1 {
            let (a, b, c) = (f0[j - 1], f0[j], f0[j + 1]);
            f0m[j] = a.min(b).max(a.max(b).min(c));
        }
        for j in 1..nt - 1 {
            f0[j] = (f0m[j - 1] + f0m[j] + f0m[j + 1]) / 3.0;
        }
        let sj: Vec<f64> = (0..nt).map(|j| shift_at(tt(j))).collect();
        let mut fmin = 1e9;
        for v in &f0 {
            if *v < fmin {
                fmin = *v;
            }
        }
        if !(fmin > 1.0 && fmin.is_finite()) {
            continue;
        }
        let kmax = (libm::floor(fmax / fmin) as usize).clamp(2, 200);
        let kk = kmax + 1;
        let ph_w = 3.0 * PI;
        // 2. The phase functions, the original and the shifted, sample by sample, in rings as long
        //    as the analysis window and a frame either side.
        let wlen = libm::ceil(1.5 * fs / fmin) as usize + 2;
        let cap = 2 * wlen + 2 * hop + 8;
        let mut ph_r = vec![0f64; cap];
        let mut cp_r = vec![0f64; cap];
        let mut sp_r = vec![0f64; cap];
        let mut cq_r = vec![0f64; cap];
        let mut sq_r = vec![0f64; cap];
        // The input as it came in, ahead of what has been written.
        let mut xo_r = vec![0f32; cap * nch];
        let mut gen = 0usize;
        let mut filled = 0usize;
        let (mut p, mut q) = (0f64, 0f64);
        // Phases up to sample `idx` of the stretch, in order (the artifact's loop over u).
        let need = |idx: usize, gen: &mut usize, p: &mut f64, q: &mut f64, ph_r: &mut [f64], cp_r: &mut [f64], sp_r: &mut [f64], cq_r: &mut [f64], sq_r: &mut [f64]| {
            while *gen <= idx {
                let g = *gen;
                let jf = g as f64 / hop as f64;
                let j = (libm::floor(jf) as usize).min(nt - 2);
                let fr = jf - j as f64;
                let f = f0[j] * (1.0 - fr) + f0[j + 1] * fr;
                let rho = libm::pow(2.0, (sj[j] * (1.0 - fr) + sj[j + 1] * fr) / 1200.0);
                let r = g % cap;
                ph_r[r] = *p;
                cp_r[r] = libm::cos(*p);
                sp_r[r] = libm::sin(*p);
                cq_r[r] = libm::cos(*q);
                sq_r[r] = libm::sin(*q);
                *p += 2.0 * PI * f / fs;
                *q += 2.0 * PI * f * rho / fs;
                *gen += 1;
            }
        };
        // Two frames of harmonics: [slot][channel][ar, ai, br, bi][harmonic].
        let mut coef = vec![0f32; 2 * nch * 4 * kk];
        let mut sr = vec![0f64; kk];
        let mut si = vec![0f64; kk];
        let mut ar = vec![0f64; kk];
        let mut ai = vec![0f64; kk];
        let mut la = vec![0f64; kk];
        let mut ls = vec![0f64; kk];
        let (mut lo, mut hi) = (0usize, 0usize);
        let mut have = 0usize;
        for u in 0..n {
            let jf = u as f64 / hop as f64;
            let j = (libm::floor(jf) as usize).min(nt - 2);
            let fr = jf - j as f64;
            // 3. The harmonics in the phase domain, a frame ahead of the synthesis.
            while have <= j + 1 {
                let jj = have;
                have += 1;
                let pci = (jj * hop).min(n - 1);
                need(pci, &mut gen, &mut p, &mut q, &mut ph_r, &mut cp_r, &mut sp_r, &mut cq_r, &mut sq_r);
                let pc = ph_r[pci % cap];
                need(lo, &mut gen, &mut p, &mut q, &mut ph_r, &mut cp_r, &mut sp_r, &mut cq_r, &mut sq_r);
                while lo < n - 1 && ph_r[lo % cap] < pc - ph_w {
                    lo += 1;
                    need(lo, &mut gen, &mut p, &mut q, &mut ph_r, &mut cp_r, &mut sp_r, &mut cq_r, &mut sq_r);
                }
                if hi < lo {
                    hi = lo;
                }
                while hi < n - 1 {
                    need(hi + 1, &mut gen, &mut p, &mut q, &mut ph_r, &mut cp_r, &mut sp_r, &mut cq_r, &mut sq_r);
                    if ph_r[(hi + 1) % cap] <= pc + ph_w {
                        hi += 1;
                    } else {
                        break;
                    }
                }
                // The input this frame reads, kept before the synthesis writes over it.
                while filled <= hi {
                    for (c, ch) in chs.iter().enumerate() {
                        xo_r[c * cap + filled % cap] = ch[i0 + filled];
                    }
                    filled += 1;
                }
                let kj = (libm::floor(fmax / f0[jj]) as usize).min(kmax);
                let rj = libm::pow(2.0, sj[jj] / 1200.0);
                let slot = jj % 2;
                let phf = |u: usize| ph_r[u % cap];
                let cpf = |u: usize| cp_r[u % cap];
                let spf = |u: usize| sp_r[u % cap];
                // The gate: how harmonic the sound is here, read from the mono sum.
                let mut wq = 1.0;
                if !same {
                    let (sw, ex) = project(&|u: usize| mono[i0 + u] as f64, &phf, &cpf, &spf, lo, hi, pc, ph_w, kj, &mut sr, &mut si);
                    if sw >= 1e-9 {
                        let mut eh = 0.0;
                        for k in 1..=kj {
                            let (a, b) = (2.0 * sr[k] / sw, 2.0 * si[k] / sw);
                            eh += (a * a + b * b) / 2.0;
                        }
                        let tj = tt(jj);
                        wq = sm((eh / (ex / sw + 1e-12) - 0.15) / 0.45) * sm((tj - r0 as f64 * fp).min((r1 + 1) as f64 * fp - tj) / 0.03);
                    }
                }
                for c in 0..nch {
                    let base = (slot * nch + c) * 4 * kk;
                    coef[base..base + 4 * kk].iter_mut().for_each(|v| *v = 0.0);
                    let xr = &xo_r[c * cap..(c + 1) * cap];
                    let (sw, ex) = project(&|u: usize| xr[u % cap] as f64, &phf, &cpf, &spf, lo, hi, pc, ph_w, kj, &mut sr, &mut si);
                    if sw < 1e-9 {
                        continue;
                    }
                    let mut eh = 0.0;
                    for k in 1..=kj {
                        ar[k] = 2.0 * sr[k] / sw;
                        ai[k] = 2.0 * si[k] / sw;
                        eh += (ar[k] * ar[k] + ai[k] * ai[k]) / 2.0;
                        la[k] = libm::log(libm::hypot(ar[k], ai[k]) + 1e-9);
                    }
                    if same && c == 0 {
                        let tj = tt(jj);
                        wq = sm((eh / (ex / sw + 1e-12) - 0.15) / 0.45) * sm((tj - r0 as f64 * fp).min((r1 + 1) as f64 * fp - tj) / 0.03);
                    }
                    let hw = (jround(100.0 / f0[jj]) as usize).max(1);
                    for k in 1..=kj {
                        let (mut a, mut m) = (0.0, 0.0);
                        for v in &la[k.saturating_sub(hw).max(1)..=(k + hw).min(kj)] {
                            a += *v;
                            m += 1.0;
                        }
                        ls[k] = a / m;
                    }
                    let env = |x: f64| -> f64 {
                        let x = x.max(1.0).min(kj as f64);
                        let a = libm::floor(x) as usize;
                        let b = (a + 1).min(kj);
                        ls[a] + (ls[b] - ls[a]) * (x - a as f64)
                    };
                    let follow = libm::pow(rj, 1.0 - beta);
                    for k in 1..=kj {
                        coef[base + k] = (wq * ar[k]) as f32;
                        coef[base + kk + k] = (wq * ai[k]) as f32;
                        let g = if k as f64 * f0[jj] * rj >= 0.47 * fs { 0.0 } else { libm::exp(env(k as f64 * follow) - ls[k]).max(0.05).min(20.0) };
                        coef[base + 2 * kk + k] = (wq * ar[k] * g) as f32;
                        coef[base + 3 * kk + k] = (wq * ai[k] * g) as f32;
                    }
                }
            }
            // 4. The harmonics again on the shifted phase; the output is the input plus new minus old.
            need(u, &mut gen, &mut p, &mut q, &mut ph_r, &mut cp_r, &mut sp_r, &mut cq_r, &mut sq_r);
            while filled <= u {
                for (c, ch) in chs.iter().enumerate() {
                    xo_r[c * cap + filled % cap] = ch[i0 + filled];
                }
                filled += 1;
            }
            let r = u % cap;
            let (zr, zi, wr, wi) = (cp_r[r], sp_r[r], cq_r[r], sq_r[r]);
            let (s0, s1) = (j % 2, (j + 1) % 2);
            for (c, ch) in chs.iter_mut().enumerate() {
                let b0 = (s0 * nch + c) * 4 * kk;
                let b1 = (s1 * nch + c) * 4 * kk;
                let (mut pr, mut pi, mut qr, mut qi) = (zr, zi, wr, wi);
                let mut d = 0f64;
                for k in 1..=kmax {
                    let (x0, x1) = (coef[b0 + k] as f64, coef[b1 + k] as f64);
                    let a1 = x0 + (x1 - x0) * fr;
                    let (x0, x1) = (coef[b0 + kk + k] as f64, coef[b1 + kk + k] as f64);
                    let a2 = x0 + (x1 - x0) * fr;
                    let (x0, x1) = (coef[b0 + 2 * kk + k] as f64, coef[b1 + 2 * kk + k] as f64);
                    let c1 = x0 + (x1 - x0) * fr;
                    let (x0, x1) = (coef[b0 + 3 * kk + k] as f64, coef[b1 + 3 * kk + k] as f64);
                    let c2 = x0 + (x1 - x0) * fr;
                    d += c1 * qr - c2 * qi - a1 * pr + a2 * pi;
                    let t = pr * zr - pi * zi;
                    pi = pr * zi + pi * zr;
                    pr = t;
                    let t = qr * wr - qi * wi;
                    qi = qr * wi + qi * wr;
                    qr = t;
                }
                ch[i0 + u] = (ch[i0 + u] as f64 + d) as f32;
            }
        }
        done += 1;
    }
    done
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;

    /// A voice-like tone: ten harmonics falling 6 dB per octave, `cents` off `hz`.
    fn tone(hz: f64, cents: f64, secs: f64, fs: f64) -> Vec<f32> {
        let f = hz * libm::pow(2.0, cents / 1200.0);
        let n = (secs * fs) as usize;
        (0..n).map(|i| {
            let mut s = 0.0;
            for k in 1..=10 {
                s += libm::sin(2.0 * PI * f * k as f64 * i as f64 / fs) / k as f64;
            }
            let e = (i as f64 / (0.02 * fs)).min((n - i) as f64 / (0.02 * fs)).min(1.0);
            (0.2 * s * e) as f32
        }).collect()
    }

    fn noise(secs: f64, fs: f64, seed: u32) -> Vec<f32> {
        let mut s = seed;
        (0..(secs * fs) as usize).map(|_| {
            s = s.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            ((s >> 8) as f32 / (1u32 << 24) as f32 - 0.5) * 0.02
        }).collect()
    }

    /// The median raw pitch over voiced frames from `a` to `b` seconds.
    fn median(tr: &Track, a: f64, b: f64) -> f64 {
        let mut v: Vec<f64> = (0..tr.p.len()).filter(|&i| i as f64 * HOP_S >= a && (i as f64 * HOP_S) < b && !tr.p[i].is_nan()).map(|i| tr.p[i] as f64).collect();
        v.sort_by(|x, y| x.partial_cmp(y).unwrap());
        v[v.len() / 2]
    }

    const NONE: &dyn Fn(f64) -> f64 = &|_| 0.0;

    #[test]
    fn a_drawn_curve_moves_the_pitch_onto_it_and_leaves_the_rest_bit_for_bit() {
        for fs in [44_100.0, 48_000.0] {
            // A3 30 cents sharp for 1 s, a gap of noise, then C4 20 cents flat.
            let mut x = tone(220.0, 30.0, 1.0, fs);
            let gap = x.len();
            x.extend(noise(0.4, fs, 5));
            let after = x.len();
            x.extend(tone(261.6256, -20.0, 0.8, fs));
            let tr = analyse(&x, fs);
            assert!((median(&tr, 0.2, 0.8) - 57.30).abs() < 0.03, "A3 read at {}", median(&tr, 0.2, 0.8));
            // A flat curve at A3 over the first note only.
            let curve = vec![Node { t: 0.1, m: 57.0 }, Node { t: 0.9, m: 57.0 }];
            let orig = x.clone();
            let mono = x.clone();
            let shift = Shift { curves: &[curve], spans: &[], other: NONE };
            let k = render_harmonic(&mut [&mut x[..]], &mono, &tr, &shift, 0.0, fs);
            assert_eq!(k, 1, "one pitched stretch rendered");
            let tr2 = analyse(&x, fs);
            let got = median(&tr2, 0.3, 0.7);
            assert!((got - 57.0).abs() < 0.03, "corrected to {got} at {fs}");
            // The noise and the second note are the same bits; so is the first note's far edge.
            let m = (0.05 * fs) as usize;
            assert_eq!(&x[gap + m..], &orig[gap + m..], "everything after the first note is untouched");
            let _ = after;
        }
    }

    #[test]
    fn formants_stay_put_or_follow_the_pitch() {
        let fs = 48_000.0;
        // A 125 Hz voice through one broad resonance at 1 kHz.
        let n = (1.0 * fs) as usize;
        let x: Vec<f32> = (0..n).map(|i| {
            let mut s = 0.0;
            for k in 1..=40 {
                let f = 125.0 * k as f64;
                let g = 1.0 / (1.0 + ((f - 1000.0) / 250.0) * ((f - 1000.0) / 250.0));
                s += g * libm::sin(2.0 * PI * f * i as f64 / fs);
            }
            let e = (i as f64 / (0.02 * fs)).min((n - i) as f64 / (0.02 * fs)).min(1.0);
            (0.05 * s * e) as f32
        }).collect();
        let tr = analyse(&x, fs);
        let base = median(&tr, 0.2, 0.8);
        // Up four semitones: kept, the loudest harmonic stays near 1 kHz; followed, it moves up
        // with the pitch to about 1.26 kHz.
        let curve = vec![Node { t: 0.05, m: base + 4.0 }, Node { t: 0.95, m: base + 4.0 }];
        // The spectral centroid of the harmonics, from 0.4 s to 0.6 s.
        let centroid = |y: &[f32], f: f64| -> f64 {
            let (a, b) = ((0.4 * fs) as usize, (0.6 * fs) as usize);
            let (mut num, mut den) = (0.0, 0.0);
            for k in 1..=30 {
                let (mut re, mut im) = (0.0, 0.0);
                for (i, v) in y[a..b].iter().enumerate() {
                    let w = 2.0 * PI * f * k as f64 * (a + i) as f64 / fs;
                    re += *v as f64 * libm::cos(w);
                    im += *v as f64 * libm::sin(w);
                }
                let amp = libm::sqrt(re * re + im * im);
                num += amp * f * k as f64;
                den += amp;
            }
            num / den
        };
        let before = centroid(&x, 125.0);
        let after = |beta: f64| -> f64 {
            let mut y = x.clone();
            let shift = Shift { curves: core::slice::from_ref(&curve), spans: &[], other: NONE };
            render_harmonic(&mut [&mut y[..]], &x, &tr, &shift, beta, fs);
            centroid(&y, 125.0 * libm::pow(2.0, 4.0 / 12.0))
        };
        let kept = after(0.0);
        let followed = after(1.0);
        let up = libm::pow(2.0, 4.0 / 12.0);
        assert!((kept / before - 1.0).abs() < 0.05, "kept: centroid {before:.0} Hz became {kept:.0} Hz");
        assert!((followed / (before * up) - 1.0).abs() < 0.05, "followed: centroid {before:.0} Hz became {followed:.0} Hz");
    }

    #[test]
    fn renders_repeat_bit_for_bit_and_stereo_moves_both_channels_alike() {
        let fs = 44_100.0;
        let l = tone(196.0, 25.0, 0.8, fs);
        let r: Vec<f32> = l.iter().map(|v| v * 0.5).collect();
        let mono: Vec<f32> = l.iter().zip(&r).map(|(a, b)| ((*a as f64 + *b as f64) / 2.0) as f32).collect();
        let tr = analyse(&mono, fs);
        let curve = vec![Node { t: 0.1, m: 55.0 }, Node { t: 0.4, m: 55.5 }, Node { t: 0.7, m: 55.0 }];
        let run = || {
            let (mut a, mut b) = (l.clone(), r.clone());
            let shift = Shift { curves: core::slice::from_ref(&curve), spans: &[], other: NONE };
            render_harmonic(&mut [&mut a[..], &mut b[..]], &mono, &tr, &shift, 0.0, fs);
            (a, b)
        };
        let (a1, b1) = run();
        let (a2, b2) = run();
        assert_eq!(a1, a2);
        assert_eq!(b1, b2);
        // The right channel is half the left, before and after.
        let worst = a1.iter().zip(&b1).map(|(x, y)| (*x as f64 * 0.5 - *y as f64).abs()).fold(0.0, f64::max);
        assert!(worst < 1e-5, "the channels moved alike ({worst})");
    }

    #[test]
    fn no_curve_and_no_shift_changes_nothing() {
        let fs = 48_000.0;
        let mut x = tone(220.0, 30.0, 0.5, fs);
        let orig = x.clone();
        let tr = analyse(&x, fs);
        let shift = Shift { curves: &[], spans: &[], other: NONE };
        assert_eq!(render_harmonic(&mut [&mut x[..]], &orig, &tr, &shift, 0.0, fs), 0);
        assert_eq!(x, orig);
        // A span with no shift renders, and gives back the same bits.
        let shift = Shift { curves: &[], spans: &[(0.0, 0.5)], other: NONE };
        assert_eq!(render_harmonic(&mut [&mut x[..]], &orig, &tr, &shift, 0.0, fs), 1);
        assert_eq!(x, orig);
    }

    #[test]
    fn frames_map_to_time_by_their_whole_samples_at_any_rate() {
        // 22.05 kHz: a frame is 221 samples, not 220.5; frame 3986 sits at 39.97 s, not 39.86 s.
        let fs = 22_050.0;
        let h = hop(fs);
        assert_eq!(h, 221);
        let fp = h as f64 / fs;
        let br: Vec<f32> = (0..5_000).map(|i| if i < 3_990 { 57.3 } else { 59.8 }).collect();
        assert_eq!(smoothed_at(&br, 3_986.0 * fp, fp), 57.3f32 as f64);
        assert_eq!(smoothed_at(&br, 3_995.0 * fp, fp), 59.8f32 as f64);
        // At 44.1 and 48 kHz a frame is exactly the artifact's 10 ms.
        assert_eq!(hop(44_100.0) as f64 / 44_100.0, HOP_S);
        assert_eq!(hop(48_000.0) as f64 / 48_000.0, HOP_S);
        assert!(smoothed_at(&[], 1.0, fp).is_nan());
    }

    #[test]
    fn the_harmonic_gate_reads_the_mono_sum_so_a_voice_on_either_side_moves() {
        let fs = 48_000.0;
        let v = tone(220.0, 30.0, 1.0, fs);
        let zero = vec![0f32; v.len()];
        let curve = vec![Node { t: 0.1, m: 57.0 }, Node { t: 0.9, m: 57.0 }];
        let mut got = [0.0; 2];
        for (side, out) in got.iter_mut().enumerate() {
            let (mut l, mut r) = if side == 0 { (v.clone(), zero.clone()) } else { (zero.clone(), v.clone()) };
            let mono: Vec<f32> = l.iter().zip(r.iter()).map(|(a, b)| ((*a as f64 + *b as f64) / 2.0) as f32).collect();
            let tr = analyse(&mono, fs);
            let other = |_: f64| 0.0;
            render_harmonic(&mut [&mut l[..], &mut r[..]], &mono, &tr, &Shift { curves: &[curve.clone()], spans: &[], other: &other }, 0.0, fs);
            let moved = if side == 0 { l } else { r };
            *out = median(&analyse(&moved, fs), 0.3, 0.7);
        }
        assert!((got[0] - 57.0).abs() < 0.03, "left {}", got[0]);
        assert!((got[1] - 57.0).abs() < 0.03, "right {}", got[1]);
    }

    #[test]
    fn the_curve_is_smooth_through_its_nodes() {
        let nd = [Node { t: 0.0, m: 60.0 }, Node { t: 1.0, m: 62.0 }, Node { t: 2.0, m: 61.0 }];
        assert_eq!(curve_eval(&nd, 0.0), 60.0);
        assert_eq!(curve_eval(&nd, 1.0), 62.0);
        assert_eq!(curve_eval(&nd, 2.0), 61.0);
        assert_eq!(curve_eval(&nd, -1.0), 60.0);
        assert_eq!(curve_eval(&nd, 3.0), 61.0);
        let mid = curve_eval(&nd, 0.5);
        assert!(mid > 60.9 && mid < 61.4, "{mid}");
    }
}
