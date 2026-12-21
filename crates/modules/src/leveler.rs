//! The Leveler after the owner's loudness leveler artifact ("Loom: loudness leveler"; owner's
//! notes, 2026-12-10: "All FX should closely match their corresponding artifacts both in
//! processing and interface"; docs/spec/modules/smart-rider.md). It is Smart-rider's loudness
//! leveling: momentary loudness every millisecond (the Compressor's measure, `loom_comp`), and a
//! gain every millisecond that pulls each one toward the mean loudness by a share, held within
//! ±18 dB, smoothed into control points every `spacing_ms` by a Gaussian, joined by cubic Bézier
//! segments of `tension` and moved `lookahead_ms` earlier. Up to four passes measure the result
//! and adjust the share until the average deviation from the mean is the wanted fraction of what
//! it was. Milliseconds at or below −70 LUFS are left out of every measure and get no gain of
//! their own. Values the artifact keeps as 32-bit floats are kept so here, so both give the same
//! numbers.
//!
//! The curve is what Smart-rider writes to the fader lane; this file only measures and makes it.
//! The artifact's peak guard (the whole output turned down when it would clip) is left out: on a
//! channel the mix goes on after the fader.

extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;

use crate::loom_comp::{bins, energy, levels, Detector};
use dsp_core::biquad::State;
use dsp_core::loudness::k_filters;

/// Milliseconds at or below this loudness are silence to the Leveler (the artifact's GATE).
pub const GATE_LUFS: f64 = -70.0;
/// The most any one millisecond's gain asks for before smoothing, either way.
pub const RAW_MAX_DB: f64 = 18.0;
/// The most passes the Leveler makes to reach its target.
pub const PASSES: u32 = 4;

/// The artifact's five settings.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    /// "Deviation reduced by": the average deviation from the mean ends up at one over this.
    pub deviation: f64,
    /// "Curve point spacing", in milliseconds.
    pub spacing_ms: usize,
    /// "Handle tension": 0 is flat between points, 1 a classic smooth spline.
    pub tension: f64,
    /// "Look-ahead", in milliseconds: the curve moves earlier by this much.
    pub lookahead_ms: usize,
    /// "Loudness window", in milliseconds.
    pub window_ms: usize,
}

impl Params {
    /// The artifact's defaults.
    pub const DEFAULT: Params = Params { deviation: 3.0, spacing_ms: 10, tension: 1.0, lookahead_ms: 10, window_ms: 400 };

    /// Within the artifact's ranges, widened for version 8: ÷1.5 to ÷8, 2 to 200 ms, 0 to 1.5, 0 to 200 ms, 100 to 400 ms.
    pub fn fits(&self) -> bool {
        (1.5..=8.0).contains(&self.deviation)
            && (2..=200).contains(&self.spacing_ms)
            && (0.0..=1.5).contains(&self.tension)
            && self.lookahead_ms <= 200
            && (100..=400).contains(&self.window_ms)
    }
}

/// What the Leveler made, with what the artifact shows of it.
#[derive(Clone, Debug, Default)]
pub struct Leveled {
    /// The gain in dB at the start of every millisecond, one more than there are milliseconds
    /// (the last repeated).
    pub s: Vec<f32>,
    /// Momentary loudness every millisecond, before and after.
    pub l0: Vec<f32>,
    pub l2: Vec<f32>,
    /// The first channel's lowest and highest sample in every millisecond, before and after.
    pub in_lo: Vec<f32>,
    pub in_hi: Vec<f32>,
    pub out_lo: Vec<f32>,
    pub out_hi: Vec<f32>,
    /// Mean loudness and the average deviation from it, before and after (over the milliseconds
    /// above the gate).
    pub mean: f64,
    pub mad: f64,
    pub mean_out: f64,
    pub mad_out: f64,
    /// The deviation after over the deviation before (the artifact's r; 1 when nothing is leveled).
    pub ratio: f64,
    /// The curve's lowest and highest gain in dB (0 included, as the artifact counts them).
    pub gain_min: f64,
    pub gain_max: f64,
    /// The largest sample of the result, as a gain (the artifact's pk).
    pub peak: f64,
    /// How many passes were made.
    pub passes: u32,
}

/// The mean of the masked values, or their mean distance from `mu` (the artifact's `mm`).
fn mm(l: &[f32], mask: &[bool], mu: Option<f64>) -> f64 {
    let (mut s, mut c) = (0.0f64, 0.0f64);
    for i in 0..l.len() {
        if mask[i] {
            let v = l[i] as f64;
            s += match mu {
                None => v,
                Some(m) => {
                    let d = v - m;
                    if d < 0.0 {
                        -d
                    } else {
                        d
                    }
                }
            };
            c += 1.0;
        }
    }
    if c > 0.0 {
        s / c
    } else {
        0.0
    }
}

/// The gain curve (the artifact's `curve`): control points every `k` milliseconds, each the
/// Gaussian-weighted mean of the raw gains within 2.5 `k` of it (σ = `k`), joined by cubic Bézier
/// segments whose handles are `tension` times a Catmull-Rom tangent, moved `look` milliseconds
/// earlier. One more value than `raw`, the last repeated.
pub fn curve(raw: &[f32], k: usize, tension: f64, look: usize) -> Vec<f32> {
    let n = raw.len();
    if n == 0 {
        return vec![0.0];
    }
    let k = k.max(1);
    let m = n.div_ceil(k) + 3;
    let r = libm::ceil(2.5 * k as f64) as i64;
    let kk = (k * k) as f64;
    // The weights are the same for every point: work them out once, in the artifact's order.
    let q: Vec<f64> = (-r..=r).map(|d| libm::exp(-0.5 * d as f64 * d as f64 / kk)).collect();
    let mut c = vec![0.0f64; m];
    for (j, cj) in c.iter_mut().enumerate() {
        let (mut s, mut w) = (0.0f64, 0.0f64);
        for (t, d) in (-r..=r).enumerate() {
            let i = (j * k) as i64 + d;
            if i < 0 || i >= n as i64 {
                continue;
            }
            s += raw[i as usize] as f64 * q[t];
            w += q[t];
        }
        *cj = if w != 0.0 { s / w } else { 0.0 };
    }
    let kf = k as f64;
    let mut g = vec![0.0f32; n];
    for (i, gi) in g.iter_mut().enumerate() {
        let t = i as f64 / kf;
        let j = t as usize;
        let u = t - j as f64;
        let v = 1.0 - u;
        let p0 = c[j.saturating_sub(1)];
        let p1 = c[j];
        let p2 = c[j + 1];
        let p3 = c[j + 2];
        let b1 = p1 + tension * (p2 - p0) / 6.0;
        let b2 = p2 - tension * (p3 - p1) / 6.0;
        *gi = (v * v * v * p1 + 3.0 * v * v * u * b1 + 3.0 * v * u * u * b2 + u * u * u * p2) as f32;
    }
    let mut s = vec![0.0f32; n + 1];
    for i in 0..n {
        s[i] = g[(i + look).min(n - 1)];
    }
    s[n] = s[n - 1];
    s
}

/// One pass's result: the loudness after, the largest sample and the first channel's extremes.
struct Pass {
    l2: Vec<f32>,
    peak: f64,
    lo: Vec<f32>,
    hi: Vec<f32>,
}

/// Apply the curve to every sample along straight lines between the milliseconds' linear gains
/// (the artifact's `apply`), and measure the result as `energy` and `lufs` do, without keeping it.
fn pass(chs: &[&[f32]], rate: f64, s: &[f32], cnt: &[f64], window: usize) -> Pass {
    let nn = chs[0].len();
    let n = cnt.len();
    let k = rate / 1000.0;
    // The artifact maps the curve to a Float32Array of linear gains.
    let lin: Vec<f32> = s.iter().map(|v| libm::pow(10.0, *v as f64 / 20.0) as f32).collect();
    let last = lin.len() - 1;
    let kf = k_filters(rate);
    let mut e = vec![0.0f64; n];
    let (mut lo, mut hi) = (vec![0.0f32; n], vec![0.0f32; n]);
    let mut peak = 0.0f64;
    for (ch, x) in chs.iter().enumerate() {
        let (mut sh, mut hp) = (State::default(), State::default());
        for i in 0..nn.min(x.len()) {
            let t = i as f64 / k;
            let j = t as usize;
            let f = t - j as f64;
            let g = lin[j] as f64 * (1.0 - f) + lin[(j + 1).min(last)] as f64 * f;
            let v = x[i] as f64 * g;
            let a = if v < 0.0 { -v } else { v };
            if a > peak {
                peak = a;
            }
            let o = v as f32;
            let b = j.min(n - 1);
            if ch == 0 {
                if o < lo[b] {
                    lo[b] = o;
                }
                if o > hi[b] {
                    hi[b] = o;
                }
            }
            // K-weighting as `loom_comp::energy` does it: the shelf, then the high-pass, each
            // stage's output kept as a 32-bit float.
            let y1 = sh.step(&kf.1, o as f64) as f32;
            let y = hp.step(&kf.0, y1 as f64) as f32;
            e[b] += y as f64 * y as f64;
        }
    }
    Pass { l2: levels(&e, cnt, window, Detector::Loudness, chs.len()), peak, lo, hi }
}

/// The first channel's lowest and highest sample in each of `n` milliseconds, as the waveform
/// lane draws them.
fn extremes(chs: &[&[f32]], rate: f64, n: usize) -> (Vec<f32>, Vec<f32>) {
    let (mut lo, mut hi) = (vec![0.0f32; n], vec![0.0f32; n]);
    if n > 0 {
        let k = rate / 1000.0;
        for (i, v) in chs[0].iter().enumerate() {
            let b = ((i as f64 / k) as usize).min(n - 1);
            if *v < lo[b] {
                lo[b] = *v;
            }
            if *v > hi[b] {
                hi[b] = *v;
            }
        }
    }
    (lo, hi)
}

/// The largest sample of every channel, as a gain.
fn peak_of(chs: &[&[f32]]) -> f64 {
    let mut peak = 0.0f64;
    for x in chs {
        for v in x.iter() {
            let a = if *v < 0.0 { -(*v as f64) } else { *v as f64 };
            if a > peak {
                peak = a;
            }
        }
    }
    peak
}

/// Level `chs` (one or two channels of the same length) at `rate`: the artifact's Render.
pub fn level(chs: &[&[f32]], rate: f64, p: &Params) -> Leveled {
    let nn = chs.first().map_or(0, |c| c.len());
    let (e, c) = energy(chs, rate, Detector::Loudness);
    let n = e.len();
    debug_assert_eq!(n, bins(nn, rate));
    let l0 = levels(&e, &c, p.window_ms, Detector::Loudness, chs.len());
    let mask: Vec<bool> = l0.iter().map(|v| *v as f64 > GATE_LUFS).collect();
    let mean = mm(&l0, &mask, None);
    let mad = mm(&l0, &mask, Some(mean));
    let (in_lo, in_hi) = extremes(chs, rate, n);
    // Nothing above the gate, or a level that never moves: nothing to level (the artifact would
    // divide by a zero deviation).
    if n == 0 || !(mad > 0.0) {
        let peak = peak_of(chs);
        return Leveled {
            s: vec![0.0; n + 1],
            l2: l0.clone(),
            out_lo: in_lo.clone(),
            out_hi: in_hi.clone(),
            l0,
            in_lo,
            in_hi,
            mean,
            mad,
            mean_out: mean,
            mad_out: mad,
            ratio: 1.0,
            gain_min: 0.0,
            gain_max: 0.0,
            peak,
            passes: 0,
        };
    }
    let tgt = 1.0 / p.deviation;
    let mut share = 1.0 - tgt;
    let mut raw = vec![0.0f32; n];
    let mut it = 0;
    let (s, done, ratio) = loop {
        for i in 0..n {
            raw[i] = if mask[i] {
                let v = -share * (l0[i] as f64 - mean);
                (if v > RAW_MAX_DB {
                    RAW_MAX_DB
                } else if v < -RAW_MAX_DB {
                    -RAW_MAX_DB
                } else {
                    v
                }) as f32
            } else {
                0.0
            };
        }
        let s = curve(&raw, p.spacing_ms, p.tension, p.lookahead_ms);
        let done = pass(chs, rate, &s, &c, p.window_ms);
        let m2 = mm(&done.l2, &mask, None);
        let r = mm(&done.l2, &mask, Some(m2)) / mad;
        let d = r - tgt;
        if (if d < 0.0 { -d } else { d }) < 0.006 || it == PASSES - 1 {
            break (s, done, r);
        }
        let den = 1.0 - r;
        let next = share * (1.0 - tgt) / if den > 0.05 { den } else { 0.05 };
        share = if next < 2.5 { next } else { 2.5 };
        it += 1;
    };
    let (mut gain_min, mut gain_max) = (0.0f64, 0.0f64);
    for v in s.iter() {
        let v = *v as f64;
        if v < gain_min {
            gain_min = v;
        }
        if v > gain_max {
            gain_max = v;
        }
    }
    let mean_out = mm(&done.l2, &mask, None);
    let mad_out = mm(&done.l2, &mask, Some(mean_out));
    Leveled {
        s,
        l0,
        l2: done.l2,
        in_lo,
        in_hi,
        out_lo: done.lo,
        out_hi: done.hi,
        mean,
        mad,
        mean_out,
        mad_out,
        ratio,
        gain_min,
        gain_max,
        peak: done.peak,
        passes: it + 1,
    }
}

/// What a ride does to a channel, for Smart-rider's window (the artifact's lanes and figures for
/// the whole ride, its events and pins included): the momentary loudness every millisecond and
/// the first channel's extremes, before and after, and the figures over the milliseconds above
/// the gate before the ride.
#[derive(Clone, Debug, Default)]
pub struct Ridden {
    pub l0: Vec<f32>,
    pub l2: Vec<f32>,
    pub in_lo: Vec<f32>,
    pub in_hi: Vec<f32>,
    pub out_lo: Vec<f32>,
    pub out_hi: Vec<f32>,
    pub mean: f64,
    pub mad: f64,
    pub mean_out: f64,
    pub mad_out: f64,
    /// The deviation after over the deviation before (1 when nothing deviates).
    pub ratio: f64,
    /// The largest sample after the ride, as a gain.
    pub peak: f64,
}

/// Measure `input` and `out` (the same channels with the ride applied, as the mix applies it)
/// with a loudness window of `window` milliseconds.
pub fn ridden(input: &[&[f32]], out: &[&[f32]], rate: f64, window: usize) -> Ridden {
    let (e, c) = energy(input, rate, Detector::Loudness);
    let n = e.len();
    let l0 = levels(&e, &c, window, Detector::Loudness, input.len());
    let (e2, c2) = energy(out, rate, Detector::Loudness);
    let l2 = if e2.len() == n { levels(&e2, &c2, window, Detector::Loudness, out.len()) } else { vec![0.0; n] };
    let mask: Vec<bool> = l0.iter().map(|v| *v as f64 > GATE_LUFS).collect();
    let mean = mm(&l0, &mask, None);
    let mad = mm(&l0, &mask, Some(mean));
    let mean_out = mm(&l2, &mask, None);
    let mad_out = mm(&l2, &mask, Some(mean_out));
    let (in_lo, in_hi) = extremes(input, rate, n);
    let (out_lo, out_hi) = extremes(out, rate, n);
    Ridden { l0, l2, in_lo, in_hi, out_lo, out_hi, mean, mad, mean_out, mad_out, ratio: if mad > 0.0 { mad_out / mad } else { 1.0 }, peak: peak_of(out) }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Phrases that step between loud and soft every 2.5 s, over a faint noise floor: `secs` long
    /// at `rate`. (Its 400 ms window makes the Leveler slow: steps every half second would be
    /// measured after they have passed, in the artifact as here.)
    fn phrases(rate: f64, secs: f64) -> Vec<f32> {
        let n = (rate * secs) as usize;
        let mut s: u32 = 11;
        (0..n)
            .map(|i| {
                let t = i as f64 / rate;
                s = s.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let noise = ((s >> 8) as f64 / (1u32 << 24) as f64 - 0.5) * 0.002;
                let level = match ((t / 2.5) as usize) % 4 {
                    0 => 0.5,
                    1 => 0.05,
                    2 => 0.2,
                    _ => 0.02,
                };
                (level * libm::sin(2.0 * core::f64::consts::PI * 220.0 * t) + noise) as f32
            })
            .collect()
    }

    #[test]
    fn it_brings_the_deviation_to_the_wanted_share_in_at_most_four_passes() {
        for rate in [44_100.0, 48_000.0] {
            let x = phrases(rate, 12.0);
            let out = level(&[&x], rate, &Params::DEFAULT);
            assert!(out.passes >= 1 && out.passes <= PASSES);
            assert!(out.mad > 3.0, "the test signal moves: {}", out.mad);
            // ÷3 by default: within the artifact's stopping distance unless four passes ran out.
            assert!((out.ratio - 1.0 / 3.0).abs() < 0.006 || out.passes == PASSES, "{} after {}", out.ratio, out.passes);
            assert!((out.mad_out / out.mad - out.ratio).abs() < 1e-12);
            assert!(out.mad_out < out.mad / 2.0, "{} → {} (ratio {}, passes {}, gain {}..{})", out.mad, out.mad_out, out.ratio, out.passes, out.gain_min, out.gain_max);
            // One gain per millisecond and one more; loud stretches cut, soft ones lifted.
            assert_eq!(out.s.len(), out.l0.len() + 1);
            assert!(out.gain_min < -3.0 && out.gain_max > 3.0, "{} {}", out.gain_min, out.gain_max);
        }
    }

    #[test]
    fn it_renders_the_same_curve_twice_and_in_stereo_reads_both_channels() {
        let rate = 48_000.0;
        let x = phrases(rate, 4.0);
        let a = level(&[&x], rate, &Params::DEFAULT);
        let b = level(&[&x], rate, &Params::DEFAULT);
        assert_eq!(a.s, b.s);
        assert_eq!(a.l2, b.l2);
        // The same signal on both sides is 3 dB louder and levels the same way.
        let st = level(&[&x, &x], rate, &Params::DEFAULT);
        assert!((st.mean - a.mean - 10.0 * libm::log10(2.0)).abs() < 1e-3);
        for (p, q) in st.s.iter().zip(a.s.iter()) {
            assert!((p - q).abs() < 1e-3);
        }
    }

    #[test]
    fn silence_and_a_steady_level_are_left_alone() {
        let rate = 48_000.0;
        let quiet = vec![0.0f32; 48_000];
        let out = level(&[&quiet], rate, &Params::DEFAULT);
        assert!(out.s.iter().all(|v| *v == 0.0));
        assert_eq!(out.passes, 0);
        let tone: Vec<f32> = (0..96_000).map(|i| (0.3 * libm::sin(2.0 * core::f64::consts::PI * 997.0 * i as f64 / rate)) as f32).collect();
        let steady = level(&[&tone], rate, &Params::DEFAULT);
        // A steady tone deviates only where its window fills at the start.
        assert!(steady.s.iter().skip(500).all(|v| v.abs() < 0.5), "{:?}", steady.gain_max);
        assert!(level(&[], rate, &Params::DEFAULT).s == vec![0.0]);
    }

    #[test]
    fn the_curve_moves_earlier_by_the_look_ahead_and_its_points_follow_the_spacing() {
        // A raw step: the curve crosses its middle `look` milliseconds earlier.
        let raw: Vec<f32> = (0..400).map(|i| if i < 200 { 0.0 } else { -6.0 }).collect();
        let mid = |s: &[f32]| s.iter().position(|v| *v < -3.0).unwrap();
        let s0 = curve(&raw, 10, 1.0, 0);
        let s10 = curve(&raw, 10, 1.0, 10);
        assert_eq!(mid(&s0) - mid(&s10), 10);
        assert_eq!(s0.len(), 401);
        assert_eq!(s0[400], s0[399]);
        // Tension 0 is flat between points: no overshoot past the step's ends.
        let flat = curve(&raw, 20, 0.0, 0);
        assert!(flat.iter().all(|v| *v <= 1e-6 && *v >= -6.0 - 1e-6));
        // Wider spacing smooths further: the step takes longer.
        let span = |s: &[f32]| s.iter().filter(|v| **v < -0.3 && **v > -5.7).count();
        assert!(span(&curve(&raw, 40, 1.0, 0)) > span(&curve(&raw, 5, 1.0, 0)));
    }

    #[test]
    fn its_settings_hold_the_artifacts_ranges() {
        assert!(Params::DEFAULT.fits());
        for bad in [
            Params { deviation: 1.0, ..Params::DEFAULT },
            Params { deviation: 8.5, ..Params::DEFAULT },
            Params { spacing_ms: 1, ..Params::DEFAULT },
            Params { spacing_ms: 201, ..Params::DEFAULT },
            Params { tension: 1.6, ..Params::DEFAULT },
            Params { tension: -0.1, ..Params::DEFAULT },
            Params { lookahead_ms: 201, ..Params::DEFAULT },
            Params { window_ms: 50, ..Params::DEFAULT },
            Params { window_ms: 450, ..Params::DEFAULT },
        ] {
            assert!(!bad.fits(), "{bad:?}");
        }
    }

    /// The artifact's `apply`, sample by sample, as `pass` applies a curve.
    fn applied(x: &[f32], rate: f64, s: &[f32]) -> Vec<f32> {
        let lin: Vec<f32> = s.iter().map(|v| libm::pow(10.0, *v as f64 / 20.0) as f32).collect();
        let last = lin.len() - 1;
        let k = rate / 1000.0;
        x.iter()
            .enumerate()
            .map(|(i, v)| {
                let t = i as f64 / k;
                let j = t as usize;
                let f = t - j as f64;
                (*v as f64 * (lin[j] as f64 * (1.0 - f) + lin[(j + 1).min(last)] as f64 * f)) as f32
            })
            .collect()
    }

    #[test]
    fn a_ride_is_measured_as_the_leveler_measures_its_own_result() {
        for rate in [44_100.0, 48_000.0] {
            let x = phrases(rate, 6.0);
            let lev = level(&[&x], rate, &Params::DEFAULT);
            let out = applied(&x, rate, &lev.s);
            let r = ridden(&[&x], &[&out], rate, Params::DEFAULT.window_ms);
            // The same numbers: before, after, the figures and the waveform's extremes.
            assert_eq!(r.l0, lev.l0);
            assert_eq!(r.l2, lev.l2);
            assert_eq!((r.in_lo, r.in_hi, r.out_lo, r.out_hi), (lev.in_lo, lev.in_hi, lev.out_lo, lev.out_hi));
            assert_eq!((r.mean, r.mad, r.mean_out, r.mad_out, r.ratio), (lev.mean, lev.mad, lev.mean_out, lev.mad_out, lev.ratio));
            // The peak of the samples as played (32-bit), the artifact's of the product before.
            assert!((r.peak - lev.peak).abs() < 1e-7, "{} {}", r.peak, lev.peak);
            // No ride leaves everything as it was; stereo reads both channels.
            let same = ridden(&[&x, &x], &[&x, &x], rate, 400);
            assert_eq!(same.l0, same.l2);
            assert_eq!(same.ratio, 1.0);
            assert!((same.mean - lev.mean - 10.0 * libm::log10(2.0)).abs() < 1e-3);
        }
        let none = ridden(&[], &[], 48_000.0, 400);
        assert!(none.l0.is_empty() && none.ratio == 1.0 && none.peak == 0.0);
    }
}
