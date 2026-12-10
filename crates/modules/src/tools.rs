//! The clip's small tools (build prompt §13; docs/spec/systems/recording-clips-notes.md): tape
//! stop and start, polarity inversion and dither. Each runs on a clip or a set, in the clip chain.
//!
//! Tape stop and start share the Chorus family's Tape mode (p. 61): speed and pitch move together,
//! so the read position is the integral of the speed, read through the same 8-point windowed sinc.
//! The speed bends exponentially between rest and full speed (owner's notes, 2026-12-10): a stop
//! drops slowly, then fast; a start rises fast, then slowly, so the pitch spends longer where it
//! is heard. The level follows the speed (a tape head's output falls with the tape's speed), so a
//! stop dies away and a start swells without a click. A start keeps the clip in time once it is
//! up to speed: it begins about 0.23 of its length into the clip (what a stop over the same length
//! travels short of the whole), so the rest lands where it was.

extern crate alloc;
use alloc::vec::Vec;

use crate::chorus::Sinc;
use dsp_core::signal::Rng;

/// Where a tape start and stop sit in a clip `n` long: each as asked, scaled down together when
/// the two would overlap.
pub fn tape_spans(n: usize, start: usize, stop: usize) -> (usize, usize) {
    let (start, stop) = (start.min(n), stop.min(n));
    if start + stop <= n || start + stop == 0 {
        return (start, stop);
    }
    let a = ((start as u128 * n as u128) / (start + stop) as u128) as usize;
    (a, n - a)
}

/// How sharply a tape edge bends (owner's notes, 2026-12-10): the speed changes exponentially, so
/// pitch and speed spend more of the edge in the audible range. A stop falls slowly, then fast; a
/// start rises fast, then slowly (the stop played backwards in time).
pub const TAPE_CURVE: f64 = 4.0;

/// A tape stop's speed at `u` (0 to 1 across the edge): 1 at the start, 0 at the end,
/// (e^k − e^(k·u)) / (e^k − 1).
pub fn tape_stop_speed(u: f64) -> f64 {
    let ek = libm::exp(TAPE_CURVE);
    (ek - libm::exp(TAPE_CURVE * u)) / (ek - 1.0)
}

/// How far a tape stop has carried the tape by `u`, in edge lengths: the integral of its speed,
/// (e^k · u − (e^(k·u) − 1) / k) / (e^k − 1).
fn tape_stop_travel(u: f64) -> f64 {
    let ek = libm::exp(TAPE_CURVE);
    (ek * u - (libm::exp(TAPE_CURVE * u) - 1.0) / TAPE_CURVE) / (ek - 1.0)
}

/// Tape start over the first `start` samples and tape stop over the last `stop` samples of `x`,
/// into `out` (as long as `x`). Between them the clip is copied exactly. The read position is the
/// integral of the speed, so speed and pitch move together; the level follows the speed.
pub fn tape(x: &[f32], start: usize, stop: usize, out: &mut [f32]) {
    let n = x.len().min(out.len());
    out[..n].copy_from_slice(&x[..n]);
    let (s0, s1) = tape_spans(n, start, stop);
    if s0 == 0 && s1 == 0 {
        return;
    }
    let src: Vec<f64> = x[..n].iter().map(|v| *v as f64).collect();
    let sinc = Sinc::new();
    if s0 > 0 {
        // The start is the stop backwards in time: speed v(u) = stop speed at 1 − u. It lands in
        // step with the clip at S: pos(t) = S − S · travel_stop(1 − u), so pos(S) = S.
        let s = s0 as f64;
        for t in 0..s0 {
            let u = t as f64 / s;
            let v = tape_stop_speed(1.0 - u);
            out[t] = (v * sinc.read(&src, s - s * tape_stop_travel(1.0 - u))) as f32;
        }
    }
    if s1 > 0 {
        // From n − S the speed falls to rest: pos = a + S · travel_stop(u).
        let s = s1 as f64;
        let a = (n - s1) as f64;
        for t in n - s1..n {
            let u = (t - (n - s1)) as f64 / s;
            out[t] = (tape_stop_speed(u) * sinc.read(&src, a + s * tape_stop_travel(u))) as f32;
        }
    }
}

/// Flip the sign of every sample. Exact, and twice is the clip again.
pub fn invert(x: &mut [f32]) {
    for v in x.iter_mut() {
        *v = -*v;
    }
}

/// Play the samples backwards, in place. Exact, and twice is the clip again.
pub fn reverse(x: &mut [f32]) {
    x.reverse();
}

/// One splitmix64 step: spreads a small seed and a side index into unrelated generator states.
fn splitmix(x: u64) -> u64 {
    let mut z = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// Bounce to `bits` (8, 12, 16 or 24): triangular (TPDF) dither of ±1 LSB from a seeded
/// generator, rounded to the step and clipped to full scale, then held as floats. `side` (0 left,
/// 1 right) gives each side its own noise from the one seed. The same seed gives the same samples.
/// Returns false and changes nothing for another depth.
pub fn requantize(x: &mut [f32], bits: u32, seed: u64, side: u64) -> bool {
    if ![8, 12, 16, 24].contains(&bits) {
        return false;
    }
    let full = (1i64 << (bits - 1)) as f64;
    let (lo, hi) = (-full, full - 1.0);
    let mut rng = Rng::new(splitmix(splitmix(seed) ^ side));
    for v in x.iter_mut() {
        let d = 0.5 * (rng.next_f64() + rng.next_f64());
        let q = libm::floor(*v as f64 * full + d + 0.5).clamp(lo, hi);
        *v = (q / full) as f32;
    }
    true
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec;

    fn sine(n: usize, f: f64, rate: f64) -> std::vec::Vec<f32> {
        (0..n).map(|i| (0.5 * libm::sin(2.0 * core::f64::consts::PI * f * i as f64 / rate)) as f32).collect()
    }

    #[test]
    fn tape_leaves_the_middle_exact_and_slows_to_silence() {
        let rate = 48_000.0;
        let x = sine(48_000, 440.0, rate);
        let mut y = vec![0f32; x.len()];
        tape(&x, 4_800, 9_600, &mut y);
        // Between the start and the stop the clip is untouched, and in step.
        assert_eq!(&y[4_800..48_000 - 9_600], &x[4_800..48_000 - 9_600]);
        // The stop ends at rest and silent; the start begins silent.
        assert_eq!(y[0], 0.0);
        assert!(y[47_999].abs() < 1e-3);
        // Pitch falls: zero crossings in the last tenth of the stop are far apart.
        let crossings = |a: &[f32]| a.windows(2).filter(|w| (w[0] >= 0.0) != (w[1] >= 0.0)).count();
        assert!(crossings(&y[38_400..40_000]) > 3 * crossings(&y[46_400..48_000]).max(1));
        // Nothing asked, nothing changed.
        tape(&x, 0, 0, &mut y);
        assert_eq!(y, x);
    }

    #[test]
    fn the_tape_speed_bends_exponentially_slow_then_fast_down_and_fast_then_slow_up() {
        // A stop: full speed at the start, rest at the end, and slow to fall at first.
        assert!((tape_stop_speed(0.0) - 1.0).abs() < 1e-12);
        assert!(tape_stop_speed(1.0).abs() < 1e-12);
        // Half way through a stop the tape still runs near full speed; a linear stop is at 0.5.
        assert!(tape_stop_speed(0.5) > 0.85);
        // Within an octave of the clip's pitch for about four fifths of the stop.
        assert!(tape_stop_speed(0.8) > 0.5);
        assert!(tape_stop_speed(0.85) < 0.5);
        // The travel is the integral of the speed (trapezoids over 10 000 steps).
        let steps = 10_000;
        let mut area = 0.0;
        for i in 0..steps {
            let (a, b) = (i as f64 / steps as f64, (i + 1) as f64 / steps as f64);
            area += 0.5 * (tape_stop_speed(a) + tape_stop_speed(b)) / steps as f64;
        }
        assert!((area - tape_stop_travel(1.0)).abs() < 1e-6);
        // Read from the audio: the pitch stays up longer than a linear stop's. Count zero
        // crossings in each quarter of a one-second stop of a 440 Hz tone.
        let rate = 48_000.0;
        let x = sine(48_000, 440.0, rate);
        let mut y = vec![0f32; x.len()];
        tape(&x, 0, 48_000, &mut y);
        let crossings = |a: &[f32]| a.windows(2).filter(|w| (w[0] >= 0.0) != (w[1] >= 0.0)).count() as f64;
        let quarter = |k: usize| crossings(&y[k * 12_000..(k + 1) * 12_000]);
        // A quarter at full pitch holds 220 crossings; linear would give about 192 in the second.
        assert!(quarter(1) > 200.0, "second quarter {}", quarter(1));
        assert!(quarter(3) < 0.5 * quarter(2), "the last quarter falls fast: {} vs {}", quarter(3), quarter(2));
        // A start lands in step with the clip at its end, and rises fast first.
        let mut z = vec![0f32; x.len()];
        tape(&x, 24_000, 0, &mut z);
        assert_eq!(&z[24_000..], &x[24_000..]);
        let zc = |k: usize| crossings(&z[k * 6_000..(k + 1) * 6_000]);
        // Its second quarter runs at about three quarters of full pitch (85 of 110 crossings);
        // a linear start would be at three eighths (about 41).
        assert!(zc(1) > 70.0, "a start's second quarter is well up: {}", zc(1));
        assert!(zc(0) < zc(1) && zc(1) < zc(3), "and it keeps rising: {} {} {}", zc(0), zc(1), zc(3));
    }

    #[test]
    fn overlapping_start_and_stop_share_the_clip() {
        assert_eq!(tape_spans(1_000, 800, 800), (500, 500));
        assert_eq!(tape_spans(1_000, 300, 200), (300, 200));
        // Lengths past the clip, even absurd ones, are held to it.
        assert_eq!(tape_spans(1_000, usize::MAX, usize::MAX), (500, 500));
        assert_eq!(tape_spans(1_000, 0, 5_000), (0, 1_000));
        let x = sine(1_000, 440.0, 48_000.0);
        let mut y = vec![0f32; 1_000];
        tape(&x, 800, 800, &mut y);
        assert!(y.iter().all(|v| v.is_finite()));
    }

    #[test]
    fn reverse_plays_backwards_and_twice_is_the_clip() {
        let x = sine(4_097, 997.0, 44_100.0);
        let mut y = x.clone();
        reverse(&mut y);
        assert!((0..x.len()).all(|i| y[i] == x[x.len() - 1 - i]));
        reverse(&mut y);
        assert_eq!(y, x);
        let mut e: [f32; 0] = [];
        reverse(&mut e);
    }

    #[test]
    fn invert_twice_is_the_clip_and_requantize_lands_on_the_steps() {
        let x = sine(4_096, 997.0, 44_100.0);
        let mut y = x.clone();
        invert(&mut y);
        assert!(y.iter().zip(&x).all(|(a, b)| *a == -*b));
        invert(&mut y);
        assert_eq!(y, x);
        for bits in [8u32, 16] {
            let mut q = x.clone();
            assert!(requantize(&mut q, bits, 7, 0));
            let full = (1i64 << (bits - 1)) as f64;
            assert!(q.iter().all(|v| libm::fmod(*v as f64 * full, 1.0) == 0.0));
            assert!(q.iter().zip(&x).all(|(a, b)| ((*a - *b) as f64).abs() <= 1.5 / full));
            let mut again = x.clone();
            requantize(&mut again, bits, 7, 0);
            let mut other = x.clone();
            requantize(&mut other, bits, 7, 1);
            assert_ne!(other, q);
            assert_eq!(q, again);
        }
        let mut z = x.clone();
        assert!(!requantize(&mut z, 20, 1, 0));
        assert_eq!(z, x);
    }
}
