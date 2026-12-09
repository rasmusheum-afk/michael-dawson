//! Delay (docs/spec/modules/delay.md; build prompt §13): a general delay, rendered on a clip or a
//! set. Each side's time is a whole number of samples (a tempo note is resolved against the tempo
//! map before the render). The feedback runs through a low cut and a high cut inside the loop, so
//! every repeat after the first loses a little more of each end; the first echo is the input
//! exactly, on the set sample. Mono sums the input to one line, Stereo runs one line per side, and
//! Ping-pong sends the mono sum left first and bounces each repeat to the other side.
//!
//! The wet and dry meet with equal power; Mix 0 returns the input bit-exact.

extern crate alloc;
use alloc::vec::Vec;

const PI: f64 = core::f64::consts::PI;
/// Ten minutes at 48 kHz, the clip plus its tail.
pub const MAX_SAMPLES: usize = 28_800_000;
/// The longest time, ms, and the strongest feedback.
pub const MAX_MS: f64 = 2_000.0;
pub const MAX_FEEDBACK: f64 = 0.9;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Mono,
    Stereo,
    PingPong,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    pub mode: Mode,
    /// Samples, each at least 1. Mono uses the left only.
    pub left: usize,
    pub right: usize,
    /// 0 to `MAX_FEEDBACK`.
    pub feedback: f64,
    /// Hz; 0 is off.
    pub low_cut: f64,
    pub high_cut: f64,
    /// 0 dry to 1 wet, equal power.
    pub mix: f64,
}

/// A one-pole high-pass and low-pass in series: the cuts in the loop.
#[derive(Clone, Copy)]
struct Cuts {
    hp: Option<f64>,
    lp: Option<f64>,
    hx: f64,
    hy: f64,
    ly: f64,
}

impl Cuts {
    fn new(p: &Params, rate: f64) -> Cuts {
        let nyq = rate * 0.5;
        let hp = (p.low_cut > 0.0 && p.low_cut < nyq).then(|| libm::exp(-2.0 * PI * p.low_cut / rate));
        let lp = (p.high_cut > 0.0 && p.high_cut < nyq).then(|| libm::exp(-2.0 * PI * p.high_cut / rate));
        Cuts { hp, lp, hx: 0.0, hy: 0.0, ly: 0.0 }
    }
    fn tick(&mut self, x: f64) -> f64 {
        let mut y = x;
        if let Some(a) = self.hp {
            // y[n] = a (y[n−1] + x[n] − x[n−1])
            let o = a * (self.hy + y - self.hx);
            self.hx = y;
            self.hy = o;
            y = o;
        }
        if let Some(a) = self.lp {
            self.ly = (1.0 - a) * y + a * self.ly;
            y = self.ly;
        }
        y
    }
}

/// Samples the repeats ring on after the input ends: the longest round trip times the repeats it
/// takes the feedback to fall 60 dB, plus one. The tail ends there, at −60 dB, without a fade
/// (like the other tailed modules; docs/spec/gaps.md).
pub fn tail(p: &Params) -> usize {
    // Mix 0 is the clip alone: no echoes to wait for.
    if p.mix == 0.0 {
        return 0;
    }
    let trip = match p.mode {
        Mode::Mono => p.left,
        Mode::Stereo => p.left.max(p.right),
        Mode::PingPong => p.left.max(p.right),
    };
    let k = if p.feedback <= 1e-6 { 0.0 } else { libm::ceil(libm::log(1e-3) / libm::log(p.feedback)) };
    trip * (k as usize + 1) + if p.mode == Mode::PingPong { p.right } else { 0 }
}

/// Render: `out_l` and `out_r` are `l.len() + tail(p)` long; the output is stereo except in Mono
/// on a mono input, where the right copies the left.
pub fn render(l: &[f32], r: Option<&[f32]>, rate: f64, p: &Params, out_l: &mut [f32], out_r: &mut [f32]) {
    let n = l.len();
    let total = out_l.len().min(out_r.len());
    let rr = r.unwrap_or(l);
    let dry = |x: &[f32], i: usize| if i < n { x[i] as f64 } else { 0.0 };
    if p.mix == 0.0 {
        for i in 0..total {
            out_l[i] = if i < n { l[i] } else { 0.0 };
            out_r[i] = if i < n { rr[i] } else { 0.0 };
        }
        return;
    }
    // Mix 1 is the wet alone, exactly (cos π/2 is not quite 0 in floating point).
    let (gd, gw) = if p.mix == 1.0 { (0.0, 1.0) } else { (libm::cos(p.mix * PI * 0.5), libm::sin(p.mix * PI * 0.5)) };
    let (dl, dr) = (p.left.max(1), p.right.max(1));
    // The echo lines as rings just long enough for the longest look back.
    let size = dl.max(dr) + 1;
    let mut el: Vec<f64> = alloc::vec![0.0; size];
    let mut er: Vec<f64> = alloc::vec![0.0; size];
    let back = |buf: &[f64], i: usize, d: usize| if i >= d { buf[(i - d) % size] } else { 0.0 };
    let (mut cl, mut cr) = (Cuts::new(p, rate), Cuts::new(p, rate));
    let mono = |i: usize| 0.5 * (dry(l, i) + dry(rr, i));
    for i in 0..total {
        let (a, b) = match p.mode {
            Mode::Mono => {
                let e = back_in(&mono, i, dl) + p.feedback * cl.tick(back(&el, i, dl));
                (e, e)
            }
            Mode::Stereo => (
                back_in(&|j| dry(l, j), i, dl) + p.feedback * cl.tick(back(&el, i, dl)),
                back_in(&|j| dry(rr, j), i, dr) + p.feedback * cr.tick(back(&er, i, dr)),
            ),
            // Left: the input's first echo and every repeat coming back from the right.
            Mode::PingPong => (back_in(&mono, i, dl) + p.feedback * cl.tick(back(&er, i, dl)), p.feedback * cr.tick(back(&el, i, dr))),
        };
        el[i % size] = a;
        er[i % size] = b;
        out_l[i] = (gd * dry(l, i) + gw * a) as f32;
        out_r[i] = (gd * dry(rr, i) + gw * b) as f32;
    }
}

fn back_in(x: &dyn Fn(usize) -> f64, i: usize, d: usize) -> f64 {
    if i >= d { x(i - d) } else { 0.0 }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec;

    const P: Params = Params { mode: Mode::Stereo, left: 480, right: 480, feedback: 0.5, low_cut: 0.0, high_cut: 0.0, mix: 1.0 };

    fn click(n: usize) -> std::vec::Vec<f32> {
        let mut x = vec![0f32; n];
        x[0] = 1.0;
        x
    }

    #[test]
    fn the_first_echo_lands_on_the_set_sample_and_each_repeat_decays_by_the_feedback() {
        for rate in [44_100.0, 48_000.0] {
            let d = (0.25 * rate) as usize;
            let p = Params { left: d, right: d, ..P };
            let x = click(100);
            let len = x.len() + tail(&p);
            let (mut l, mut r) = (vec![0f32; len], vec![0f32; len]);
            render(&x, None, rate, &p, &mut l, &mut r);
            // Mix 1: no dry; the echoes sit at d, 2d, 3d …, each half the last.
            assert_eq!(l[0], 0.0);
            for k in 1..6 {
                let want = libm::pow(0.5, (k - 1) as f64) as f32;
                assert_eq!(l[k * d], want, "repeat {k}");
                assert_eq!(l[k * d - 1], 0.0);
                assert_eq!(l[k * d + 1], 0.0);
            }
            assert_eq!(l, r);
            // The tail holds every repeat down to −60 dB.
            assert!(l[len - d..].iter().all(|v| v.abs() < 1e-3));
        }
    }

    #[test]
    fn ping_pong_alternates_sides_and_mono_is_the_same_on_both() {
        let p = Params { mode: Mode::PingPong, left: 300, right: 300, ..P };
        let x = click(10);
        let len = x.len() + tail(&p);
        let (mut l, mut r) = (vec![0f32; len], vec![0f32; len]);
        render(&x, Some(&x), 48_000.0, &p, &mut l, &mut r);
        assert_eq!((l[300], r[300]), (1.0, 0.0));
        assert_eq!((l[600], r[600]), (0.0, 0.5));
        assert_eq!((l[900], r[900]), (0.25, 0.0));
        let m = Params { mode: Mode::Mono, ..p };
        let len = x.len() + tail(&m);
        let (mut l, mut r) = (vec![0f32; len], vec![0f32; len]);
        render(&x, Some(&x), 48_000.0, &m, &mut l, &mut r);
        assert_eq!(l, r);
    }

    #[test]
    fn mix_zero_is_the_input_and_renders_are_bit_identical() {
        let x: std::vec::Vec<f32> = (0..4_000).map(|i| libm::sin(i as f64 * 0.01) as f32 * 0.5).collect();
        let p = Params { mix: 0.0, ..P };
        let len = x.len() + tail(&p);
        let (mut l, mut r) = (vec![0f32; len], vec![0f32; len]);
        render(&x, None, 48_000.0, &p, &mut l, &mut r);
        assert_eq!(&l[..x.len()], &x[..]);
        assert!(l[x.len()..].iter().all(|v| *v == 0.0));
        let q = Params { low_cut: 200.0, high_cut: 6_000.0, mix: 0.4, ..P };
        let len = x.len() + tail(&q);
        let (mut a, mut b) = (vec![0f32; len], vec![0f32; len]);
        let (mut a2, mut b2) = (vec![0f32; len], vec![0f32; len]);
        render(&x, None, 48_000.0, &q, &mut a, &mut b);
        render(&x, None, 48_000.0, &q, &mut a2, &mut b2);
        assert_eq!(a, a2);
        assert_eq!(b, b2);
    }

    #[test]
    fn the_cuts_darken_and_thin_each_repeat_but_not_the_first() {
        let rate = 48_000.0;
        let d = 4_800;
        let x: std::vec::Vec<f32> = (0..2_000).map(|i| if i % 2 == 0 { 0.3 } else { -0.3 }).collect();
        let p = Params { left: d, right: d, high_cut: 2_000.0, ..P };
        let len = x.len() + tail(&p);
        let (mut l, mut r) = (vec![0f32; len], vec![0f32; len]);
        render(&x, None, rate, &p, &mut l, &mut r);
        // A tone at Nyquist: the first echo is whole, the second nearly gone.
        let e = |a: usize| l[a + 500..a + 1_500].iter().map(|v| (*v as f64).abs()).sum::<f64>();
        assert!((e(d) - 300.0).abs() < 1.0, "{}", e(d));
        assert!(e(2 * d) < 0.15 * 0.5 * 300.0, "{}", e(2 * d));
    }
}
