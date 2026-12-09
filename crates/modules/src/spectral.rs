//! Spectral Attenuator (docs/spec/modules/spectral-attenuator.md; draft pp. 47–48; the draft
//! also calls it the Spectral Tamer, p. 1): find harshness above roughly 2 kHz and quietly turn
//! it down. Ported from the High-end tamer demo's detector, rendered over the whole clip:
//!
//! 1. The power spectrum of every frame over the range (with room for the edges).
//! 2. Smoothed over time in both directions with the Speed's time constant (800 ms Smooth to
//!    25 ms Quick), so a single hit is ignored at Smooth and a burst is caught at Quick.
//! 3. For every frame and bin, how far the bin stands above its neighbourhood (the mean dB of
//!    bands from `inner` to `outer` octaves either side, the bin itself averaged over Sharpness),
//!    less the Sensitivity's threshold, through a soft knee; times Depth and the range weight (a
//!    raised cosine over a third of an octave at each edge); under a hard ceiling of 12 dB.
//! 4. Only the change is added back to the clip (overlap-added Hann frames), so where nothing is
//!    cut the clip comes out exactly as it went in.
//!
//! Coupled reads one detector from both sides' mean power and cuts both alike; Independent runs
//! one per side.

extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;

use crate::noise::Fft;

const PI: f64 = core::f64::consts::PI;
/// The hard ceiling on the cut (p. 47: "a hard ceiling on the cut so it can't do damage").
pub const MAX_CUT_DB: f64 = 12.0;
/// Five minutes at 48 kHz: the detector keeps every frame's spectrum over the range.
pub const MAX_SAMPLES: usize = 14_400_000;
const KNEE_DB: f64 = 2.0;
const EDGE_OCT: f64 = 1.0 / 3.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    /// 0 to 1: how much of each detected excess is removed.
    pub depth: f64,
    /// How far a peak must stand above its neighbourhood, in dB (p. 47: about 10 Low to 4 High).
    pub threshold_db: f64,
    /// 0 Smooth to 1 Quick.
    pub speed: f64,
    /// The width the cut acts over, in octaves (1/16 narrow notches to 1/2 broad dips).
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
}

pub const DEFAULTS: Params = Params { depth: 0.5, threshold_db: 6.3, speed: 0.5, sharpness: 0.125, lo: 2_500.0, hi: 16_000.0, coupled: true, mix: 1.0, trim_db: 0.0 };

/// The window: 4096 samples at 48 kHz (the demo's Print), rescaled to the nearest power of two,
/// with a hop of a quarter.
pub fn window_for(rate: f64) -> (usize, usize) {
    let target = 4096.0 * rate / 48_000.0;
    let mut n = 256usize;
    while (n as f64) * libm::sqrt(2.0) < target && n < 1 << 15 {
        n <<= 1;
    }
    (n, n / 4)
}

/// Seconds of the smoothing for a Speed (800 ms Smooth down to 25 ms Quick).
pub fn tau_s(speed: f64) -> f64 {
    0.8 * libm::pow(0.025 / 0.8, speed)
}

/// What a render reports: the deepest cut, the mean cut where it acted, and up to four of the
/// strongest persistent resonances (Hz, mean cut in dB), low to high.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Report {
    pub peak_db: f64,
    pub mean_db: f64,
    pub marks: Vec<(f64, f64)>,
    /// The cut over time and frequency for the display: `cols` × `rows`, tenths of a dB.
    pub cut: Vec<u8>,
}

/// Rows of the cut picture: log frequency from 1 to 20 kHz (the display's axis, p. 47).
pub const ROWS: usize = 96;
pub const F0: f64 = 1_000.0;
pub const F1: f64 = 20_000.0;

fn hann(n: usize) -> Vec<f64> {
    (0..n).map(|i| 0.5 - 0.5 * libm::cos(2.0 * PI * i as f64 / n as f64)).collect()
}

/// The input mirrored once at each end and silent beyond, read without copying. A single mirror,
/// never a repeat: a clip shorter than the window would otherwise repeat into a line spectrum
/// that the detector reads as resonances.
fn at(x: &[f32], i: i64) -> f64 {
    let n = x.len() as i64;
    let j = if i < 0 { -i } else if i >= n { 2 * (n - 1) - i } else { i };
    if j < 0 || j >= n {
        0.0
    } else {
        x[j as usize] as f64
    }
}

/// Entries of the detector's table for a render: the frames times the bins the range needs, per
/// channel it detects on. `MAX_TABLE` caps it.
pub fn table_len(n: usize, rate: f64, p: &Params, stereo: bool) -> usize {
    let (big_n, hop) = window_for(rate);
    let nb = big_n / 2 + 1;
    let df = rate / big_n as f64;
    let k_a = ((p.lo / libm::pow(2.0, 0.9) / df) as usize).max(2);
    let k_b = (libm::ceil(p.hi * libm::pow(2.0, 0.9) / df) as usize).min(nb - 1);
    if n == 0 || k_b <= k_a {
        return 0;
    }
    let nfr = (big_n + n - 1) / hop + 1;
    let nch = if p.coupled || !stereo { 1 } else { 2 };
    nch * nfr * (k_b - k_a + 1)
}

/// The most table entries a render may hold (256 MB of f32): five minutes at 48 kHz over the
/// widest range, Independent, fits (about 56 million).
pub const MAX_TABLE: usize = 64 * 1024 * 1024;

/// Render: `out_l` and `out_r` (when stereo) get the clip with the harshness turned down.
/// `cols` sets the width of the cut picture in the report.
pub fn render(l: &[f32], r: Option<&[f32]>, rate: f64, p: &Params, out_l: &mut [f32], mut out_r: Option<&mut [f32]>, cols: usize) -> Report {
    let n = l.len();
    let rr = r.unwrap_or(l);
    let (nw_, hop) = window_for(rate);
    let big_n = nw_;
    let nb = big_n / 2 + 1;
    let df = rate / big_n as f64;
    let nfr = (big_n + n - 1) / hop + 1;
    let win = hann(big_n);
    let norm = 0.375 * big_n as f64 / hop as f64;
    let w = p.sharpness;
    let (inner, outer) = (w, w * 3.6);
    let k_a = ((p.lo / libm::pow(2.0, 0.9) / df) as usize).max(2);
    let k_b = (libm::ceil(p.hi * libm::pow(2.0, 0.9) / df) as usize).min(nb - 1);
    let mut rep = Report::default();
    out_l.copy_from_slice(l);
    if let Some(o) = out_r.as_deref_mut() {
        o.copy_from_slice(rr);
    }
    if n == 0 || k_b <= k_a {
        rep.cut = vec![0; cols * ROWS];
        return rep;
    }
    let nw = k_b - k_a + 1;
    let nch = if p.coupled || r.is_none() { 1 } else { 2 };
    let fft = Fft::new(big_n);
    let (mut re, mut im) = (vec![0.0; big_n], vec![0.0; big_n]);
    let frame = |m: usize, re: &mut [f64], im: &mut [f64]| {
        let s = (m * hop) as i64 - big_n as i64;
        for i in 0..big_n {
            re[i] = at(l, s + i as i64) * win[i];
            im[i] = at(rr, s + i as i64) * win[i];
        }
        fft.run(re, im, false);
    };
    // Passes 1 and 2: power per frame and bin, smoothed forward as it comes, then backward in
    // place (the backward pass reads each power before it overwrites it with the smoothed value).
    let aco = libm::exp(-(hop as f64) / rate / tau_s(p.speed));
    let mut pw: Vec<Vec<f32>> = (0..nch).map(|_| vec![0f32; nfr * nw]).collect();
    for m in 0..nfr {
        frame(m, &mut re, &mut im);
        for k in k_a..=k_b {
            let k2 = (big_n - k) & (big_n - 1);
            let (a, b, c, d) = ((re[k] + re[k2]) * 0.5, (im[k] - im[k2]) * 0.5, (im[k] + im[k2]) * 0.5, (re[k] - re[k2]) * 0.5);
            let (pl, pr) = (a * a + b * b, c * c + d * d);
            let j = k - k_a;
            let o = m * nw + j;
            let vals = if nch == 1 { [0.5 * (pl + pr), 0.0] } else { [pl, pr] };
            for c in 0..nch {
                pw[c][o] = vals[c] as f32;
            }
        }
    }
    // Each bin's column: smoothed forward into `col`, then backward in place, the two averaged.
    let mut col = vec![0.0f64; nfr];
    for c in 0..nch {
        let p_c = &mut pw[c];
        for j in 0..nw {
            let mut v = 0.0;
            for m in 0..nfr {
                let x = p_c[m * nw + j] as f64;
                v = if m == 0 { x } else { aco * v + (1.0 - aco) * x };
                col[m] = v;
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
    let tb: Vec<Tb> = (k_a..=k_b)
        .map(|k| Tb {
            a: cl(libm::round(k as f64 / h) as i64),
            b: cl(libm::round(k as f64 * h) as i64),
            lo: if ix(k, -inner) >= k_a as i64 { Some((cl(ix(k, -outer)), cl(ix(k, -inner)))) } else { None },
            hi: if ix(k, inner) <= k_b as i64 { Some((cl(ix(k, inner)), cl(ix(k, outer)))) } else { None },
        })
        .collect();
    let sm = |t: f64| if t <= -0.5 { 0.0 } else if t >= 0.5 { 1.0 } else { 0.5 + 0.5 * libm::sin(PI * t) };
    let rw: Vec<f64> = (0..nw).map(|j| {
        let f = (k_a + j) as f64 * df;
        sm(libm::log2(f / p.lo) / EDGE_OCT) * sm(libm::log2(p.hi / f) / EDGE_OCT)
    }).collect();
    let (mut cs, mut lf, mut cl2) = (vec![0.0; nw + 1], vec![0.0; nw], vec![0.0; nw + 1]);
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
                    let v = v * p.depth * 2.0 * rw[j];
                    MAX_CUT_DB * libm::tanh(v / MAX_CUT_DB)
                };
                cut[c][o + j] = v as f32;
            }
        }
    }
    // Pass 4: apply, adding back only the change.
    let pad = (nfr - 1) * hop + big_n;
    let (mut ol, mut orr) = (vec![0.0f64; pad], vec![0.0f64; pad]);
    let (mut g0, mut g1) = (vec![1.0f64; nb], vec![1.0f64; nb]);
    let (mut peak, mut sum, mut cnt) = (0.0f64, 0.0f64, 0usize);
    for m in 0..nfr {
        let o = m * nw;
        let mut any = false;
        for c in 0..nch {
            for j in 0..nw {
                let v = cut[c][o + j] as f64;
                if v > peak {
                    peak = v;
                }
                if v > 0.02 {
                    any = true;
                    sum += v;
                    cnt += 1;
                }
            }
        }
        if !any {
            continue;
        }
        frame(m, &mut re, &mut im);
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
            ol[s + i] += re[i] * win[i];
            orr[s + i] += im[i] * win[i];
        }
    }
    let g = p.mix / norm;
    let trim = libm::pow(10.0, p.trim_db / 20.0);
    let exact = p.trim_db == 0.0;
    for i in 0..n {
        let y = l[i] as f64 + ol[i + big_n] * g;
        out_l[i] = if exact && cnt == 0 { l[i] } else { (y * trim) as f32 };
    }
    if let Some(o) = out_r.as_deref_mut() {
        for i in 0..n {
            let y = rr[i] as f64 + orr[i + big_n] * g;
            o[i] = if exact && cnt == 0 { rr[i] } else { (y * trim) as f32 };
        }
    }
    rep.peak_db = peak;
    rep.mean_db = if cnt > 0 { sum / cnt as f64 } else { 0.0 };
    // The cut picture: for each column the frame at its middle; each row the mean of its bins.
    let mut pic = vec![0u8; cols * ROWS];
    let rows: Vec<(usize, usize)> = (0..ROWS).map(|q| {
        let lo = F0 * libm::pow(F1 / F0, q as f64 / ROWS as f64) / df;
        let hi = F0 * libm::pow(F1 / F0, (q + 1) as f64 / ROWS as f64) / df;
        let a = (libm::round(lo) as usize).max(k_a);
        let b = (libm::round(hi) as usize).saturating_sub(1).max(a).min(k_b);
        (a, b)
    }).collect();
    for col in 0..cols {
        let tc = (col as f64 + 0.5) * n as f64 / cols as f64;
        let m = (libm::round((tc + (big_n / 2) as f64) / hop as f64) as usize).min(nfr - 1);
        for (q, &(a, b)) in rows.iter().enumerate() {
            if a > k_b || b < a {
                continue;
            }
            let mut v = 0.0f64;
            for c in 0..nch {
                let mut s = 0.0;
                for k in a..=b {
                    s += cut[c][m * nw + k - k_a] as f64;
                }
                v = v.max(s / (b - a + 1) as f64);
            }
            pic[q * cols + col] = libm::round(v * 10.0).clamp(0.0, 255.0) as u8;
        }
    }
    rep.cut = pic;
    // The strongest persistent resonances: the mean cut per bin over the clip, its peaks.
    let mut avg = vec![0.0f64; nw];
    for c in 0..nch {
        for m in 0..nfr {
            for j in 0..nw {
                avg[j] = avg[j].max(0.0) + cut[c][m * nw + j] as f64 / (nfr * nch) as f64;
            }
        }
    }
    let mut pk: Vec<(f64, f64)> = Vec::new();
    for j in 1..nw.saturating_sub(1) {
        if avg[j] >= avg[j - 1] && avg[j] > avg[j + 1] && avg[j] > 0.3 {
            // The frequency is the cut's centroid around the peak, so a cut held flat at the
            // ceiling over a few bins names its middle, not one end.
            let (a, b) = (j.saturating_sub(3), (j + 3).min(nw - 1));
            let (mut s, mut w) = (0.0, 0.0);
            for i in a..=b {
                s += avg[i] * (k_a + i) as f64;
                w += avg[i];
            }
            pk.push((avg[j], if w > 0.0 { s / w * df } else { (k_a + j) as f64 * df }));
        }
    }
    pk.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(core::cmp::Ordering::Equal));
    let mut marks: Vec<(f64, f64)> = Vec::new();
    for (v, f) in pk {
        if marks.iter().all(|&(g, _)| libm::fabs(libm::log2(g / f)) > 0.3) {
            marks.push((f, v));
        }
        if marks.len() >= 4 {
            break;
        }
    }
    marks.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(core::cmp::Ordering::Equal));
    rep.marks = marks;
    rep
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use dsp_core::signal::Rng;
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

    #[test]
    fn depth_zero_and_a_flat_spectrum_are_nulls() {
        for rate in [44_100.0, 48_000.0] {
            let x = harsh(5_000.0, 20.0, 30_000, rate, 3);
            let mut y = vec![0f32; x.len()];
            render(&x, None, rate, &Params { depth: 0.0, ..DEFAULTS }, &mut y, None, 8);
            assert_eq!(y, x);
            // A tone below the range is left exactly as it is.
            let t: V<f32> = (0..30_000).map(|i| (0.3 * libm::sin(2.0 * PI * 300.0 * i as f64 / rate)) as f32).collect();
            render(&t, None, rate, &DEFAULTS, &mut y, None, 8);
            assert_eq!(y, t);
        }
    }

    #[test]
    fn a_resonance_in_range_is_cut_and_one_outside_is_not() {
        let rate = 48_000.0;
        for (f0, inside) in [(5_000.0, true), (1_200.0, false)] {
            let x = harsh(f0, 24.0, 96_000, rate, 5);
            let mut y = vec![0f32; x.len()];
            let rep = render(&x, None, rate, &Params { depth: 1.0, ..DEFAULTS }, &mut y, None, 16);
            let cut = level_at(&x[20_000..80_000], f0, rate) - level_at(&y[20_000..80_000], f0, rate);
            if inside {
                assert!(cut > 3.0 && cut <= MAX_CUT_DB + 0.5, "{f0} Hz cut {cut} dB");
                assert!(rep.marks.iter().any(|&(f, _)| libm::fabs(libm::log2(f / f0)) < 0.1), "marks {:?}", rep.marks);
            } else {
                assert!(cut.abs() < 0.3, "{f0} Hz cut {cut} dB outside the range");
            }
        }
    }

    #[test]
    fn more_depth_cuts_more_and_the_ceiling_holds() {
        let rate = 48_000.0;
        let x = harsh(6_000.0, 30.0, 96_000, rate, 8);
        let mut prev = 0.0;
        for d in [0.25, 0.5, 1.0] {
            let mut y = vec![0f32; x.len()];
            let rep = render(&x, None, rate, &Params { depth: d, ..DEFAULTS }, &mut y, None, 4);
            let cut = level_at(&x[20_000..80_000], 6_000.0, rate) - level_at(&y[20_000..80_000], 6_000.0, rate);
            assert!(cut > prev, "depth {d}: {cut} dB after {prev}");
            assert!(rep.peak_db <= MAX_CUT_DB + 1e-9);
            prev = cut;
        }
    }

    #[test]
    fn coupled_on_two_identical_sides_equals_the_mono_result_and_renders_the_same_bits_twice() {
        let rate = 44_100.0;
        let x = harsh(4_000.0, 20.0, 40_000, rate, 9);
        let mut mono = vec![0f32; x.len()];
        render(&x, None, rate, &DEFAULTS, &mut mono, None, 4);
        let (mut l, mut r) = (vec![0f32; x.len()], vec![0f32; x.len()]);
        render(&x, Some(&x), rate, &DEFAULTS, &mut l, Some(&mut r), 4);
        assert_eq!(l, mono);
        assert_eq!(r, mono);
        let (mut l2, mut r2) = (vec![0f32; x.len()], vec![0f32; x.len()]);
        render(&x, Some(&x), rate, &DEFAULTS, &mut l2, Some(&mut r2), 4);
        assert_eq!(l, l2);
        // Independent on identical sides matches too.
        render(&x, Some(&x), rate, &Params { coupled: false, ..DEFAULTS }, &mut l2, Some(&mut r2), 4);
        assert_eq!(l2, mono);
    }

    #[test]
    fn independent_cuts_each_side_at_its_own_resonance() {
        let rate = 48_000.0;
        let a = harsh(4_000.0, 24.0, 96_000, rate, 11);
        let b = harsh(9_000.0, 24.0, 96_000, rate, 12);
        let (mut l, mut r) = (vec![0f32; a.len()], vec![0f32; a.len()]);
        render(&a, Some(&b), rate, &Params { depth: 1.0, coupled: false, ..DEFAULTS }, &mut l, Some(&mut r), 4);
        let cut = |x: &[f32], y: &[f32], f: f64| level_at(&x[20_000..80_000], f, rate) - level_at(&y[20_000..80_000], f, rate);
        assert!(cut(&a, &l, 4_000.0) > 3.0, "left at 4 kHz");
        assert!(cut(&b, &r, 9_000.0) > 3.0, "right at 9 kHz");
        // Neither side is cut at the other's resonance.
        assert!(cut(&a, &l, 9_000.0).abs() < 1.0, "left at 9 kHz {}", cut(&a, &l, 9_000.0));
        assert!(cut(&b, &r, 4_000.0).abs() < 1.0, "right at 4 kHz {}", cut(&b, &r, 4_000.0));
    }

    #[test]
    fn short_clips_are_not_mistaken_for_resonances() {
        for rate in [44_100.0, 48_000.0] {
            for n in [1usize, 3, 50, 300, 2_000] {
                let mut g = Rng::new(n as u64);
                let x: V<f32> = (0..n).map(|_| (g.next_f64() - 0.5) as f32 * 0.5).collect();
                let mut y = vec![0f32; n];
                let rep = render(&x, None, rate, &DEFAULTS, &mut y, None, 4);
                let e = |v: &[f32]| v.iter().map(|s| *s as f64 * *s as f64).sum::<f64>();
                let db = 10.0 * libm::log10(e(&y) / e(&x));
                assert!(db.abs() < 0.5, "{n} samples at {rate}: {db} dB, peak cut {}", rep.peak_db);
            }
        }
    }

    #[test]
    fn the_table_cap_admits_five_minutes_over_the_widest_range() {
        assert!(table_len(MAX_SAMPLES, 48_000.0, &Params { coupled: false, ..DEFAULTS }, true) <= MAX_TABLE);
        assert!(table_len(MAX_SAMPLES, 48_000.0, &Params { lo: 1_000.0, hi: 20_000.0, coupled: false, ..DEFAULTS }, true) <= MAX_TABLE);
        assert!(table_len(4 * MAX_SAMPLES, 48_000.0, &Params { lo: 1_000.0, hi: 20_000.0, coupled: false, ..DEFAULTS }, true) > MAX_TABLE);
        // A range above Nyquist is empty: the render returns its input.
        let x = harsh(5_000.0, 20.0, 8_000, 22_050.0, 2);
        let mut y = vec![0f32; x.len()];
        render(&x, None, 22_050.0, &Params { lo: 12_000.0, hi: 20_000.0, ..DEFAULTS }, &mut y, None, 4);
        assert_eq!(y, x);
    }
}
