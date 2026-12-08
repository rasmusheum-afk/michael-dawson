//! Master Metrics (docs/spec/modules/metering.md; draft pp. 76–78): a read-only reading of the
//! whole mix. Version one (game plan): loudness, true peak, DC offset and mono-fold loss in LU,
//! with the tiles the draft lists beside them (loudness range, peak-to-loudness, crest factor)
//! and the level-and-balance relatives (L − R, S − M). It never changes a sample.
//!
//! Numbers the draft leaves open are ours and are logged in docs/spec/gaps.md: short-term
//! loudness is 30 hops of 100 ms (3 s), loudness range follows EBU Tech 3342 (absolute gate
//! −70 LUFS, relative gate −20 LU, 10th to 95th percentile, nearest rank); the mono fold is
//! (L + R) / 2 played on both sides; DC is the mean of each channel.

use dsp_core::loudness::{self, k_filters, lufs, KState};
extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;

pub const MAX_SECONDS: f64 = 1_800.0;
/// Hops of 100 ms in one short-term window (3 s).
const SHORT: usize = 30;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Report {
    /// Gated integrated loudness, LUFS.
    pub integrated: f64,
    /// Loudness range, LU (0 when there are too few short-term windows).
    pub range: f64,
    /// The loudest short-term (3 s) loudness, LUFS.
    pub short_max: f64,
    /// True peak of each channel, dBTP.
    pub tp_l: f64,
    pub tp_r: f64,
    /// Largest sample of either channel, dBFS.
    pub sample_peak: f64,
    /// RMS of both channels together, dBFS (a full-scale sine reads −3.01).
    pub rms: f64,
    /// Mean of each channel (DC), as a signed fraction of full scale.
    pub dc_l: f64,
    pub dc_r: f64,
    /// How much quieter the mono fold is, LU (positive is a loss; 200 when the fold is silent).
    pub mono_loss: f64,
    /// Left level minus right level, dB.
    pub l_minus_r: f64,
    /// Side level minus mid level, dB.
    pub s_minus_m: f64,
}

fn db(power: f64) -> f64 {
    if power > 1e-20 { 10.0 * libm::log10(power) } else { -200.0 }
}

/// Measure a whole stereo mix. Nothing is written to `l` or `r`.
pub fn measure(l: &[f32], r: &[f32], rate: f64) -> Report {
    let n = l.len().min(r.len());
    let (l, r) = (&l[..n], &r[..n]);
    let mut scratch = vec![0f64; loudness::blocks(n, rate)];
    let integrated = loudness::integrated(l, Some(r), rate, &mut scratch);

    // Plain sums in sample order.
    let (mut sl, mut sr, mut el, mut er, mut em, mut es, mut peak) = (0f64, 0f64, 0f64, 0f64, 0f64, 0f64, 0f64);
    for i in 0..n {
        let (a, b) = (l[i] as f64, r[i] as f64);
        sl += a;
        sr += b;
        el += a * a;
        er += b * b;
        let (m, s) = ((a + b) * 0.5, (a - b) * 0.5);
        em += m * m;
        es += s * s;
        let x = if a.abs() > b.abs() { a.abs() } else { b.abs() };
        if x > peak {
            peak = x;
        }
    }
    let nn = if n == 0 { 1.0 } else { n as f64 };

    // K-weighted power per 100 ms hop, of the mix and of its mono fold ((L + R) / 2 on both
    // sides), for the fold's loudness and the short-term values.
    let hop = libm::round(0.1 * rate) as usize;
    let hops = if hop == 0 { 0 } else { n / hop };
    let mut hp: Vec<f64> = vec![0f64; hops];
    let mut hf: Vec<f64> = vec![0f64; hops];
    let k = k_filters(rate);
    let mut ks = [KState::default(), KState::default(), KState::default()];
    for h in 0..hops {
        let (mut acc, mut fa) = (0.0, 0.0);
        for i in h * hop..(h + 1) * hop {
            let a = ks[0].step(&k, l[i] as f64);
            let b = ks[1].step(&k, r[i] as f64);
            acc += a * a + b * b;
            let m = ks[2].step(&k, (l[i] as f64 + r[i] as f64) * 0.5);
            fa += 2.0 * m * m;
        }
        hp[h] = acc;
        hf[h] = fa;
    }
    // The fold's gated loudness from 400 ms blocks of four hops, as `loudness::integrated` builds them.
    let block = libm::round(0.4 * rate);
    let nb = loudness::blocks(n, rate).min(hops.saturating_sub(3));
    for (b, slot) in scratch[..nb].iter_mut().enumerate() {
        let mut sum = 0.0;
        for v in &hf[b..b + 4] {
            sum += *v;
        }
        *slot = sum / block;
    }
    let folded = loudness::gated(&scratch[..nb]);
    let mono_loss = if integrated <= -199.0 { 0.0 } else if folded <= -199.0 { 200.0 } else { integrated - folded };
    let mut st: Vec<f64> = Vec::with_capacity(hops.saturating_sub(SHORT) + 1);
    if hops >= SHORT {
        for w in 0..=hops - SHORT {
            let mut sum = 0.0;
            for v in &hp[w..w + SHORT] {
                sum += *v;
            }
            st.push(lufs(sum / (SHORT * hop) as f64));
        }
    }
    let short_max = st.iter().fold(-200f64, |m, v| if *v > m { *v } else { m });
    let range = loudness_range(&mut st);

    Report {
        integrated,
        range,
        short_max: if st.is_empty() { -200.0 } else { short_max },
        tp_l: loudness::true_peak(l),
        tp_r: loudness::true_peak(r),
        sample_peak: if peak > 0.0 { 20.0 * libm::log10(peak) } else { -200.0 },
        rms: db((el + er) / (2.0 * nn)),
        dc_l: sl / nn,
        dc_r: sr / nn,
        mono_loss,
        l_minus_r: if el > 0.0 && er > 0.0 { db(el) - db(er) } else if el > 0.0 { 200.0 } else if er > 0.0 { -200.0 } else { 0.0 },
        s_minus_m: if es == 0.0 { -200.0 } else if em == 0.0 { 200.0 } else { db(es) - db(em) },
    }
}

/// EBU Tech 3342: short-term values gated at −70 LUFS and 20 LU below their own mean power,
/// then the spread from the 10th to the 95th percentile (nearest rank).
fn loudness_range(st: &mut Vec<f64>) -> f64 {
    st.retain(|v| *v > -70.0);
    if st.len() < 2 {
        return 0.0;
    }
    let mut p = 0.0;
    for v in st.iter() {
        p += libm::pow(10.0, (*v + 0.691) / 10.0);
    }
    let gate = lufs(p / st.len() as f64) - 20.0;
    st.retain(|v| *v > gate);
    if st.len() < 2 {
        return 0.0;
    }
    st.sort_unstable_by(|a, b| a.total_cmp(b));
    let at = |q: f64| {
        let i = libm::ceil(q * st.len() as f64) as usize;
        st[i.max(1).min(st.len()) - 1]
    };
    at(0.95) - at(0.10)
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;

    const RATE: f64 = 48_000.0;

    fn sine(f: f64, db: f64, n: usize, phase: f64) -> Vec<f32> {
        let a = libm::pow(10.0, db / 20.0);
        (0..n).map(|i| (a * libm::sin(2.0 * core::f64::consts::PI * f * i as f64 / RATE + phase)) as f32).collect()
    }

    #[test]
    fn reference_tones_read_their_known_values() {
        // A 997 Hz sine at −20 dBFS on both channels: −20.0 LUFS (BS.1770's calibration), −20 dBTP,
        // RMS −23.01 dBFS, no range, no DC, no mono-fold loss, centred.
        let n = (RATE * 10.0) as usize;
        let t = sine(997.0, -20.0, n, 0.0);
        let m = measure(&t, &t, RATE);
        assert!((m.integrated + 20.0).abs() < 0.05, "integrated {}", m.integrated);
        assert!((m.short_max + 20.0).abs() < 0.05, "short-term {}", m.short_max);
        assert!(m.range.abs() < 0.05, "range {}", m.range);
        assert!((m.tp_l + 20.0).abs() < 0.05 && (m.tp_r + 20.0).abs() < 0.05);
        assert!((m.sample_peak + 20.0).abs() < 0.01);
        assert!((m.rms + 23.01).abs() < 0.02, "rms {}", m.rms);
        assert!(m.dc_l.abs() < 1e-4 && m.mono_loss.abs() < 0.01 && m.l_minus_r.abs() < 0.01);
        assert_eq!(m.s_minus_m, -200.0);
        // One channel only reads 3 LU lower.
        let z = vec![0f32; n];
        assert!((measure(&t, &z, RATE).integrated + 23.01).abs() < 0.05);
    }

    #[test]
    fn dc_offset_and_mono_fold_loss() {
        let n = (RATE * 5.0) as usize;
        // +1% DC on the left.
        let l: Vec<f32> = sine(997.0, -20.0, n, 0.0).iter().map(|v| v + 0.01).collect();
        let r = sine(997.0, -20.0, n, 0.0);
        let m = measure(&l, &r, RATE);
        assert!((m.dc_l - 0.01).abs() < 1e-4 && m.dc_r.abs() < 1e-4);
        // A quarter-cycle apart, the fold loses 3 LU; in opposite polarity it is silent.
        let q = sine(997.0, -20.0, n, core::f64::consts::FRAC_PI_2);
        assert!((measure(&r, &q, RATE).mono_loss - 3.01).abs() < 0.05);
        let inv: Vec<f32> = r.iter().map(|v| -v).collect();
        let opposite = measure(&r, &inv, RATE);
        assert_eq!(opposite.mono_loss, 200.0);
        // Pure side reads +200 (all side); hard left reads +200, hard right −200.
        assert_eq!(opposite.s_minus_m, 200.0);
        let z = vec![0f32; n];
        assert_eq!(measure(&r, &z, RATE).l_minus_r, 200.0);
        assert_eq!(measure(&z, &r, RATE).l_minus_r, -200.0);
        assert_eq!(measure(&z, &z, RATE).l_minus_r, 0.0);
    }

    #[test]
    fn loudness_range_of_two_levels() {
        // 20 s at −20 dBFS then 20 s at −30 dBFS: the range is about 10 LU.
        let n = (RATE * 20.0) as usize;
        let mut t = sine(997.0, -20.0, n, 0.0);
        t.extend(sine(997.0, -30.0, n, 0.0));
        let m = measure(&t, &t, RATE);
        assert!((m.range - 10.0).abs() < 0.2, "range {}", m.range);
        assert!((m.l_minus_r).abs() < 1e-9);
        let again = measure(&t, &t, RATE);
        assert_eq!(m, again);
    }
}
