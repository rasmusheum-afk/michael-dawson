//! Send compensation (docs/spec/modules/aux.md; draft pp. 69–71). A send adds its return to the
//! mix, so the channel sounds louder and its tone shifts. The compensation is measured from two
//! renders instead of predicted: the channel's dry contribution and the return its sends add.
//! Several sends on one channel are solved jointly (their returns are summed before the solve),
//! so the caps apply to the total.
//!
//! The solve, as p. 70 sets it out:
//! 1. Measure the dry and the return per 1/3-octave band, on the mono sum.
//! 2. Fix tone first. The return adds as power, so a band where the return carries a share ρ of
//!    the dry's power wants the dry at √(1 − ρ), not the negative of the dB difference. The
//!    overall change is removed from that, leaving the tonal shape, which three broad bands
//!    correct, capped at ±4 dB each. Where ρ ≥ 1 the EQ cannot fix it: the solve is Limited.
//! 3. Then fix level. The loudness of the corrected dry plus the return is measured again
//!    (gated, K-weighted) against the dry alone; what remains is the fader offset, capped at ±3 dB.
//! Strength multiplies the result (p. 71: a loudness match is not a perceptual match).

extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;
use dsp_core::biquad::{Coeffs, Kind, Params, State};
use dsp_core::loudness;

use crate::noise::Fft;

/// The broad bands of the EQ layer: centre frequency and Q.
pub const BANDS: [(f64, f64); 3] = [(150.0, 0.7), (800.0, 0.7), (4_000.0, 0.7)];
/// Where each broad band's region of 1/3-octave bands ends (Hz).
const REGION_EDGES: [f64; 2] = [400.0, 2_000.0];
pub const EQ_CAP_DB: f64 = 4.0;
pub const LEVEL_CAP_DB: f64 = 3.0;
/// A band quieter than this share of the loudest is left out of the solve.
const FLOOR: f64 = 1e-6;
/// The analysis frame, in milliseconds (rescaled by the rate to a power of two).
const FRAME_MS: f64 = 85.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Off,
    Tone,
    ToneLevel,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Solve {
    /// The EQ layer's gains, one per broad band, in dB.
    pub gains_db: [f64; 3],
    /// The fader offset in dB.
    pub offset_db: f64,
    /// Loudness left over after the compensation: (dry corrected + return) against the dry, LU.
    pub residual_lu: f64,
    /// The largest tonal error left in a band that carries energy, dB.
    pub tone_residual_db: f64,
    /// The return is as loud as the dry in some band, or a cap was reached.
    pub limited: bool,
}

pub const NONE: Solve = Solve { gains_db: [0.0; 3], offset_db: 0.0, residual_lu: 0.0, tone_residual_db: 0.0, limited: false };

/// The 1/3-octave centres from 25 Hz to below the analysis top.
fn centres(rate: f64) -> Vec<f64> {
    let top = if rate * 0.45 < 20_000.0 { rate * 0.45 } else { 20_000.0 };
    let mut out = Vec::new();
    let mut k: i32 = -16; // 1000 · 2^(−16/3) ≈ 25 Hz
    loop {
        let f = 1_000.0 * libm::exp2(k as f64 / 3.0);
        if f > top {
            break;
        }
        out.push(f);
        k += 1;
    }
    out
}

/// Power per 1/3-octave band of the mono sum, summed over Hann frames with half overlap.
fn band_powers(l: &[f32], r: Option<&[f32]>, rate: f64, fc: &[f64]) -> Vec<f64> {
    let want = libm::round(FRAME_MS * rate / 1000.0) as usize;
    let mut n = 256usize;
    while n < want {
        n <<= 1;
    }
    let fft = Fft::new(n);
    let hop = n / 2;
    let win: Vec<f64> = (0..n).map(|i| 0.5 - 0.5 * libm::cos(2.0 * core::f64::consts::PI * i as f64 / n as f64)).collect();
    let mut bins = vec![0f64; n / 2 + 1];
    let mut re = vec![0f64; n];
    let mut im = vec![0f64; n];
    let len = l.len();
    let mut start = 0usize;
    while start < len {
        for i in 0..n {
            let at = start + i;
            let x = if at < len {
                let a = l[at] as f64;
                match r {
                    Some(r) => (a + r[at] as f64) * 0.5,
                    None => a,
                }
            } else {
                0.0
            };
            re[i] = x * win[i];
            im[i] = 0.0;
        }
        fft.run(&mut re, &mut im, false);
        for k in 0..=n / 2 {
            bins[k] += re[k] * re[k] + im[k] * im[k];
        }
        start += hop;
    }
    let df = rate / n as f64;
    let edge = libm::exp2(1.0 / 6.0);
    fc.iter()
        .map(|&f| {
            let (lo, hi) = (f / edge, f * edge);
            let mut s = 0.0;
            for (k, b) in bins.iter().enumerate() {
                let fk = k as f64 * df;
                if fk >= lo && fk < hi {
                    s += *b;
                }
            }
            s
        })
        .collect()
}

fn coeffs(gains: &[f64; 3], rate: f64) -> [Coeffs; 3] {
    let c = |i: usize| Coeffs::new(Params { kind: Kind::Peaking, freq: BANDS[i].0, q: BANDS[i].1, gain_db: gains[i] }, rate);
    [c(0), c(1), c(2)]
}

/// The EQ layer's response at `f` Hz, in dB.
fn response_db(c: &[Coeffs; 3], f: f64, rate: f64) -> f64 {
    let m = c[0].magnitude(f, rate) * c[1].magnitude(f, rate) * c[2].magnitude(f, rate);
    20.0 * libm::log10(m)
}

fn eq_copy(x: &[f32], c: &[Coeffs; 3]) -> Vec<f32> {
    let mut out = x.to_vec();
    for k in c {
        State::default().process(k, &mut out);
    }
    out
}

fn lufs(l: &[f32], r: &[f32], rate: f64) -> f64 {
    let mut scratch = vec![0f64; loudness::blocks(l.len(), rate)];
    loudness::integrated(l, Some(r), rate, &mut scratch)
}

/// Solve the compensation for a channel: `dry` is its contribution to the mix (after its inserts
/// and fader), `ret` the return its sends add. All four slices are as long.
pub fn solve(dry_l: &[f32], dry_r: &[f32], ret_l: &[f32], ret_r: &[f32], rate: f64, mode: Mode, strength: f64) -> Solve {
    let n = dry_l.len().min(dry_r.len()).min(ret_l.len()).min(ret_r.len());
    if mode == Mode::Off || n == 0 || !(rate > 0.0) {
        return NONE;
    }
    let (dl, dr, rl, rr) = (&dry_l[..n], &dry_r[..n], &ret_l[..n], &ret_r[..n]);
    let fc = centres(rate);
    let pd = band_powers(dl, Some(dr), rate, &fc);
    let pr = band_powers(rl, Some(rr), rate, &fc);
    let loudest = pd.iter().fold(0.0f64, |a, &b| if b > a { b } else { a });
    if loudest <= 0.0 {
        return NONE;
    }
    // Wanted dry change per band (dB), and whether the EQ can reach it.
    let mut limited = false;
    let mut want = vec![0f64; fc.len()];
    let mut weight = vec![0f64; fc.len()];
    for b in 0..fc.len() {
        if pd[b] < loudest * FLOOR {
            continue;
        }
        let rho = pr[b] / pd[b];
        weight[b] = pd[b];
        if rho >= 1.0 {
            limited = true;
            want[b] = -24.0;
        } else {
            want[b] = 10.0 * libm::log10(1.0 - rho);
        }
    }
    let wsum: f64 = weight.iter().sum();
    let overall = want.iter().zip(&weight).map(|(a, w)| a * w).sum::<f64>() / wsum;
    // The tonal shape, averaged into each broad band's region.
    let mut gains = [0f64; 3];
    for (i, g) in gains.iter_mut().enumerate() {
        let lo = if i == 0 { 0.0 } else { REGION_EDGES[i - 1] };
        let hi = if i == 2 { f64::INFINITY } else { REGION_EDGES[i] };
        let (mut s, mut w) = (0.0, 0.0);
        for b in 0..fc.len() {
            if fc[b] >= lo && fc[b] < hi && weight[b] > 0.0 {
                s += (want[b] - overall) * weight[b];
                w += weight[b];
            }
        }
        // Strength scales the solve, and the cap holds on the result.
        let raw = (if w > 0.0 { s / w } else { 0.0 }) * strength;
        if raw > EQ_CAP_DB || raw < -EQ_CAP_DB {
            limited = true;
        }
        *g = if raw > EQ_CAP_DB { EQ_CAP_DB } else if raw < -EQ_CAP_DB { -EQ_CAP_DB } else { raw };
    }
    let c = coeffs(&gains, rate);
    let el = eq_copy(dl, &c);
    let er = eq_copy(dr, &c);
    let dry = lufs(dl, dr, rate);
    let sum = |gain: f64| -> (Vec<f32>, Vec<f32>) {
        let g = libm::pow(10.0, gain / 20.0);
        ((0..n).map(|i| (el[i] as f64 * g + rl[i] as f64) as f32).collect(), (0..n).map(|i| (er[i] as f64 * g + rr[i] as f64) as f32).collect())
    };
    let mut offset = 0.0;
    if mode == Mode::ToneLevel {
        // The loudness of a sum is not linear in the dry gain, so the offset is refined a few
        // times against the re-measured result (a fixed count keeps it deterministic).
        for _ in 0..4 {
            let (sl, sr) = sum(offset);
            let over = lufs(&sl, &sr, rate) - dry;
            offset -= over;
        }
        offset *= strength;
        if offset > LEVEL_CAP_DB || offset < -LEVEL_CAP_DB {
            limited = true;
        }
        offset = if offset > LEVEL_CAP_DB { LEVEL_CAP_DB } else if offset < -LEVEL_CAP_DB { -LEVEL_CAP_DB } else { offset };
    }
    let (sl, sr) = sum(offset);
    let residual = lufs(&sl, &sr, rate) - dry;
    // What tone is left: the corrected dry plus the return against the dry, band by band, with
    // the overall level taken out.
    let ps = band_powers(&sl, Some(&sr), rate, &fc);
    let mut errs = Vec::new();
    for b in 0..fc.len() {
        if weight[b] > 0.0 && ps[b] > 0.0 {
            errs.push((10.0 * libm::log10(ps[b] / pd[b]), weight[b]));
        }
    }
    let ew: f64 = errs.iter().map(|(_, w)| w).sum();
    let mean = if ew > 0.0 { errs.iter().map(|(e, w)| e * w).sum::<f64>() / ew } else { 0.0 };
    let mut tone = 0.0f64;
    for b in 0..fc.len() {
        // Only bands that carry at least 1 % of the loudest band's power count here.
        if weight[b] >= loudest * 0.01 && ps[b] > 0.0 {
            let e = libm::fabs(10.0 * libm::log10(ps[b] / pd[b]) - mean);
            if e > tone {
                tone = e;
            }
        }
    }
    Solve { gains_db: gains, offset_db: offset, residual_lu: residual, tone_residual_db: tone, limited }
}

/// The EQ layer's response at a frequency, for readouts ("−2.6 dB @ 260 Hz").
pub fn layer_db(gains: &[f64; 3], f: f64, rate: f64) -> f64 {
    response_db(&coeffs(gains, rate), f, rate)
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;

    /// A broad test signal from sines, and a "return" that is darker (more low-mids) and quieter.
    fn signals(rate: f64, secs: f64) -> (Vec<f32>, Vec<f32>) {
        let n = (rate * secs) as usize;
        let mut d = vec![0f32; n];
        let mut r = vec![0f32; n];
        for k in 0..24 {
            let f = 60.0 * libm::pow(200.0, k as f64 / 23.0);
            let lowmid = if f > 200.0 && f < 800.0 { 0.9 } else { 0.25 };
            for i in 0..n {
                let s = libm::sin(2.0 * core::f64::consts::PI * f * i as f64 / rate + k as f64);
                d[i] += (0.02 * s) as f32;
                r[i] += (0.02 * lowmid * libm::sin(2.0 * core::f64::consts::PI * f * i as f64 / rate + 1.7 * k as f64)) as f32;
            }
        }
        (d, r)
    }

    #[test]
    fn the_solve_lands_within_its_caps_and_brings_the_level_back() {
        for rate in [44_100.0, 48_000.0] {
            let (d, r) = signals(rate, 3.0);
            let s = solve(&d, &d, &r, &r, rate, Mode::ToneLevel, 1.0);
            for g in s.gains_db {
                assert!(g.abs() <= EQ_CAP_DB + 1e-12, "{s:?}");
            }
            assert!(s.offset_db.abs() <= LEVEL_CAP_DB + 1e-12);
            // The return made it louder; the compensation turns the dry down.
            assert!(s.offset_db < 0.0 || s.gains_db.iter().any(|&g| g < 0.0));
            assert!(s.residual_lu.abs() < 0.2, "{s:?}");
            // The low-mids, where the return is strongest, are cut most.
            assert!(s.gains_db[1] < s.gains_db[2], "{s:?}");
            // The same inputs give the same bits.
            assert_eq!(s, solve(&d, &d, &r, &r, rate, Mode::ToneLevel, 1.0));
        }
    }

    #[test]
    fn off_tone_and_strength_do_what_they_say() {
        let (d, r) = signals(48_000.0, 2.0);
        assert_eq!(solve(&d, &d, &r, &r, 48_000.0, Mode::Off, 1.0), NONE);
        let t = solve(&d, &d, &r, &r, 48_000.0, Mode::Tone, 1.0);
        assert_eq!(t.offset_db, 0.0);
        let half = solve(&d, &d, &r, &r, 48_000.0, Mode::Tone, 0.5);
        for i in 0..3 {
            assert!((half.gains_db[i] - t.gains_db[i] * 0.5).abs() < 1e-12);
        }
        // Strength never takes the result past its caps.
        let (d2, _) = signals(48_000.0, 2.0);
        let big = solve(&d2, &d2, &d2, &d2, 48_000.0, Mode::ToneLevel, 2.0);
        assert!(big.gains_db.iter().all(|g| g.abs() <= EQ_CAP_DB) && big.offset_db.abs() <= LEVEL_CAP_DB);
    }

    #[test]
    fn a_return_as_loud_as_the_dry_is_limited() {
        let (d, _) = signals(48_000.0, 2.0);
        let s = solve(&d, &d, &d, &d, 48_000.0, Mode::ToneLevel, 1.0);
        assert!(s.limited);
        assert!(s.offset_db >= -LEVEL_CAP_DB - 1e-12);
    }
}
