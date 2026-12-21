//! PAN+'s panner in the Mono and Stereo bounces, after the owner's PAN+ artifact (owner's notes,
//! 2026-12-10: "All FX should closely match their corresponding artifacts both in processing and
//! interface"; docs/spec/modules/pan-plus.md). The artifact's `panGains`, `stereoCoef`, `foldCoef`
//! and its stereo bus's width, with its own numbers:
//!
//! - Stereo, a mono channel: its pan by its pan law, the centre 3 dB down (equal power), 6 dB down
//!   (linear) or 4.5 dB down (their geometric mean).
//! - Stereo, a stereo channel: its mid and side weighed (from its mid alone through even to its
//!   side alone, at one power), then each side's gain in dB; Balance turns the far side down by
//!   20 dB × its amount.
//! - Mono, a mono channel: its level alone ("A mono source has no position in a mono bounce").
//! - Mono, a stereo channel: its sides folded at one power, from its left alone through both to its
//!   right alone, lifted by Keep level (at most +6 dB) by what cancels in the fold over the song.
//! - The Stereo bounce's width: its side scaled (0 to 200 %).
//!
//! Each is a 2 × 2 matrix from the channel's left and right (the same buffer for a mono channel)
//! to the bounce's. A pan lane, when one plays, moves the position sample by sample: a mono
//! channel's pan, a stereo channel's balance (in place of its gains) and, in Mono, its fold when
//! Link ties the fold to the balance.
//!
//! Also the artifact's Link maths (`pOfAz`, `azOfP`: a pan position and the binaural angle within
//! the pan range, behind the head kept behind) and its Binaural amount (`binWeights`: a mono
//! channel's pan in the head against its render, a stereo channel's blend of its fold, its
//! stereo and its render, at one power). Nothing here allocates.
use crate::mix::lane_at;
use crate::signal::{cos, sin, sqrt};
use core::f64::consts::{FRAC_PI_4, SQRT_2};

/// Which bounce a channel is added to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Bounce {
    Mono,
    Stereo,
}

/// One channel's panner settings.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Panner {
    /// A mono channel's pan, −1 (left) to 1 (right).
    pub pan: f64,
    /// A mono channel's pan law: how many dB down the centre is (3, 4.5 or 6).
    pub law: f64,
    /// A stereo channel's mid and side: −1 (mid alone), 0 (even), 1 (side alone).
    pub ms: f64,
    /// A stereo channel's left and right gains, in dB.
    pub gl_db: f64,
    pub gr_db: f64,
    /// A stereo channel's fold in Mono: −1 (its left alone), 0 (both), 1 (its right alone).
    pub fold: f64,
    /// Keep level's lift for the fold, 1 to 2.
    pub keep: f64,
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

fn db(v: f64) -> f64 {
    libm::pow(10.0, v / 20.0)
}

/// The artifact's `panGains`: a pan's left and right gains under a pan law.
pub fn law_gains(pan: f64, law: f64) -> (f64, f64) {
    let p = clamp(pan, -1.0, 1.0);
    let a = (p + 1.0) * FRAC_PI_4;
    let e = (cos(a), sin(a));
    let l = ((1.0 - p) / 2.0, (1.0 + p) / 2.0);
    if law <= 3.0 {
        e
    } else if law >= 6.0 {
        l
    } else {
        (sqrt(e.0 * l.0), sqrt(e.1 * l.1))
    }
}

/// The artifact's `setBal`: a balance's left and right gains in dB, the far side down 20 dB × |b|.
pub fn balance_db(b: f64) -> (f64, f64) {
    let b = clamp(b, -1.0, 1.0);
    (if b > 0.0 { -20.0 * b } else { 0.0 }, if b < 0.0 { 20.0 * b } else { 0.0 })
}

/// The artifact's mid and side: (a, b) with left = a·l + b·r and right = b·l + a·r.
pub fn ms_coef(ms: f64) -> (f64, f64) {
    let a = FRAC_PI_4 + clamp(ms, -1.0, 1.0) * FRAC_PI_4;
    let (gm, gs) = (SQRT_2 * cos(a), SQRT_2 * sin(a));
    ((gm + gs) / 2.0, (gm - gs) / 2.0)
}

/// The artifact's `foldW`: the fold's weights on the left and the right.
pub fn fold_weights(fold: f64) -> (f64, f64) {
    let a = (clamp(fold, -1.0, 1.0) + 1.0) * FRAC_PI_4;
    (cos(a), sin(a))
}

/// The matrix from a channel's left and right to the bounce's, at position `at` (a lane's value,
/// or NaN to use the settings). `lane_fold` ties the fold to the lane: the fold is the lane's
/// value plus it (0 when linked, the fold's offset from the balance when offset); NaN leaves the
/// fold where it is.
fn matrix(stereo: bool, bounce: Bounce, p: &Panner, at: f64, lane_fold: f64) -> [f64; 4] {
    let lane = !at.is_nan();
    match (bounce, stereo) {
        (Bounce::Stereo, false) => {
            let (l, r) = law_gains(if lane { at } else { p.pan }, p.law);
            [l, 0.0, 0.0, r]
        }
        (Bounce::Stereo, true) => {
            let (a, b) = ms_coef(p.ms);
            let (gl, gr) = if lane { balance_db(at) } else { (p.gl_db, p.gr_db) };
            let (gl, gr) = (db(gl), db(gr));
            [gl * a, gl * b, gr * b, gr * a]
        }
        (Bounce::Mono, false) => [1.0, 0.0, 0.0, 1.0],
        (Bounce::Mono, true) => {
            let (wl, wr) = fold_weights(if lane && !lane_fold.is_nan() { at + lane_fold } else { p.fold });
            let k = clamp(p.keep, 1.0, 2.0);
            [wl * k, wr * k, wl * k, wr * k]
        }
    }
}

/// Add one channel into a bounce through its panner, at `gain`. `l` and `r` are the channel's
/// sides (the same samples for a mono channel). `pts` holds the pan lane's (time, position) pairs
/// when one plays (empty otherwise), read from `from`, the block's first sample on the project's
/// time line; `lane_fold` as for the matrix.
#[allow(clippy::too_many_arguments)]
pub fn add(mix_l: &mut [f32], mix_r: &mut [f32], l: &[f32], r: &[f32], gain: f64, stereo: bool, bounce: Bounce, p: &Panner, from: f64, pts: &[f64], lane_fold: f64) {
    let n = mix_l.len().min(mix_r.len()).min(l.len()).min(r.len());
    let lane = pts.len() >= 2;
    let mut k = 0usize;
    let mut last = f64::NAN;
    let mut m = matrix(stereo, bounce, p, f64::NAN, lane_fold);
    for i in 0..n {
        if lane {
            let v = lane_at(pts, from + i as f64, &mut k);
            if v != last {
                m = matrix(stereo, bounce, p, v, lane_fold);
                last = v;
            }
        }
        // Each contribution is rounded to the mix's precision before it is added, so a copy with
        // its polarity flipped cancels exactly.
        let (x, y) = (l[i] as f64, r[i] as f64);
        mix_l[i] += (gain * (m[0] * x + m[1] * y)) as f32;
        mix_r[i] += (gain * (m[2] * x + m[3] * y)) as f32;
    }
}

/// The Stereo bounce's width: its side scaled by `w` (1 leaves it as it is).
pub fn width(l: &mut [f32], r: &mut [f32], w: f64) {
    let n = l.len().min(r.len());
    for i in 0..n {
        let (a, b) = (l[i] as f64, r[i] as f64);
        let (m, s) = (0.5 * (a + b), 0.5 * (a - b) * w);
        l[i] = (m + s) as f32;
        r[i] = (m - s) as f32;
    }
}

/// What a stereo channel's fold keeps and loses over a stretch, to sum over the song: the sides'
/// energies weighed by the fold as if they did not cancel, and the fold's own energy.
pub fn fold_energy(l: &[f32], r: &[f32], fold: f64) -> (f64, f64) {
    let (wl, wr) = fold_weights(fold);
    let (mut e_t, mut e_a) = (0.0, 0.0);
    for i in 0..l.len().min(r.len()) {
        let (a, b) = (l[i] as f64, r[i] as f64);
        let m = wl * a + wr * b;
        e_t += wl * wl * a * a + wr * wr * b * b;
        e_a += m * m;
    }
    (e_t, e_a)
}

/// Keep level's lift from a song's fold energies (the artifact's `kg`): what cancels, made up, at
/// most +6 dB and never down.
pub fn keep_gain(e_t: f64, e_a: f64) -> f64 {
    clamp(sqrt(e_t / (e_a + 1e-12)), 1.0, 2.0)
}

/// The artifact's `wrap`: an angle brought to −180° up to 180°.
pub fn wrap180(a: f64) -> f64 {
    libm::fmod(libm::fmod(a + 180.0, 360.0) + 360.0, 360.0) - 180.0
}

const D2R: f64 = core::f64::consts::PI / 180.0;

/// The artifact's `pOfAz`: the pan position that matches a binaural angle, within the pan range
/// (±30°, ±60° or ±90° at the ends).
pub fn p_of_az(az: f64, range: f64) -> f64 {
    clamp(sin(az * D2R) / sin(range * D2R), -1.0, 1.0)
}

/// The artifact's `azOfP`: the binaural angle a pan position stands for, within the pan range;
/// a place behind the head (`rest_az`) stays behind.
pub fn az_of_p(p: f64, range: f64, rest_az: f64) -> f64 {
    let mut a = libm::asin(clamp(p, -1.0, 1.0) * sin(range * D2R)) / D2R;
    if cos(rest_az * D2R) < -1e-6 {
        a = 180.0 - a;
    }
    wrap180(a)
}

/// The binaural angle a pan lane's value gives under Link (the artifact's `posSet` from the pan):
/// `mode` 1 (linked) puts the angle where the pan is; 2 (offset) moves it by as much as the pan
/// moved from `rest_pan`, from where it rests.
pub fn lane_az(p: f64, mode: u32, range: f64, rest_az: f64, rest_pan: f64) -> f64 {
    if mode == 2 {
        az_of_p(p_of_az(rest_az, range) + (p - rest_pan), range, rest_az)
    } else {
        az_of_p(p, range, rest_az)
    }
}

/// The pan a binaural angle gives under Link, the way back from `lane_az` (owner's list for version
/// 8: a source moving from the right ear to the left in Binaural is a left-right pan in Stereo, if
/// and only if linked). `mode` 1 (linked) puts the pan where the angle is, within the pan range; 2
/// (offset) moves the pan by as much as the angle's pan moved from where the channel rests.
pub fn az_pan(az: f64, mode: u32, range: f64, rest_az: f64, rest_pan: f64) -> f64 {
    if mode == 2 {
        clamp(rest_pan + p_of_az(az, range) - p_of_az(rest_az, range), -1.0, 1.0)
    } else {
        p_of_az(az, range)
    }
}

/// The artifact's `binWeights` in the Binaural format: (fold, stereo, render). A mono channel's
/// Binaural amount `t` splits its pan in the head from its render at one power; a stereo channel's
/// blend (`m`, `s`, `b`, any scale) splits its fold, its stereo and its render. The fold's weight
/// carries the artifact's √½ (the fold reaches both ears). Weights at 1e-4 and below are left out,
/// as the artifact leaves them out.
pub fn bin_weights(stereo: bool, t: f64, m: f64, s: f64, b: f64) -> (f64, f64, f64) {
    let cut = |w: f64| if w > 1e-4 { w } else { 0.0 };
    if !stereo {
        let t = clamp(t, 0.0, 1.0);
        return (0.0, cut(sqrt(1.0 - t)), cut(sqrt(t)));
    }
    let (m, s, b) = (clamp(m, 0.0, 1.0), clamp(s, 0.0, 1.0), clamp(b, 0.0, 1.0));
    let sum = m + s + b;
    let sum = if sum > 0.0 { sum } else { 1.0 };
    (cut(sqrt(m / sum)) * core::f64::consts::FRAC_1_SQRT_2, cut(sqrt(s / sum)), cut(sqrt(b / sum)))
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;

    #[test]
    fn az_pan_undoes_lane_az() {
        for &range in &[30.0, 60.0, 90.0] {
            for k in 0..21 {
                let p = -1.0 + 0.1 * k as f64;
                let az = lane_az(p, 1, range, 0.0, 0.0);
                assert!((az_pan(az, 1, range, 0.0, 0.0) - p).abs() < 1e-12);
            }
        }
        // Right ear to left ear: the pan runs from right to left.
        assert!(az_pan(90.0, 1, 90.0, 0.0, 0.0) > 0.999);
        assert!(az_pan(-90.0, 1, 90.0, 0.0, 0.0) < -0.999);
        // Offset keeps its distance from where it rests.
        let off = az_pan(30.0, 2, 90.0, 0.0, 0.2);
        assert!((off - (0.2 + 0.5)).abs() < 1e-12);
    }
    use std::vec;
    use std::vec::Vec;

    const P: Panner = Panner { pan: 0.0, law: 3.0, ms: 0.0, gl_db: 0.0, gr_db: 0.0, fold: 0.0, keep: 1.0 };

    fn run(stereo: bool, bounce: Bounce, p: &Panner, l: &[f32], r: &[f32], pts: &[f64]) -> (Vec<f32>, Vec<f32>) {
        let (mut ml, mut mr) = (vec![0f32; l.len()], vec![0f32; l.len()]);
        add(&mut ml, &mut mr, l, r, 1.0, stereo, bounce, p, 0.0, pts, f64::NAN);
        (ml, mr)
    }

    #[test]
    fn the_pan_laws_put_the_centre_3_4_5_and_6_db_down_and_hard_sides_at_full() {
        for (law, centre) in [(3.0, -3.0103), (4.5, -4.5154), (6.0, -6.0206)] {
            let (l, r) = law_gains(0.0, law);
            assert!((20.0 * libm::log10(l) - centre).abs() < 1e-3 && (l - r).abs() < 1e-12, "law {law}: {l} {r}");
            assert_eq!(law_gains(-1.0, law).0, 1.0);
            assert!(law_gains(-1.0, law).1.abs() < 1e-12);
            assert!((law_gains(1.0, law).1 - 1.0).abs() < 1e-12);
        }
    }

    #[test]
    fn a_stereo_channel_is_as_recorded_at_even_mid_alone_at_minus_one_and_side_alone_at_one() {
        let (l, r) = ([0.5f32, -0.25], [0.125f32, 0.75]);
        let (ml, mr) = run(true, Bounce::Stereo, &P, &l, &r, &[]);
        for i in 0..2 {
            assert!((ml[i] - l[i]).abs() < 1e-7 && (mr[i] - r[i]).abs() < 1e-7);
        }
        let (ml, mr) = run(true, Bounce::Stereo, &Panner { ms: -1.0, ..P }, &l, &r, &[]);
        assert!((ml[0] - mr[0]).abs() < 1e-7 && (ml[0] as f64 - (0.5 + 0.125) * core::f64::consts::FRAC_1_SQRT_2).abs() < 1e-6);
        let (ml, mr) = run(true, Bounce::Stereo, &Panner { ms: 1.0, ..P }, &l, &r, &[]);
        assert!((ml[0] + mr[0]).abs() < 1e-7 && (ml[0] as f64 - (0.5 - 0.125) * core::f64::consts::FRAC_1_SQRT_2).abs() < 1e-6);
    }

    #[test]
    fn balance_turns_the_far_side_down_by_20_db_times_its_amount() {
        assert_eq!(balance_db(0.5), (-10.0, 0.0));
        assert_eq!(balance_db(-0.25), (0.0, -5.0));
        assert_eq!(balance_db(3.0), (-20.0, 0.0));
        // A pan lane on a stereo channel moves its balance in place of its gains.
        let (l, r) = ([1f32; 4], [1f32; 4]);
        let (ml, mr) = run(true, Bounce::Stereo, &Panner { gl_db: -6.0, ..P }, &l, &r, &[0.0, 1.0, 3.0, 1.0]);
        assert!((ml[2] as f64 - 0.1).abs() < 1e-6 && (mr[2] - 1.0).abs() < 1e-7);
    }

    #[test]
    fn mono_keeps_a_mono_channel_at_its_level_and_folds_a_stereo_one_at_one_power() {
        let x = [0.5f32, -0.5];
        let (ml, mr) = run(false, Bounce::Mono, &Panner { pan: 0.8, ..P }, &x, &x, &[]);
        assert_eq!((ml[0], mr[0]), (0.5, 0.5));
        let (l, r) = ([1f32], [0f32]);
        let (ml, _) = run(true, Bounce::Mono, &P, &l, &r, &[]);
        assert!((ml[0] as f64 - core::f64::consts::FRAC_1_SQRT_2).abs() < 1e-6);
        let (ml, _) = run(true, Bounce::Mono, &Panner { fold: -1.0, ..P }, &l, &r, &[]);
        assert!((ml[0] - 1.0).abs() < 1e-7);
    }

    #[test]
    fn keep_level_makes_up_what_cancels_at_most_6_db_and_never_turns_down() {
        let l: Vec<f32> = (0..480).map(|i| libm::sin(i as f64 * 0.1) as f32).collect();
        let anti: Vec<f32> = l.iter().map(|v| -v).collect();
        let (t, a) = fold_energy(&l, &l, 0.0);
        assert_eq!(keep_gain(t, a), 1.0);
        let (t, a) = fold_energy(&l, &anti, 0.0);
        assert_eq!(keep_gain(t, a), 2.0);
        // The right a fifth as loud and upside down: 0.52 against 0.32 of the left's energy, so the
        // fold is lifted by sqrt(0.52 / 0.32).
        let fifth: Vec<f32> = l.iter().map(|v| -0.2 * v).collect();
        let (t, a) = fold_energy(&l, &fifth, 0.0);
        let k = keep_gain(t, a);
        assert!((k - libm::sqrt(0.52 / 0.32)).abs() < 1e-6, "{k}");
    }

    #[test]
    fn a_lane_moves_the_fold_when_link_ties_it_and_leaves_it_when_not() {
        let (l, r) = ([1f32; 3], [0f32; 3]);
        let lane = [0.0, -1.0, 2.0, 1.0];
        let p = Panner { fold: 0.0, ..P };
        let mut ml = [0f32; 3];
        let mut mr = [0f32; 3];
        add(&mut ml, &mut mr, &l, &r, 1.0, true, Bounce::Mono, &p, 0.0, &lane, 0.0);
        // Linked: hard left at the start (the left alone), hard right at the end (none of it).
        assert!((ml[0] - 1.0).abs() < 1e-7 && ml[2].abs() < 1e-7 && ml[0] == mr[0]);
        let (mut ml, mut mr) = ([0f32; 3], [0f32; 3]);
        add(&mut ml, &mut mr, &l, &r, 1.0, true, Bounce::Mono, &p, 0.0, &lane, f64::NAN);
        assert!(ml.iter().all(|v| (*v as f64 - core::f64::consts::FRAC_1_SQRT_2).abs() < 1e-6));
    }

    #[test]
    fn link_maps_the_pan_to_the_angle_within_the_range_and_keeps_behind_behind() {
        for range in [30.0, 60.0, 90.0] {
            assert!((az_of_p(1.0, range, 0.0) - range).abs() < 1e-9);
            assert!((az_of_p(-1.0, range, 0.0) + range).abs() < 1e-9);
            assert!((p_of_az(range, range) - 1.0).abs() < 1e-12);
            for p in [-0.9, -0.3, 0.0, 0.4, 0.8] {
                assert!((p_of_az(az_of_p(p, range, 0.0), range) - p).abs() < 1e-9);
            }
        }
        // Behind the head, the pan's mirror image: the pan that stands for 30° ahead at ±60° stands
        // for 150° when the channel rests behind.
        let p30 = p_of_az(30.0, 60.0);
        assert!((az_of_p(p30, 60.0, 0.0) - 30.0).abs() < 1e-9);
        assert!((az_of_p(p30, 60.0, 170.0) - 150.0).abs() < 1e-9);
        assert!((az_of_p(-p30, 60.0, -170.0) + 150.0).abs() < 1e-9);
        // Offset: the angle moves by as much as the pan moved.
        let az = lane_az(0.3, 2, 60.0, 0.0, 0.1);
        assert!((p_of_az(az, 60.0) - 0.2).abs() < 1e-9);
        assert!((lane_az(0.3, 1, 60.0, 45.0, 0.1) - az_of_p(0.3, 60.0, 45.0)).abs() < 1e-12);
        assert!((wrap180(190.0) + 170.0).abs() < 1e-12 && (wrap180(-190.0) - 170.0).abs() < 1e-12);
    }

    #[test]
    fn binaural_amount_splits_at_one_power() {
        let (m, p, b) = bin_weights(false, 1.0, 0.0, 0.0, 1.0);
        assert_eq!((m, p, b), (0.0, 0.0, 1.0));
        let (_, p, b) = bin_weights(false, 0.25, 0.0, 0.0, 0.0);
        assert!((p * p + b * b - 1.0).abs() < 1e-12 && (b - 0.5).abs() < 1e-12);
        let (m, s, b) = bin_weights(true, 0.0, 0.25, 0.25, 0.5);
        assert!((m - libm::sqrt(0.25) * core::f64::consts::FRAC_1_SQRT_2).abs() < 1e-12 && (s - 0.5).abs() < 1e-12 && (b - libm::sqrt(0.5)).abs() < 1e-12);
        // An empty blend is the render alone's sum: nothing at all, as the artifact has it.
        assert_eq!(bin_weights(true, 0.0, 0.0, 0.0, 0.0), (0.0, 0.0, 0.0));
        // A weight of 1e-4 or less is left out.
        assert_eq!(bin_weights(false, 1.0 - 1e-9, 0.0, 0.0, 0.0).1, 0.0);
    }

    #[test]
    fn a_copy_with_its_polarity_flipped_cancels_exactly() {
        let l: Vec<f32> = (0..64).map(|i| libm::sin(i as f64 * 0.37) as f32 * 0.7).collect();
        let r: Vec<f32> = (0..64).map(|i| libm::cos(i as f64 * 0.11) as f32 * 0.4).collect();
        let (nl, nr): (Vec<f32>, Vec<f32>) = (l.iter().map(|v| -v).collect(), r.iter().map(|v| -v).collect());
        let p = Panner { pan: 0.3, law: 4.5, ms: 0.2, gl_db: -1.5, gr_db: -4.0, fold: -0.3, keep: 1.4 };
        for (stereo, bounce) in [(false, Bounce::Stereo), (true, Bounce::Stereo), (false, Bounce::Mono), (true, Bounce::Mono)] {
            let (mut ml, mut mr) = (vec![0f32; 64], vec![0f32; 64]);
            add(&mut ml, &mut mr, &l, &r, 0.8, stereo, bounce, &p, 0.0, &[], f64::NAN);
            assert!(ml.iter().any(|v| *v != 0.0));
            add(&mut ml, &mut mr, &nl, &nr, 0.8, stereo, bounce, &p, 0.0, &[], f64::NAN);
            assert!(ml.iter().all(|v| *v == 0.0) && mr.iter().all(|v| *v == 0.0));
        }
    }

    #[test]
    fn width_scales_the_side_alone() {
        let (mut l, mut r) = (vec![1f32, 0.5], vec![0f32, 0.5]);
        width(&mut l, &mut r, 0.0);
        assert_eq!((l[0], r[0], l[1], r[1]), (0.5, 0.5, 0.5, 0.5));
        let (mut l, mut r) = (vec![1f32], vec![0f32]);
        width(&mut l, &mut r, 2.0);
        assert_eq!((l[0], r[0]), (1.5, -0.5));
    }
}
