//! The Master EQ (docs/spec/modules/master-eq.md; draft pp. 73–75): one set of bands on the
//! master sum, sharing the channel EQ's band engine (`dsp_core::biquad`). Each band acts on
//! Both sides, the Mid or the Side, and is static or dynamic. A dynamic band moves from its
//! resting gain by its Range while its own part of the mix is louder (or quieter) than its
//! Threshold, and reports the share of the song it was active ("active x% of the loop", p. 75).
//!
//! It runs on the rendered path over the whole song. When no band acts on Mid or Side the
//! bands run on Left and Right; otherwise the mix is split into Mid = (L + R) / 2 and
//! Side = (L − R) / 2, filtered, and put back (L = M + S, R = M − S).
//!
//! Numbers the draft leaves open are ours and are logged in docs/spec/gaps.md: the detector
//! (the band's own region of the EQ's input, mean square with 5 ms attack and 100 ms release),
//! the 20 ms glide between resting and active gain, gain updated about every 0.33 ms.

use dsp_core::biquad::{Coeffs, Kind, Shape, State};
use dsp_core::loudness;
extern crate alloc;
use alloc::vec;

pub const MAX_BANDS: usize = 8;
pub const MAX_SECONDS: f64 = 1_800.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Path {
    Both,
    Mid,
    Side,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Dynamic {
    Static,
    /// Active while the band's region is louder than the threshold.
    Louder,
    /// Active while it is quieter.
    Quieter,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Band {
    pub kind: Kind,
    pub freq: f64,
    pub q: f64,
    pub gain_db: f64,
    pub on: bool,
    pub path: Path,
    pub dynamic: Dynamic,
    pub threshold_db: f64,
    pub range_db: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Report {
    pub in_lufs: f64,
    pub out_lufs: f64,
    /// Side level relative to Mid, in dB (−200 when either is silent).
    pub side_in_db: f64,
    pub side_out_db: f64,
    /// True peak of the louder side after the EQ, dBTP.
    pub out_tp: f64,
    /// Per band, the percentage of the song a dynamic band was active (0 for static bands).
    pub active: [f64; MAX_BANDS],
}

fn side_db(l: &[f32], r: &[f32]) -> f64 {
    let (mut m2, mut s2) = (0f64, 0f64);
    for (a, b) in l.iter().zip(r.iter()) {
        let (a, b) = (*a as f64, *b as f64);
        let m = (a + b) * 0.5;
        let s = (a - b) * 0.5;
        m2 += m * m;
        s2 += s * s;
    }
    if m2 == 0.0 || s2 == 0.0 { -200.0 } else { 10.0 * libm::log10(s2 / m2) }
}

/// Whether a band can move: only the shapes with a gain (bell and shelves).
fn moves(b: &Band) -> bool {
    b.dynamic != Dynamic::Static && matches!(b.kind, Kind::Peaking | Kind::LowShelf | Kind::HighShelf)
}

struct Run {
    shape: Shape,
    coeffs: Coeffs,
    /// Filter state for channel 0 and 1 (L/R or M/S).
    st: [State; 2],
    det: Coeffs,
    det_st: State,
    env: f64,
    glide: f64,
    gain_now: f64,
    active: u64,
}

/// Run the Master EQ over a whole stereo mix, in place. At most `MAX_BANDS` bands are read.
pub fn render(l: &mut [f32], r: &mut [f32], rate: f64, bands: &[Band]) -> Report {
    let n = l.len().min(r.len());
    let bands = &bands[..bands.len().min(MAX_BANDS)];
    let mut scratch = vec![0f64; loudness::blocks(n, rate)];
    let mut rep = Report { in_lufs: loudness::integrated(&l[..n], Some(&r[..n]), rate, &mut scratch), side_in_db: side_db(&l[..n], &r[..n]), ..Report::default() };

    let ms = bands.iter().any(|b| b.on && b.path != Path::Both);
    let att = 1.0 - libm::exp(-1.0 / (0.005 * rate));
    let rel = 1.0 - libm::exp(-1.0 / (0.100 * rate));
    let glide = 1.0 - libm::exp(-1.0 / (0.020 * rate));
    let step = (libm::round(0.000_333 * rate) as usize).max(1);
    let mut runs: [Option<Run>; MAX_BANDS] = Default::default();
    for (k, b) in bands.iter().enumerate() {
        if !b.on {
            continue;
        }
        let shape = Shape::new(b.kind, b.freq, b.q, rate);
        let det_kind = match b.kind {
            Kind::LowShelf => Kind::LowPass,
            Kind::HighShelf => Kind::HighPass,
            _ => Kind::BandPass,
        };
        let det_q = if det_kind == Kind::BandPass { b.q } else { core::f64::consts::FRAC_1_SQRT_2 };
        runs[k] = Some(Run {
            shape,
            coeffs: shape.coeffs(b.gain_db),
            st: [State::default(); 2],
            det: Shape::new(det_kind, b.freq, det_q, rate).coeffs(0.0),
            det_st: State::default(),
            env: 0.0,
            glide: 0.0,
            gain_now: b.gain_db,
            active: 0,
        });
    }

    for i in 0..n {
        let (x0, x1) = (l[i] as f64, r[i] as f64);
        let (mid_in, side_in) = ((x0 + x1) * 0.5, (x0 - x1) * 0.5);
        let (mut c0, mut c1) = if ms { (mid_in, side_in) } else { (x0, x1) };
        for (k, b) in bands.iter().enumerate() {
            let Some(run) = runs[k].as_mut() else { continue };
            if moves(b) {
                // The detector listens to the band's own region of the EQ's input, on its path.
                let src = if b.path == Path::Side { side_in } else { mid_in };
                let y = run.det_st.step(&run.det, src);
                let p = y * y;
                run.env += (if p > run.env { att } else { rel }) * (p - run.env);
                let lvl = if run.env > 1e-20 { 10.0 * libm::log10(run.env) } else { -200.0 };
                let on = match b.dynamic {
                    Dynamic::Louder => lvl > b.threshold_db,
                    _ => lvl < b.threshold_db,
                };
                if on {
                    run.active += 1;
                }
                run.glide += glide * ((if on { 1.0 } else { 0.0 }) - run.glide);
                if i % step == 0 {
                    let g = b.gain_db + b.range_db * run.glide;
                    if (g - run.gain_now).abs() > 1e-3 {
                        run.gain_now = g;
                        run.coeffs = run.shape.coeffs(g);
                    }
                }
            }
            let both = b.path == Path::Both || !ms;
            if both || b.path == Path::Mid {
                c0 = run.st[0].step(&run.coeffs, c0);
            }
            if both || b.path == Path::Side {
                c1 = run.st[1].step(&run.coeffs, c1);
            }
        }
        if ms {
            l[i] = (c0 + c1) as f32;
            r[i] = (c0 - c1) as f32;
        } else {
            l[i] = c0 as f32;
            r[i] = c1 as f32;
        }
    }

    for (k, b) in bands.iter().enumerate() {
        if let (Some(run), true) = (runs[k].as_ref(), moves(b)) {
            rep.active[k] = if n == 0 { 0.0 } else { 100.0 * run.active as f64 / n as f64 };
        }
    }
    rep.out_lufs = loudness::integrated(&l[..n], Some(&r[..n]), rate, &mut scratch);
    rep.side_out_db = side_db(&l[..n], &r[..n]);
    rep.out_tp = loudness::true_peak(&l[..n]).max(loudness::true_peak(&r[..n]));
    rep
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec::Vec;

    const RATE: f64 = 48_000.0;

    fn sine(f: f64, amp: f64, n: usize) -> Vec<f32> {
        (0..n).map(|i| (amp * libm::sin(2.0 * core::f64::consts::PI * f * i as f64 / RATE)) as f32).collect()
    }

    fn rms(x: &[f32]) -> f64 {
        libm::sqrt(x.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>() / x.len() as f64)
    }

    fn bell(path: Path, gain: f64) -> Band {
        Band { kind: Kind::Peaking, freq: 1_000.0, q: 1.0, gain_db: gain, on: true, path, dynamic: Dynamic::Static, threshold_db: -30.0, range_db: 0.0 }
    }

    /// Split into mid and side.
    fn ms(l: &[f32], r: &[f32]) -> (Vec<f32>, Vec<f32>) {
        (l.iter().zip(r).map(|(a, b)| (a + b) * 0.5).collect(), l.iter().zip(r).map(|(a, b)| (a - b) * 0.5).collect())
    }

    #[test]
    fn a_static_mid_band_leaves_side_untouched() {
        let n = 48_000;
        let mid = sine(1_000.0, 0.3, n);
        let side = sine(1_000.0, 0.1, n);
        let mut l: Vec<f32> = mid.iter().zip(&side).map(|(m, s)| m + s).collect();
        let mut r: Vec<f32> = mid.iter().zip(&side).map(|(m, s)| m - s).collect();
        let (m0, s0) = ms(&l, &r);
        render(&mut l, &mut r, RATE, &[bell(Path::Mid, 6.0)]);
        let (m1, s1) = ms(&l, &r);
        let tail = n / 2..n;
        let side_change = 20.0 * libm::log10(rms(&s1[tail.clone()]) / rms(&s0[tail.clone()]));
        let mid_change = 20.0 * libm::log10(rms(&m1[tail.clone()]) / rms(&m0[tail.clone()]));
        assert!(side_change.abs() < 0.01, "side moved {side_change} dB");
        assert!((mid_change - 6.0).abs() < 0.05, "mid moved {mid_change} dB");
        // A Side band does the opposite.
        let mut l2: Vec<f32> = mid.iter().zip(&side).map(|(m, s)| m + s).collect();
        let mut r2: Vec<f32> = mid.iter().zip(&side).map(|(m, s)| m - s).collect();
        render(&mut l2, &mut r2, RATE, &[bell(Path::Side, -6.0)]);
        let (m2, s2) = ms(&l2, &r2);
        assert!((20.0 * libm::log10(rms(&m2[tail.clone()]) / rms(&m0[tail.clone()]))).abs() < 0.01);
        assert!((20.0 * libm::log10(rms(&s2[tail.clone()]) / rms(&s0[tail])) + 6.0).abs() < 0.05);
    }

    #[test]
    fn a_both_band_is_the_channel_eq_on_each_side() {
        let n = 24_000;
        let mut l = sine(700.0, 0.4, n);
        let mut r = sine(1_300.0, 0.2, n);
        let (mut el, mut er) = (l.clone(), r.clone());
        let b = bell(Path::Both, 4.0);
        render(&mut l, &mut r, RATE, &[b]);
        let c = Coeffs::new(dsp_core::biquad::Params { kind: Kind::Peaking, freq: 1_000.0, q: 1.0, gain_db: 4.0 }, RATE);
        State::default().process(&c, &mut el);
        State::default().process(&c, &mut er);
        assert_eq!(l, el);
        assert_eq!(r, er);
    }

    #[test]
    fn a_dynamic_band_reports_its_active_share_and_moves_only_while_active() {
        // One second loud (−10 dBFS sine), one second quiet (−40 dBFS), at the band's centre.
        let n = 96_000;
        let mut l: Vec<f32> = (0..n).map(|i| {
            let amp = if i < n / 2 { 0.316 } else { 0.01 };
            (amp * libm::sin(2.0 * core::f64::consts::PI * 1_000.0 * i as f64 / RATE)) as f32
        }).collect();
        let mut r = l.clone();
        let src = l.clone();
        let b = Band { dynamic: Dynamic::Louder, threshold_db: -25.0, range_db: -6.0, ..bell(Path::Both, 0.0) };
        let rep = render(&mut l, &mut r, RATE, &[b]);
        // Active for the loud second plus the detector's release (100 ms per 4.3 dB of the 15 dB
        // fall to the threshold, about 0.35 s): about 67% of the two seconds.
        assert!((rep.active[0] - 67.0).abs() < 1.5, "active {}%", rep.active[0]);
        // Loud half: cut by about 6 dB once settled; quiet half: untouched once released.
        let loud = 20.0 * libm::log10(rms(&l[24_000..48_000]) / rms(&src[24_000..48_000]));
        let quiet = 20.0 * libm::log10(rms(&l[72_000..96_000]) / rms(&src[72_000..96_000]));
        assert!((loud + 6.0).abs() < 0.1, "loud half moved {loud} dB");
        assert!(quiet.abs() < 0.05, "quiet half moved {quiet} dB");
        // Quieter flips it.
        let mut l2 = src.clone();
        let mut r2 = src.clone();
        let rep2 = render(&mut l2, &mut r2, RATE, &[Band { dynamic: Dynamic::Quieter, ..b }]);
        assert!((rep2.active[0] + rep.active[0] - 100.0).abs() < 0.01, "active {}%", rep2.active[0]);
    }

    #[test]
    fn renders_bit_identically_twice_and_at_44_1() {
        for rate in [44_100.0, 48_000.0] {
            let n = 30_000;
            let a: Vec<f32> = (0..n).map(|i| (0.3 * libm::sin(i as f64 * 0.05) + 0.1 * libm::sin(i as f64 * 0.31)) as f32).collect();
            let bs = [Band { dynamic: Dynamic::Louder, threshold_db: -30.0, range_db: 3.0, ..bell(Path::Mid, -2.0) }, bell(Path::Side, 2.0)];
            let (mut l1, mut r1) = (a.clone(), a.iter().map(|x| x * 0.5).collect::<Vec<_>>());
            let (mut l2, mut r2) = (l1.clone(), r1.clone());
            let x = render(&mut l1, &mut r1, rate, &bs);
            let y = render(&mut l2, &mut r2, rate, &bs);
            assert_eq!(l1, l2);
            assert_eq!(r1, r2);
            assert_eq!(x, y);
        }
    }
}
