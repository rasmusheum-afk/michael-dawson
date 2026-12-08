//! The Maximizer (docs/spec/modules/maximizer.md; draft pp. 75–76): three stages in a fixed
//! order on the master sum, Lift (upward compression of quiet material), Squeeze (gentle
//! downward compression of loud material), then a soft true-peak limiter under a ceiling.
//! Detection is stereo-linked, so both sides always get the same gain and the image never
//! shifts. With every stage neutral only the ceiling is on.
//!
//! It runs on the rendered path: the whole mix is in hand, so the limiter looks ahead without
//! adding latency, and the result is checked and tightened until no inter-sample peak (4×
//! oversampled, as `loudness::true_peak` measures) is over the ceiling.
//!
//! Numbers the draft leaves open are ours and are logged in docs/spec/gaps.md: the detector
//! and release times for Tight, Natural and Slow, Lift's slope (1:2 below its point), the knee
//! (Softness × 6 dB, centred on the ceiling), and the lookahead (1.5 ms by default).

extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;
use dsp_core::loudness;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Timing {
    Tight,
    Natural,
    Slow,
}

impl Timing {
    /// Detector attack and release, then the limiter's release, in ms.
    fn times(self) -> (f64, f64, f64) {
        match self {
            Timing::Tight => (5.0, 60.0, 50.0),
            Timing::Natural => (10.0, 150.0, 200.0),
            Timing::Slow => (30.0, 400.0, 600.0),
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Params {
    pub lift_on: bool,
    /// The most Lift adds, dB (0 is neutral).
    pub lift_db: f64,
    /// Where Lift starts: material quieter than this is raised, dB.
    pub lift_at_db: f64,
    /// Below the floor nothing is raised, so the noise floor stays where it is.
    pub floor_db: f64,
    pub squeeze_on: bool,
    /// The most Squeeze takes off, dB (0 is neutral).
    pub squeeze_db: f64,
    pub squeeze_at_db: f64,
    pub ratio: f64,
    pub limit_on: bool,
    /// Input gain into the limiter, dB.
    pub push_db: f64,
    /// True-peak ceiling, dBTP. Always enforced, even with the limit stage off.
    pub ceiling_db: f64,
    /// 0 (Firm) to 1 (Soft).
    pub softness: f64,
    pub lookahead_ms: f64,
    pub timing: Timing,
}

impl Default for Params {
    fn default() -> Self {
        Params { lift_on: true, lift_db: 0.0, lift_at_db: -40.0, floor_db: -60.0, squeeze_on: true, squeeze_db: 0.0, squeeze_at_db: -18.0, ratio: 2.0, limit_on: true, push_db: 0.0, ceiling_db: -1.0, softness: 0.5, lookahead_ms: 1.5, timing: Timing::Natural }
    }
}

/// What the readouts show (p. 76, "Readouts").
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Report {
    pub in_lufs: f64,
    pub out_lufs: f64,
    pub in_tp: f64,
    pub out_tp: f64,
    /// Limiter gain reduction: the most and the mean over sounding samples, dB (≥ 0).
    pub limit_max_db: f64,
    pub limit_avg_db: f64,
    /// Passes the ceiling check needed (1 when the first was clean).
    pub passes: u32,
}

const HALF: i64 = 6;

fn taps() -> [[f64; 12]; 3] {
    let pi = core::f64::consts::PI;
    let mut taps = [[0f64; 12]; 3];
    for ph in 1..4 {
        let frac = ph as f64 / 4.0;
        for t in 0..12 {
            let k = (t as i64 - HALF + 1) as f64 - frac;
            let sinc = if k == 0.0 { 1.0 } else { libm::sin(pi * k) / (pi * k) };
            let w = 0.5 + 0.5 * libm::cos(pi * k / (HALF as f64));
            taps[ph - 1][t] = sinc * w;
        }
    }
    taps
}

/// The largest magnitude at sample i and the three points after it (4× oversampled), as
/// `loudness::true_peak` measures it.
fn peak_at(ch: &[f32], i: usize, taps: &[[f64; 12]; 3]) -> f64 {
    let n = ch.len() as i64;
    let x = ch[i] as f64;
    let mut peak = if x < 0.0 { -x } else { x };
    for ph in taps.iter() {
        let mut v = 0.0;
        for (t, w) in ph.iter().enumerate() {
            let j = i as i64 + t as i64 - HALF + 1;
            if j >= 0 && j < n {
                v += w * ch[j as usize] as f64;
            }
        }
        let a = if v < 0.0 { -v } else { v };
        if a > peak {
            peak = a;
        }
    }
    peak
}

fn db(x: f64) -> f64 {
    if x > 1e-20 { 20.0 * libm::log10(x) } else { -400.0 }
}

fn lin(d: f64) -> f64 {
    libm::pow(10.0, d / 20.0)
}

/// Lift and Squeeze: the static curve, as a change in dB for a detected level.
pub fn curve_db(p: &Params, level_db: f64) -> f64 {
    let mut g = 0.0;
    if p.lift_on && p.lift_db > 0.0 && level_db < p.lift_at_db {
        let mut boost = (p.lift_at_db - level_db) * 0.5;
        if boost > p.lift_db {
            boost = p.lift_db;
        }
        // Fades out over the 6 dB above the floor, so the noise floor is never raised.
        let w = (level_db - p.floor_db) / 6.0;
        let w = if w < 0.0 { 0.0 } else if w > 1.0 { 1.0 } else { w };
        g += boost * w;
    }
    if p.squeeze_on && p.squeeze_db > 0.0 && level_db > p.squeeze_at_db {
        let r = if p.ratio < 1.0 { 1.0 } else { p.ratio };
        let mut cut = (level_db - p.squeeze_at_db) * (1.0 - 1.0 / r);
        if cut > p.squeeze_db {
            cut = p.squeeze_db;
        }
        g -= cut;
    }
    g
}

/// The limiter's static gain for a peak, dB (≤ 0): nothing below the knee, a soft bend through
/// the knee centred on the ceiling, and the ceiling itself above it; the output never passes it.
fn limit_gain_db(peak_db: f64, ceiling_db: f64, knee_db: f64) -> f64 {
    let half = knee_db * 0.5;
    if knee_db <= 0.0 || peak_db >= ceiling_db + half {
        return if peak_db > ceiling_db { ceiling_db - peak_db } else { 0.0 };
    }
    if peak_db <= ceiling_db - half {
        return 0.0;
    }
    let d = peak_db - ceiling_db + half;
    -(d * d) / (2.0 * knee_db)
}

/// Smallest value over [i − w, i + w] for every i, into `out` (a running minimum, O(n), with
/// `q` as its deque; both sized by the caller).
fn running_min(x: &[f32], w: usize, out: &mut [f32], q: &mut Vec<usize>) {
    let n = x.len();
    q.clear();
    let mut head = 0usize;
    let mut next = 0usize;
    for i in 0..n {
        let hi = if i + w < n { i + w } else { n - 1 };
        while next <= hi {
            while q.len() > head && x[q[q.len() - 1]] >= x[next] {
                q.pop();
            }
            q.push(next);
            next += 1;
        }
        let lo = if i >= w { i - w } else { 0 };
        while q[head] < lo {
            head += 1;
        }
        out[i] = x[q[head]];
    }
}

/// Centred moving average over 2w + 1 samples (edges average what there is), into `out`, with a
/// running sum in a fixed order.
fn moving_avg(x: &[f32], w: usize, out: &mut [f32]) {
    let n = x.len();
    let mut sum = 0f64;
    let mut lo = 0usize;
    let mut hi = 0usize; // the window is [lo, hi)
    for i in 0..n {
        let want_hi = if i + w + 1 < n { i + w + 1 } else { n };
        while hi < want_hi {
            sum += x[hi] as f64;
            hi += 1;
        }
        let want_lo = if i >= w { i - w } else { 0 };
        while lo < want_lo {
            sum -= x[lo] as f64;
            lo += 1;
        }
        out[i] = (sum / (hi - lo) as f64) as f32;
    }
}

/// The longest mix the Maximizer takes, in seconds: its working buffers live in the engine's
/// memory beside the mix (docs/spec/gaps.md).
pub const MAX_SECONDS: f64 = 1_800.0;

/// Render the Maximizer over a whole stereo mix in place.
pub fn render(l: &mut [f32], r: &mut [f32], rate: f64, p: &Params) -> Report {
    let n = if l.len() < r.len() { l.len() } else { r.len() };
    let (l, r) = (&mut l[..n], &mut r[..n]);
    let mut scratch = vec![0f64; loudness::blocks(n, rate)];
    let mut rep = Report { in_lufs: loudness::integrated(l, Some(r), rate, &mut scratch), ..Report::default() };
    let tp = |l: &[f32], r: &[f32]| {
        let a = loudness::true_peak(l);
        let b = loudness::true_peak(r);
        if a > b { a } else { b }
    };
    rep.in_tp = tp(l, r);
    if n == 0 {
        rep.out_lufs = rep.in_lufs;
        rep.out_tp = rep.in_tp;
        return rep;
    }
    let (att_ms, rel_ms, lim_rel_ms) = p.timing.times();
    // 1 and 2. Lift and Squeeze from one stereo-linked detector: the mean power of both sides.
    if (p.lift_on && p.lift_db > 0.0) || (p.squeeze_on && p.squeeze_db > 0.0) {
        let a = libm::exp(-1.0 / (att_ms * 0.001 * rate));
        let b = libm::exp(-1.0 / (rel_ms * 0.001 * rate));
        let mut env = 0f64;
        for i in 0..n {
            let x = (l[i] as f64 * l[i] as f64 + r[i] as f64 * r[i] as f64) * 0.5;
            let c = if x > env { a } else { b };
            env = c * env + (1.0 - c) * x;
            let level = if env > 1e-20 { 10.0 * libm::log10(env) } else { -200.0 };
            let g = lin(curve_db(p, level));
            l[i] = (l[i] as f64 * g) as f32;
            r[i] = (r[i] as f64 * g) as f32;
        }
    }
    // 3. Push into the limiter.
    let push = if p.limit_on { lin(p.push_db) } else { 1.0 };
    if push != 1.0 {
        for i in 0..n {
            l[i] = (l[i] as f64 * push) as f32;
            r[i] = (r[i] as f64 * push) as f32;
        }
    }
    let t = taps();
    let knee = if p.limit_on { 6.0 * p.softness.clamp(0.0, 1.0) } else { 0.0 };
    let look = {
        let s = libm::round(p.lookahead_ms * 0.001 * rate) as usize;
        if s < 8 { 8 } else { s }
    };
    let rel = libm::exp(-1.0 / (lim_rel_ms * 0.001 * rate));
    let ceiling = lin(p.ceiling_db);
    // The gain the limiter needs at each sample, refined until the ceiling holds. The working
    // buffers are made once, here.
    let src_l: Vec<f32> = l.to_vec();
    let src_r: Vec<f32> = r.to_vec();
    let mut need = vec![1f32; n];
    for i in 0..n {
        let a = peak_at(&src_l, i, &t);
        let b = peak_at(&src_r, i, &t);
        let pk = if a > b { a } else { b };
        need[i] = lin(limit_gain_db(db(pk), p.ceiling_db, knee)) as f32;
    }
    let mut held = vec![1f32; n];
    let mut gain = vec![1f32; n];
    let mut q: Vec<usize> = Vec::with_capacity(2 * look + 2);
    let mut passes = 0u32;
    loop {
        passes += 1;
        // Reach each need ahead of time (lookahead) and leave it with the release.
        running_min(&need, look, &mut held, &mut q);
        moving_avg(&held, look / 2, &mut gain);
        let mut g = 1f64;
        for v in gain.iter_mut() {
            let up = 1.0 - (1.0 - g) * rel;
            g = if (*v as f64) < up { *v as f64 } else { up };
            *v = g as f32;
        }
        for i in 0..n {
            l[i] = (src_l[i] as f64 * gain[i] as f64) as f32;
            r[i] = (src_r[i] as f64 * gain[i] as f64) as f32;
        }
        // Check every inter-sample peak; where one is over, need more there and go again.
        let mut over = false;
        for i in 0..n {
            let a = peak_at(l, i, &t);
            let b = peak_at(r, i, &t);
            let pk = if a > b { a } else { b };
            if pk > ceiling {
                over = true;
                let v = (need[i] as f64 * ceiling / pk * 0.999) as f32;
                if v < need[i] {
                    need[i] = v;
                }
            }
        }
        if !over || passes >= 8 {
            if over {
                // Last resort: scale the whole mix under the ceiling, checked again until it is.
                let mut s = lin(p.ceiling_db - tp(l, r));
                for _ in 0..16 {
                    for i in 0..n {
                        l[i] = (src_l[i] as f64 * gain[i] as f64 * s) as f32;
                        r[i] = (src_r[i] as f64 * gain[i] as f64 * s) as f32;
                    }
                    if tp(l, r) <= p.ceiling_db {
                        break;
                    }
                    s *= 0.999;
                }
                for v in gain.iter_mut() {
                    *v = (*v as f64 * s) as f32;
                }
            }
            break;
        }
    }
    rep.passes = passes;
    let mut max = 0f64;
    let mut sum = 0f64;
    let mut count = 0u64;
    for i in 0..n {
        let d = -db(gain[i] as f64);
        if d > max {
            max = d;
        }
        if src_l[i] != 0.0 || src_r[i] != 0.0 {
            sum += d;
            count += 1;
        }
    }
    rep.limit_max_db = max;
    rep.limit_avg_db = if count > 0 { sum / count as f64 } else { 0.0 };
    rep.out_lufs = loudness::integrated(l, Some(r), rate, &mut scratch);
    rep.out_tp = tp(l, r);
    rep
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec::Vec;

    fn signal(rate: f64, secs: f64, seed: u32) -> (Vec<f32>, Vec<f32>) {
        // A loud, peaky test mix: a kick-like burst every 0.5 s over a chord, plus a near-Nyquist
        // tone that makes inter-sample peaks, and a deterministic noise bed.
        let n = (rate * secs) as usize;
        let mut s = seed;
        let mut l = Vec::with_capacity(n);
        let mut r = Vec::with_capacity(n);
        let pi = core::f64::consts::PI;
        for i in 0..n {
            let t = i as f64 / rate;
            s = s.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let noise = (s >> 8) as f64 / (1u32 << 24) as f64 - 0.5;
            let beat = t % 0.5;
            let kick = libm::sin(2.0 * pi * 55.0 * beat) * libm::exp(-beat * 18.0) * 0.9;
            let chord = 0.2 * (libm::sin(2.0 * pi * 220.0 * t) + libm::sin(2.0 * pi * 277.2 * t) + libm::sin(2.0 * pi * 329.6 * t));
            let hi = 0.3 * libm::sin(2.0 * pi * (rate * 0.249) * t + 0.7);
            l.push((kick + chord + hi + 0.05 * noise) as f32);
            r.push((kick * 0.8 + chord * 0.9 - hi + 0.05 * noise) as f32);
        }
        (l, r)
    }

    #[test]
    fn true_peak_never_exceeds_the_ceiling() {
        for rate in [44_100.0, 48_000.0] {
            for (push, soft, ceiling) in [(0.0, 0.5, -1.0), (12.0, 0.0, -1.0), (18.0, 1.0, -0.3), (6.0, 0.5, -6.0)] {
                let (mut l, mut r) = signal(rate, 3.0, 7);
                let p = Params { push_db: push, softness: soft, ceiling_db: ceiling, lift_db: 4.0, squeeze_db: 3.0, ..Params::default() };
                let rep = render(&mut l, &mut r, rate, &p);
                let tp = loudness::true_peak(&l).max(loudness::true_peak(&r));
                assert!(tp <= ceiling + 1e-9, "rate {rate} push {push}: {tp} over {ceiling}");
                assert_eq!(rep.out_tp, tp);
            }
        }
    }

    #[test]
    fn neutral_stages_leave_quiet_material_bit_identical() {
        let rate = 48_000.0;
        let (l0, r0) = signal(rate, 1.0, 3);
        let (mut l, mut r): (Vec<f32>, Vec<f32>) = (l0.iter().map(|x| x * 0.05).collect(), r0.iter().map(|x| x * 0.05).collect());
        let (lq, rq) = (l.clone(), r.clone());
        render(&mut l, &mut r, rate, &Params::default());
        assert_eq!(l, lq);
        assert_eq!(r, rq);
    }

    #[test]
    fn renders_the_same_bits_twice_and_links_the_sides() {
        let rate = 44_100.0;
        let p = Params { push_db: 9.0, lift_db: 3.0, squeeze_db: 4.0, ..Params::default() };
        let quiet = |(l, r): (Vec<f32>, Vec<f32>)| -> (Vec<f32>, Vec<f32>) { (l.iter().map(|x| x * 0.25).collect(), r.iter().map(|x| x * 0.25).collect()) };
        let (mut a, mut b) = quiet(signal(rate, 2.0, 11));
        let (mut c, mut d) = quiet(signal(rate, 2.0, 11));
        let ra = render(&mut a, &mut b, rate, &p);
        let rc = render(&mut c, &mut d, rate, &p);
        assert_eq!(a, c);
        assert_eq!(b, d);
        assert_eq!(ra, rc);
        // Linked: a signal identical on both sides stays identical.
        let (mut m, _) = signal(rate, 1.0, 5);
        let mut m2 = m.clone();
        render(&mut m, &mut m2, rate, &p);
        assert_eq!(m, m2);
        assert!(ra.out_lufs > ra.in_lufs);
    }
}
