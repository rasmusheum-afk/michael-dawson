//! K-weighting and loudness (draft p. 34; engine rule 7). The K filter is a high-pass at
//! 38.1 Hz (Q 0.5003) in series with a +4 dB shelf at 1682 Hz (Q 0.7072); loudness is
//! −0.691 + 10 log10(mean square), with channel powers summed.

use crate::biquad::{Coeffs, State};

pub fn k_filters(rate: f64) -> (Coeffs, Coeffs) {
    // The BS.1770 pre-filter, designed from its analogue prototype so it holds at any rate
    // (at 48 kHz it reproduces the published coefficients to about 1e-8).
    let pi = core::f64::consts::PI;
    // Shelf: +4 dB above about 1.7 kHz.
    let (f0, g, q) = (1681.974450955533, 3.999843853973347, 0.7071752369554196);
    let k = libm::tan(pi * f0 / rate);
    let vh = libm::pow(10.0, g / 20.0);
    let vb = libm::pow(vh, 0.4996667741545416);
    let a0 = 1.0 + k / q + k * k;
    let shelf = Coeffs {
        b0: (vh + vb * k / q + k * k) / a0,
        b1: 2.0 * (k * k - vh) / a0,
        b2: (vh - vb * k / q + k * k) / a0,
        a1: 2.0 * (k * k - 1.0) / a0,
        a2: (1.0 - k / q + k * k) / a0,
    };
    // High-pass at about 38 Hz.
    let (f0, q) = (38.13547087602444, 0.5003270373238773);
    let k = libm::tan(pi * f0 / rate);
    let a0 = 1.0 + k / q + k * k;
    let hp = Coeffs {
        b0: 1.0,
        b1: -2.0,
        b2: 1.0,
        a1: 2.0 * (k * k - 1.0) / a0,
        a2: (1.0 - k / q + k * k) / a0,
    };
    (hp, shelf)
}

/// One channel's K-weighting state.
#[derive(Clone, Copy, Debug, Default)]
pub struct KState {
    hp: State,
    shelf: State,
}

impl KState {
    /// K-weight one sample.
    pub fn step(&mut self, c: &(Coeffs, Coeffs), x: f64) -> f64 {
        let y = self.hp.step(&c.0, x);
        self.shelf.step(&c.1, y)
    }
}

/// Loudness in LUFS from a mean square (channel powers already summed).
pub fn lufs(mean_square: f64) -> f64 {
    -0.691 + 10.0 * libm::log10(if mean_square > 1e-20 { mean_square } else { 1e-20 })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn at_48k_the_filters_match_the_published_coefficients() {
        let (hp, sh) = k_filters(48_000.0);
        let near = |a: f64, b: f64| (a - b).abs() < 1e-7;
        assert!(near(sh.b0, 1.53512485958697) && near(sh.b1, -2.69169618940638) && near(sh.b2, 1.19839281085285));
        assert!(near(sh.a1, -1.69065929318241) && near(sh.a2, 0.73248077421585));
        assert!(near(hp.a1, -1.99004745483398) && near(hp.a2, 0.99007225036621));
    }
}

/// Gated integrated loudness of a stereo (or mono, when `r` is None) signal, BS.1770-4:
/// 400 ms blocks every 100 ms (rescaled by rate), channel powers summed, an absolute gate at
/// −70 LUFS and a relative gate 10 LU below the loudness of the blocks that pass it. Returns
/// −inf-like −200 for silence or a signal shorter than one block.
///
/// `scratch` must hold at least `blocks(n, rate)` values; it holds each block's power.
pub fn integrated(l: &[f32], r: Option<&[f32]>, rate: f64, scratch: &mut [f64]) -> f64 {
    let block = libm::round(0.4 * rate) as usize;
    let hop = libm::round(0.1 * rate) as usize;
    let n = l.len();
    if block == 0 || hop == 0 || n < block {
        return -200.0;
    }
    let count = (n - block) / hop + 1;
    if scratch.len() < count {
        return -200.0;
    }
    let k = k_filters(rate);
    // K-weight once into per-hop power sums, then add four hops per block in a fixed order.
    let hops = n / hop;
    let mut s = [KState::default(), KState::default()];
    let mut acc = 0.0;
    let mut h = 0usize;
    // Reuse the scratch tail for per-hop powers would overlap the blocks, so blocks are built
    // from a running window of the last four hop sums.
    let mut last = [0f64; 4];
    let per_block = block / hop; // 4
    for i in 0..hops * hop {
        let a = s[0].step(&k, l[i] as f64);
        let mut p = a * a;
        if let Some(rr) = r {
            let b = s[1].step(&k, rr[i] as f64);
            p += b * b;
        }
        acc += p;
        if (i + 1) % hop == 0 {
            last[h % 4] = acc;
            acc = 0.0;
            h += 1;
            if h >= per_block && h - per_block < count {
                let mut sum = 0.0;
                for j in 0..per_block {
                    sum += last[(h - per_block + j) % 4];
                }
                scratch[h - per_block] = sum / block as f64;
            }
        }
    }
    gated(&scratch[..count])
}

/// BS.1770-4's two gates over block mean squares: absolute at −70 LUFS, relative 10 LU below
/// the blocks that pass it. −200 when none pass.
pub fn gated(blocks: &[f64]) -> f64 {
    let gate = |ms: f64| lufs(ms);
    let mut sum = 0.0;
    let mut m = 0usize;
    for b in blocks {
        if gate(*b) > -70.0 {
            sum += *b;
            m += 1;
        }
    }
    if m == 0 {
        return -200.0;
    }
    let rel = lufs(sum / m as f64) - 10.0;
    let mut sum2 = 0.0;
    let mut m2 = 0usize;
    for b in blocks {
        let l = gate(*b);
        if l > -70.0 && l > rel {
            sum2 += *b;
            m2 += 1;
        }
    }
    if m2 == 0 { -200.0 } else { lufs(sum2 / m2 as f64) }
}

/// The K-weighted power of a whole signal, summed over every sample in order, channel powers
/// summed: ΣE, as the owner's LUFS compressor artifact matches loudness (owner's notes,
/// 2026-12-10). Auto-gain compares two of these.
pub fn k_energy(l: &[f32], r: Option<&[f32]>, rate: f64) -> f64 {
    let k = k_filters(rate);
    let mut s = [KState::default(), KState::default()];
    let mut e = 0.0;
    for i in 0..l.len() {
        let a = s[0].step(&k, l[i] as f64);
        e += a * a;
        if let Some(rr) = r {
            let b = s[1].step(&k, rr[i] as f64);
            e += b * b;
        }
    }
    e
}

/// Auto-gain never moves a level by more than this, live or rendered.
pub const MATCH_MAX_DB: f64 = 24.0;

/// The gain that makes a result as loud as its source, from their ΣE (`k_energy`):
/// sqrt(ΣE_in / ΣE_out), within ±`MATCH_MAX_DB`; unity when either is silent.
pub fn match_gain(e_in: f64, e_out: f64) -> f64 {
    if !(e_in > 1e-20) || !(e_out > 1e-20) {
        return 1.0;
    }
    let lim = libm::pow(10.0, MATCH_MAX_DB / 20.0);
    libm::sqrt(e_in / e_out).clamp(1.0 / lim, lim)
}

/// How many blocks `integrated` needs room for.
pub fn blocks(n: usize, rate: f64) -> usize {
    let block = libm::round(0.4 * rate) as usize;
    let hop = libm::round(0.1 * rate) as usize;
    if block == 0 || hop == 0 || n < block { 0 } else { (n - block) / hop + 1 }
}

/// True peak in dBTP: the largest magnitude after 4× oversampling with a Hann-windowed sinc
/// (12 taps per phase). −200 for silence.
pub fn true_peak(ch: &[f32]) -> f64 {
    const HALF: i64 = 6;
    let n = ch.len() as i64;
    let mut peak = 0f64;
    let pi = core::f64::consts::PI;
    // Taps per phase, computed once.
    let mut taps = [[0f64; 12]; 3];
    for ph in 1..4 {
        let frac = ph as f64 / 4.0;
        for t in 0..12 {
            let k = (t as i64 - HALF + 1) as f64 - frac; // distance from the point
            let sinc = if k == 0.0 { 1.0 } else { libm::sin(pi * k) / (pi * k) };
            let w = 0.5 + 0.5 * libm::cos(pi * k / (HALF as f64));
            taps[ph - 1][t] = sinc * w;
        }
    }
    for i in 0..n {
        let x = ch[i as usize] as f64;
        let a = if x < 0.0 { -x } else { x };
        if a > peak {
            peak = a;
        }
        for ph in 0..3 {
            let mut v = 0.0;
            for t in 0..12 {
                let j = i + t as i64 - HALF + 1;
                if j >= 0 && j < n {
                    v += taps[ph][t] * ch[j as usize] as f64;
                }
            }
            let a = if v < 0.0 { -v } else { v };
            if a > peak {
                peak = a;
            }
        }
    }
    if peak <= 0.0 { -200.0 } else { 20.0 * libm::log10(peak) }
}

/// Sample peak of the mono sum (l + r) / 2 in dBFS, for Normalize peak (p. 34): the largest
/// absolute sample. −200 for silence. With no right channel the left is the sum.
pub fn mono_peak(l: &[f32], r: Option<&[f32]>) -> f64 {
    let mut peak = 0f64;
    for i in 0..l.len() {
        let x = match r {
            Some(r) if i < r.len() => (l[i] as f64 + r[i] as f64) * 0.5,
            _ => l[i] as f64,
        };
        let a = if x < 0.0 { -x } else { x };
        if a > peak {
            peak = a;
        }
    }
    if peak <= 0.0 { -200.0 } else { 20.0 * libm::log10(peak) }
}

#[cfg(test)]
mod integrated_tests {
    extern crate std;
    use super::*;
    use std::vec;

    fn sine(f: f64, amp: f64, n: usize, rate: f64, phase: f64) -> vec::Vec<f32> {
        (0..n).map(|i| (amp * libm::sin(2.0 * core::f64::consts::PI * f * i as f64 / rate + phase)) as f32).collect()
    }

    #[test]
    fn a_reference_tone_reads_its_loudness_and_silence_is_gated_out() {
        for rate in [44_100.0, 48_000.0] {
            let n = (rate * 4.0) as usize;
            let a = sine(1_000.0, 0.1, n, rate, 0.0);
            let mut s = vec![0f64; blocks(n * 2, rate)];
            // −20 dBFS in both channels reads −20 LUFS.
            let v = integrated(&a, Some(&a), rate, &mut s);
            assert!((v + 20.0).abs() < 0.1, "read {v} at {rate}");
            // Twice as long with silence after: the silence is gated out.
            let mut b = a.clone();
            b.extend(core::iter::repeat(0.0).take(n));
            let w = integrated(&b, Some(&b), rate, &mut s);
            assert!((w - v).abs() < 0.25, "{w} against {v}"); // blocks that straddle the end count
        }
    }

    #[test]
    fn true_peak_finds_the_peak_between_samples() {
        // A quarter-rate sine sampled at 45° never hits its peak on a sample: −3 dB sample peak.
        let x = sine(12_000.0, 1.0, 4_800, 48_000.0, core::f64::consts::PI / 4.0);
        let tp = true_peak(&x);
        assert!(tp > -0.3 && tp < 0.3, "read {tp}");
        assert_eq!(true_peak(&[0.0; 10]), -200.0);
    }

    #[test]
    fn mono_peak_reads_the_sum() {
        let l = vec![0.5f32, -0.25, 0.0];
        let r = vec![0.5f32, 0.25, 0.0];
        assert!((mono_peak(&l, Some(&r)) - 20.0 * libm::log10(0.5)).abs() < 1e-12);
        assert!((mono_peak(&l, None) - 20.0 * libm::log10(0.5)).abs() < 1e-12);
        assert_eq!(mono_peak(&[0.0f32; 4], None), -200.0);
    }
}
