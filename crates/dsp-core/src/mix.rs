//! Rendering resolved pieces and mixing channels (draft pp. 23–24).
//!
//! Every piece sits at whole-sample positions counted from time zero, so pieces that meet at a
//! join touch exactly: no gap, no doubled sample. A piece without fades and at unity gain copies
//! its source bit for bit, which is what makes a healed cut bit-identical. Pieces are summed in
//! the order given (fixed summation order, engine rule 4). Nothing here allocates.

use crate::signal::{cos, sqrt};

/// One resolved piece. All positions and lengths are whole samples.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Piece {
    pub source_start: i64,
    pub start: i64,
    pub length: i64,
    pub gain: f32,
    pub fade_in: i64,
    pub fade_out: i64,
    /// The fade-in of a crossfade uses the square root of the raised cosine.
    pub root_fade_in: bool,
}

/// The raised cosine 0.5 − 0.5 cos(πu), sampled at the middle of sample `k` of `n`.
fn raised(k: i64, n: i64) -> f64 {
    let u = (k as f64 + 0.5) / n as f64;
    0.5 - 0.5 * cos(core::f64::consts::PI * u)
}

/// The envelope of `p` at sample `i` of the piece.
fn envelope(p: &Piece, i: i64) -> f64 {
    let mut g = 1.0;
    if i < p.fade_in {
        let r = raised(i, p.fade_in);
        g *= if p.root_fade_in { sqrt(r) } else { r };
    }
    let from_end = p.length - 1 - i;
    if from_end < p.fade_out {
        g *= raised(from_end, p.fade_out);
    }
    g
}

/// Add piece `p` read from `source` into `out`, where `out[0]` is timeline sample `out_start`.
/// Samples outside the source read as silence.
pub fn add_piece(out: &mut [f32], out_start: i64, source: &[f32], p: &Piece) {
    let from = p.start.max(out_start);
    let to = (p.start + p.length).min(out_start + out.len() as i64);
    for t in from..to {
        let i = t - p.start;
        let s = p.source_start + i;
        if s < 0 || s >= source.len() as i64 {
            continue;
        }
        let x = source[s as usize];
        let y = if i >= p.fade_in && p.length - 1 - i >= p.fade_out {
            // Untouched by any fade: one multiply, exact at unity gain.
            x * p.gain
        } else {
            (x as f64 * envelope(p, i)) as f32 * p.gain
        };
        out[(t - out_start) as usize] += y;
    }
}

/// Equal-power pan gains for a mono channel: pan −1 (left) to +1 (right) (p. 24).
pub fn pan_gains(pan: f64) -> (f32, f32) {
    let p = if pan < -1.0 { -1.0 } else if pan > 1.0 { 1.0 } else { pan };
    let theta = (p + 1.0) * core::f64::consts::FRAC_PI_4;
    (cos(theta) as f32, crate::signal::sin(theta) as f32)
}

/// Balance for a stereo channel: the far side is turned down along a quarter cosine, and the
/// centre is exactly unity (docs/spec/gaps.md, "Pan on a stereo channel").
pub fn balance_gains(pan: f64) -> (f32, f32) {
    let p = if pan < -1.0 { -1.0 } else if pan > 1.0 { 1.0 } else { pan };
    let down = |x: f64| cos(x * core::f64::consts::FRAC_PI_2) as f32;
    (if p <= 0.0 { 1.0 } else { down(p) }, if p >= 0.0 { 1.0 } else { down(-p) })
}

/// A lane's value at sample time `t`: straight lines between points (time, value pairs, sorted),
/// flat beyond the ends. `k` walks forward with `t` and must start at 0 for a block.
pub fn lane_at(pts: &[f64], t: f64, k: &mut usize) -> f64 {
    let count = pts.len() / 2;
    while *k < count && pts[*k * 2] < t {
        *k += 1;
    }
    if *k == 0 {
        pts[1]
    } else if *k == count {
        pts[count * 2 - 1]
    } else {
        let (a, va, b, vb) = (pts[*k * 2 - 2], pts[*k * 2 - 1], pts[*k * 2], pts[*k * 2 + 1]);
        if b > a { va + (vb - va) * (t - a) / (b - a) } else { vb }
    }
}

/// Add one channel with its pan following a lane, sample by sample (the pan lane, pp. 78–79).
/// `from` is the block's first sample on the project's time line. A pan that holds still is
/// computed once.
#[allow(clippy::too_many_arguments)]
pub fn add_channel_pan_lane(mix_l: &mut [f32], mix_r: &mut [f32], l: &[f32], r: &[f32], gain: f32, from: f64, pts: &[f64], stereo: bool) {
    let n = mix_l.len().min(mix_r.len()).min(l.len()).min(r.len());
    if pts.len() < 2 {
        return;
    }
    let mut k = 0usize;
    let mut last = f64::NAN;
    let mut side = (0f32, 0f32);
    for i in 0..n {
        let v = lane_at(pts, from + i as f64, &mut k);
        if v != last {
            side = if stereo { balance_gains(v) } else { pan_gains(v) };
            last = v;
        }
        mix_l[i] += l[i] * gain * side.0;
        mix_r[i] += r[i] * gain * side.1;
    }
}

/// Add one channel's left and right into the mix with its gain and gains per side.
pub fn add_channel(mix_l: &mut [f32], mix_r: &mut [f32], l: &[f32], r: &[f32], gain: f32, side: (f32, f32)) {
    let n = mix_l.len().min(mix_r.len()).min(l.len()).min(r.len());
    for i in 0..n {
        mix_l[i] += l[i] * gain * side.0;
        mix_r[i] += r[i] * gain * side.1;
    }
}

/// The metronome click (p. 24): a 20 ms sine burst, 1180 Hz on a beat and an accented 1760 Hz on
/// a bar, at half scale, decaying with a 4 ms time constant, as the Deck demo plays it. Added to
/// both sides; `at` is where the burst starts, relative to the buffer (it may start before it).
pub const CLICK_MS: f64 = 20.0;

pub fn add_click(l: &mut [f32], r: Option<&mut [f32]>, at: i64, accent: bool, rate: f64) {
    let n = libm::round(CLICK_MS * rate / 1000.0) as i64;
    let f = if accent { 1760.0 } else { 1180.0 };
    let mut r = r;
    for i in 0..n {
        let j = at + i;
        if j < 0 {
            continue;
        }
        if j as usize >= l.len() {
            break;
        }
        let t = i as f64 / rate;
        let v = (libm::sin(2.0 * core::f64::consts::PI * f * t) * libm::exp(-t / 0.004) * 0.5) as f32;
        l[j as usize] += v;
        if let Some(r) = r.as_deref_mut() {
            if (j as usize) < r.len() {
                r[j as usize] += v;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ramp(n: usize) -> [f32; 64] {
        let mut a = [0f32; 64];
        for (i, x) in a.iter_mut().enumerate().take(n) {
            *x = crate::signal::sin(i as f64 * 0.37) as f32;
        }
        a
    }

    fn piece(source_start: i64, start: i64, length: i64) -> Piece {
        Piece { source_start, start, length, gain: 1.0, fade_in: 0, fade_out: 0, root_fade_in: false }
    }

    #[test]
    fn a_healed_cut_is_bit_identical() {
        let src = ramp(64);
        let mut whole = [0f32; 80];
        add_piece(&mut whole, 0, &src, &piece(0, 10, 64));
        let mut cut = [0f32; 80];
        add_piece(&mut cut, 0, &src, &piece(0, 10, 23));
        add_piece(&mut cut, 0, &src, &piece(23, 33, 41));
        assert_eq!(whole.map(f32::to_bits), cut.map(f32::to_bits));
    }

    #[test]
    fn fades_start_at_silence_and_reach_unity() {
        let src = [1f32; 64];
        let mut out = [0f32; 64];
        let p = Piece { fade_in: 16, fade_out: 16, ..piece(0, 0, 64) };
        add_piece(&mut out, 0, &src, &p);
        assert!(out[0] < 0.01 && out[63] < 0.01);
        assert_eq!(out[16], 1.0);
        assert_eq!(out[47], 1.0);
        for i in 1..16 {
            assert!(out[i] > out[i - 1]);
        }
    }

    #[test]
    fn an_equal_gain_crossfade_keeps_a_steady_level() {
        // Cosine out plus root-cosine in, on the same material, never dips (p. 23 rule 5).
        let src = [1f32; 64];
        let mut out = [0f32; 96];
        add_piece(&mut out, 0, &src, &Piece { fade_out: 32, ..piece(0, 0, 64) });
        add_piece(&mut out, 0, &src, &Piece { fade_in: 32, root_fade_in: true, ..piece(0, 32, 64) });
        for &x in &out[32..64] {
            assert!(x >= 0.99, "level dipped to {x}");
        }
    }

    #[test]
    fn writes_only_inside_the_window() {
        let src = [1f32; 64];
        let mut out = [0f32; 16];
        add_piece(&mut out, 100, &src, &piece(0, 90, 64));
        assert_eq!(out, [1f32; 16]);
        let mut none = [0f32; 16];
        add_piece(&mut none, 0, &src, &piece(0, 16, 8));
        assert_eq!(none, [0f32; 16]);
    }

    #[test]
    fn pan_is_equal_power_and_balance_is_unity_in_the_centre() {
        let (l, r) = pan_gains(0.0);
        assert!((l * l + r * r - 1.0).abs() < 1e-6);
        assert!(pan_gains(-1.0).1.abs() < 1e-7);
        let (bl, br) = balance_gains(0.0);
        assert_eq!((bl, br), (1.0, 1.0));
    }

    #[test]
    fn a_pan_lane_matches_a_fixed_pan_where_it_holds_and_moves_between_points() {
        let one = [1.0f32; 300];
        let (mut fl, mut fr) = ([0.0f32; 300], [0.0f32; 300]);
        add_channel(&mut fl, &mut fr, &one, &one, 0.5, pan_gains(-0.5));
        let (mut ll, mut lr) = ([0.0f32; 300], [0.0f32; 300]);
        // Held at −0.5 to sample 1100, then to +0.5 at 1200: the block starts at 1000.
        let pts = [0.0, -0.5, 1100.0, -0.5, 1200.0, 0.5];
        add_channel_pan_lane(&mut ll, &mut lr, &one, &one, 0.5, 1000.0, &pts, false);
        assert_eq!(&ll[..100], &fl[..100]);
        assert_eq!(&lr[..100], &fr[..100]);
        let (cl, cr) = pan_gains(0.0);
        assert!((ll[150] - 0.5 * cl).abs() < 1e-6 && (lr[150] - 0.5 * cr).abs() < 1e-6);
        let (el, er) = pan_gains(0.5);
        assert!((ll[250] - 0.5 * el).abs() < 1e-7 && (lr[250] - 0.5 * er).abs() < 1e-7);
    }

    #[test]
    fn a_click_is_the_same_wherever_the_block_starts() {
        let rate = 48_000.0;
        let mut whole = [0.0f32; 2_000];
        add_click(&mut whole, None, 100, true, rate);
        // The same click rendered in two blocks that split it.
        let (mut a, mut b) = ([0.0f32; 600], [0.0f32; 1_400]);
        add_click(&mut a, None, 100, true, rate);
        add_click(&mut b, None, 100 - 600, true, rate);
        assert_eq!(&whole[..600], &a[..]);
        assert_eq!(&whole[600..], &b[..]);
        assert_eq!(whole[99], 0.0);
        assert_eq!(whole[100 + 960], 0.0);
        assert!(whole[100..1_060].iter().any(|&v| v > 0.4));
    }
}
