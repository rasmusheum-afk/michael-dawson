//! The Quad Reverb (draft pp. 63–67; design chat pp. 55–63, where the owner rated the demo
//! "10/10 ... the finished product"; demo `reference/demos/quad-reverb.html`). Four engines in
//! the four corners of a blend field: Room (early reflections, top left), Hall (late tail, top
//! right), Plate or Spring (bottom left) and Space (captured spaces, bottom right). The puck's
//! place sets each engine's weight, equal-power and normalised, so the whole never changes level.
//!
//! As in the demo, every engine is an impulse response: Room from image-source geometry with
//! windowed-sinc taps whose top falls with each bounce; Plate and Spring and the Space library as
//! noise with a prescribed spectrogram (time-frequency synthesis); Hall from the built Hall's
//! feedback delay network fed one impulse. Each response is made unit energy, weighted by the
//! puck, summed, and the mono sum of the input is convolved with the stereo result (FFT,
//! overlap-add, 64-bit). Size and Tone are the demo's macros over all four. Pre-delay runs from
//! −200 to +500 ms: a negative one moves the reverb ahead of the note (the render is offline).
//! Window sizes the demo states at 48 kHz are rescaled to the project's rate (engine rule 1).
#![allow(clippy::too_many_arguments, clippy::needless_range_loop)]
extern crate alloc;
use crate::noise::Fft;
use crate::reverb::{self, Hall};
use alloc::vec;
use alloc::vec::Vec;
use core::f64::consts::PI;
use dsp_core::signal::Rng;

const TAU: f64 = 2.0 * PI;
pub const ENGINES: usize = 4;
pub const ROOM: usize = 0;
pub const HALL: usize = 1;
pub const PLATE: usize = 2;
pub const SPACE: usize = 3;
/// The longest response any engine makes, and so the longest tail (p. 67: up to 20 s).
pub const MAX_IR_S: f64 = 20.0;
pub const MIN_PREDELAY_MS: f64 = -200.0;
pub const MAX_PREDELAY_MS: f64 = 500.0;

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if !(v >= lo) { lo } else if v > hi { hi } else { v }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Room {
    /// 0 to 1: 5 to 40 m wide.
    pub size: f64,
    /// Wall absorption, 0 (bright, live) to 100 (dead).
    pub absorb: f64,
    /// Stereo spread of the reflections, 0 to 100.
    pub spread: f64,
    /// Source and listener in the plan, 0 to 1 of the width and the depth.
    pub sx: f64,
    pub sy: f64,
    pub lx: f64,
    pub ly: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Plate {
    pub spring: bool,
    /// 0.3 to 8 s.
    pub decay_s: f64,
    /// Damping tilt, −1 (dark) to 1 (bright).
    pub tone: f64,
    /// How much dispersion smears the attack, 0 to 1.
    pub splash: f64,
    /// Comb colour from the drive and pickup points, 0 to 1.
    pub colour: f64,
    pub dx: f64,
    pub dy: f64,
    pub px: f64,
    pub py: f64,
}

/// The demo's stock spaces.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Lib {
    Stairwell,
    Church,
    Tunnel,
    Tiled,
    Cave,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Space {
    pub lib: Lib,
    /// Time scale, 0.5 to 2 (0.4 to 3 with Size).
    pub stretch: f64,
    /// Spectral tilt, −1 to 1.
    pub tone: f64,
    /// From the natural envelope (0) to reversed (1): the tail builds up before the note.
    pub swell: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Quad {
    pub room: Room,
    /// Decay and Density; its pre-delay and mix are the Quad's own.
    pub hall: Hall,
    pub plate: Plate,
    pub space: Space,
    /// The puck: x from Room and Plate (0) to Hall and Space (1), y from Room and Hall (0) to
    /// Plate and Space (1).
    pub x: f64,
    pub y: f64,
    pub mute: [bool; ENGINES],
    pub solo: [bool; ENGINES],
    /// The Size and Tone macros, −1 to 1.
    pub size: f64,
    pub tone: f64,
    pub predelay_ms: f64,
    /// 0 dry to 1 wet, equal-power.
    pub mix: f64,
    pub seed: u64,
}

/// Each engine's weight from the puck: equal-power and normalised (p. 59: unity each at the
/// centre is 0.5 each here, so the four powers sum to one; +6 dB at a corner).
pub fn weights(q: &Quad) -> [f64; ENGINES] {
    let (x, y) = (clamp(q.x, 0.0, 1.0), clamp(q.y, 0.0, 1.0));
    let w = [libm::sqrt((1.0 - x) * (1.0 - y)), libm::sqrt(x * (1.0 - y)), libm::sqrt((1.0 - x) * y), libm::sqrt(x * y)];
    let any = q.solo.iter().any(|s| *s);
    let mut out = [0.0; ENGINES];
    for e in 0..ENGINES {
        out[e] = if q.mute[e] || (any && !q.solo[e]) { 0.0 } else { w[e] };
    }
    out
}

fn randn(r: &mut Rng) -> f64 {
    let mut u = 0.0;
    while u == 0.0 {
        u = 0.5 + 0.5 * r.next_f64();
    }
    let v = 0.5 + 0.5 * r.next_f64();
    libm::sqrt(-2.0 * libm::log(u)) * libm::cos(TAU * v)
}

fn uniform(r: &mut Rng) -> f64 {
    0.5 + 0.5 * r.next_f64()
}

fn unit(a: &mut [f64]) {
    let e: f64 = a.iter().map(|v| v * v).sum();
    if e > 0.0 {
        let g = 1.0 / libm::sqrt(e);
        for v in a.iter_mut() {
            *v *= g;
        }
    }
}

fn end_fade(l: &mut [f64], r: &mut [f64], rate: f64, sec: f64) {
    let n = l.len().min(libm::round(sec * rate) as usize);
    let len = l.len();
    for i in 0..n {
        let u = i as f64 / n as f64;
        let g = 0.5 + 0.5 * libm::cos(PI * u);
        let j = len - n + i;
        l[j] *= g;
        if j < r.len() {
            r[j] *= g;
        }
    }
}

/// The demo's window of 1024 at 48 kHz, as the nearest power of two at this rate.
pub(crate) fn win_len(base: usize, rate: f64) -> usize {
    let want = base as f64 * rate / 48_000.0;
    let mut n = 64;
    while (n as f64) < want / 1.414 {
        n <<= 1;
    }
    n
}

/// Noise with a prescribed spectrogram: `mag(f, tau, k)` per bin and frame, random phases,
/// Hann-windowed overlap-add at a quarter hop.
fn tf_synth(len: usize, rate: f64, seed: u64, mut mag: impl FnMut(f64, f64, usize) -> f64) -> Vec<f64> {
    let nw = win_len(1024, rate);
    let hop = nw / 4;
    let half = nw / 2;
    let mut r = Rng::new(seed);
    let fft = Fft::new(nw);
    let win: Vec<f64> = (0..nw).map(|i| 0.5 - 0.5 * libm::cos(TAU * i as f64 / nw as f64)).collect();
    let mut out = vec![0.0; len];
    let (mut re, mut im) = (vec![0.0; nw], vec![0.0; nw]);
    let frames = len / hop + 2;
    for m in 0..frames {
        let tau = (m * hop) as f64 / rate;
        re.iter_mut().for_each(|v| *v = 0.0);
        im.iter_mut().for_each(|v| *v = 0.0);
        for k in 1..half {
            let a = mag(k as f64 * rate / nw as f64, tau, k * 1024 / nw);
            let ph = TAU * uniform(&mut r);
            if !(a > 0.0) {
                continue;
            }
            let (c, s) = (a * libm::cos(ph), a * libm::sin(ph));
            re[k] = c;
            im[k] = s;
            re[nw - k] = c;
            im[nw - k] = -s;
        }
        fft.run(&mut re, &mut im, true);
        let base = (m * hop) as i64 - half as i64;
        for i in 0..nw {
            let j = base + i as i64;
            if j >= 0 && (j as usize) < len {
                out[j as usize] += re[i] * win[i];
            }
        }
    }
    out
}

/// A stereo response, `lead` samples of it before the note (Space's swell).
pub struct Ir {
    pub l: Vec<f64>,
    pub r: Vec<f64>,
    pub lead: usize,
}

/// Room: image-source early reflections in a shoebox, each tap a windowed sinc whose top falls
/// with its order, panned by arrival at two ears (the demo's genRoom).
fn room_ir(q: &Quad, rate: f64) -> Ir {
    let p = q.room;
    let rs = clamp(p.size + 0.22 * q.size, 0.0, 1.0);
    let w = 5.0 + 35.0 * rs;
    let d = w * 0.68;
    let h = 3.0 + 9.0 * rs;
    let (sx, sy, lx, ly) = (clamp(p.sx, 0.0, 1.0) * w, clamp(p.sy, 0.0, 1.0) * d, clamp(p.lx, 0.0, 1.0) * w, clamp(p.ly, 0.0, 1.0) * d);
    let surf = clamp(p.absorb - 25.0 * q.tone, 0.0, 100.0);
    let order: i64 = 5;
    let (c, sz, lz) = (343.0, 1.5, 1.6);
    let sp = clamp(p.spread, 0.0, 100.0) / 100.0 * 0.5;
    let beta = 0.96 - 0.5 * surf / 100.0;
    let kap = 0.985 - 0.12 * surf / 100.0;
    let mm = order + 1;
    let axis = |len: f64, s0: f64| {
        let mut a: Vec<(f64, i64)> = Vec::new();
        for m in -mm..=mm {
            for qq in 0..2 {
                let n = (2 * m - qq).abs();
                if n > order {
                    continue;
                }
                a.push((2.0 * m as f64 * len + if qq == 1 { -s0 } else { s0 }, n));
            }
        }
        a
    };
    let (xs, ys, zs) = (axis(w, sx), axis(d, sy), axis(h, sz));
    let el = [lx - sp / 2.0, ly, lz];
    let er = [lx + sp / 2.0, ly, lz];
    let dist = |a: [f64; 3], b: [f64; 3]| libm::sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) + (a[2] - b[2]) * (a[2] - b[2]));
    let dir_l = dist([sx, sy, sz], el);
    let dir_r = dist([sx, sy, sz], er);
    let mut taps: Vec<(f64, f64, f64, f64, i64)> = Vec::new();
    let mut max_t: f64 = 0.0;
    for a in &xs {
        for b in &ys {
            if a.1 + b.1 > order {
                continue;
            }
            for z in &zs {
                let n = a.1 + b.1 + z.1;
                if n == 0 || n > order {
                    continue;
                }
                let dl = dist([a.0, b.0, z.0], el);
                let dr = dist([a.0, b.0, z.0], er);
                let g = libm::pow(beta, n as f64);
                let tl = libm::fmax(0.0, (dl - dir_l) / c * rate);
                let tr = libm::fmax(0.0, (dr - dir_r) / c * rate);
                taps.push((tl, tr, g * dir_l / libm::fmax(dl, 0.4), g * dir_r / libm::fmax(dr, 0.4), n));
                max_t = libm::fmax(max_t, libm::fmax(tl, tr));
            }
        }
    }
    let len = max_t as usize + 64;
    let mut l = vec![0.0; len];
    let mut r = vec![0.0; len];
    const K: i64 = 16;
    let put = |a: &mut [f64], pos: f64, amp: f64, fc: f64| {
        let i0 = libm::floor(pos);
        let fr = pos - i0;
        let wc = 2.0 * fc / rate;
        let mut ks = [0.0; 2 * K as usize];
        let mut norm = 0.0;
        for k in -K + 1..=K {
            let x = k as f64 - fr;
            let v = (if x == 0.0 { wc } else { libm::sin(PI * wc * x) / (PI * x) }) * (0.5 + 0.5 * libm::cos(PI * x / (K + 1) as f64));
            ks[(k + K - 1) as usize] = v;
            norm += v;
        }
        if !(norm > 0.0) {
            return;
        }
        for k in -K + 1..=K {
            let j = i0 as i64 + k;
            if j >= 0 && (j as usize) < a.len() {
                a[j as usize] += amp * ks[(k + K - 1) as usize] / norm;
            }
        }
    };
    for &(tl, tr, gl, gr, n) in &taps {
        let fc = libm::fmin(libm::fmax(1_800.0, 18_000.0 * libm::pow(kap, n as f64)), 0.45 * rate);
        put(&mut l, tl, gl, fc);
        put(&mut r, tr, gr, fc);
    }
    unit(&mut l);
    unit(&mut r);
    Ir { l, r, lead: 0 }
}

/// Hall: the built Hall's network, fed one impulse, wet only.
fn hall_ir(q: &Quad, rate: f64) -> Ir {
    let h = Hall { decay_s: clamp(q.hall.decay_s * libm::pow(2.0, q.size), reverb::MIN_DECAY_S, reverb::MAX_DECAY_S), density: q.hall.density, predelay_ms: 0.0, mix: 1.0, seed: q.hall.seed };
    let n = 1 + reverb::tail_len(&h, rate);
    let imp = [1.0f32];
    let mut l = vec![0f32; n];
    let mut r = vec![0f32; n];
    reverb::render(&h, rate, &imp, None, &mut l, Some(&mut r));
    let mut l: Vec<f64> = l.iter().map(|v| *v as f64).collect();
    let mut r: Vec<f64> = r.iter().map(|v| *v as f64).collect();
    unit(&mut l);
    unit(&mut r);
    Ir { l, r, lead: 0 }
}

/// Plate (or Spring): the demo's spectrogram model, one noise field per side.
fn plate_ir(q: &Quad, rate: f64) -> Ir {
    let p = q.plate;
    let t = clamp(p.decay_s * libm::pow(2.0, 0.8 * q.size), 0.3, 8.0);
    let tone = clamp(p.tone + 0.5 * q.tone, -1.0, 1.0);
    let len = libm::round(libm::fmin(10.0, t * 1.25 + 0.1) * rate) as usize;
    let slope = 0.28 - 0.4 * tone;
    let dist = libm::sqrt((p.dx - p.px) * (p.dx - p.px) + (p.dy - p.py) * (p.dy - p.py));
    let delta = (0.2 + 2.5 * dist) * 1e-3;
    let col = clamp(p.colour, 0.0, 1.0);
    let splash = clamp(p.splash, 0.0, 1.0);
    let seed = q.seed.wrapping_mul(4).wrapping_add(3);
    let side = |s: u64| {
        let mut jr = Rng::new(seed.wrapping_mul(2).wrapping_add(11 + s));
        let jit: Vec<f64> = (0..512).map(|_| libm::pow(10.0, randn(&mut jr) * 4.0 / 20.0)).collect();
        tf_synth(len, rate, seed.wrapping_mul(2).wrapping_add(1 + s), |f, tau, k| {
            let mut amp = 1.0 / libm::sqrt(1.0 + libm::pow(180.0 / f, 4.0)) / libm::sqrt(1.0 + libm::pow(f / 17_000.0, 6.0));
            amp *= libm::fmin(8.0, libm::pow(f / 3_000.0, 0.45 * tone)) * (1.0 + 0.5 * col * libm::cos(TAU * f * delta + 1.3)) * jit[k.min(511)];
            if p.spring {
                let tr = 0.043;
                let rho = libm::pow(10.0, -3.0 * tr / t);
                let g = 0.028 * libm::pow(clamp(1.0 - f / 4_500.0, 0.0, 1.0), 1.5);
                let mut env = 0.15 * libm::exp(-6.9078 * tau / t);
                let q0 = libm::floor((tau - g) / tr) as i64;
                for qq in q0 - 1..=q0 + 1 {
                    if qq < 0 {
                        continue;
                    }
                    let d = (tau - g - qq as f64 * tr) / 0.007;
                    env += libm::pow(rho, qq as f64) * libm::exp(-d * d);
                }
                return amp * env;
            }
            let d = splash * 0.04 / libm::sqrt(libm::fmax(f, 60.0) / 1_000.0);
            let tt = tau - d;
            if tt < 0.0 {
                return 0.0;
            }
            let tf = libm::fmax(0.05, t * libm::exp(-slope * libm::log(libm::fmax(f, 100.0) / 1_000.0)));
            amp * libm::fmin(1.0, tt / 0.004) * libm::exp(-6.9078 * tt / tf)
        })
    };
    let mut l = side(0);
    let mut r = side(1);
    end_fade(&mut l, &mut r, rate, 0.08);
    unit(&mut l);
    unit(&mut r);
    Ir { l, r, lead: 0 }
}

struct LibSpace {
    t: f64,
    slope: f64,
    pre: f64,
    build: f64,
    ds: f64,
    ne: i64,
    ea: f64,
    fl: f64,
    fh: f64,
    name_len: u64,
}

fn lib_space(l: Lib) -> LibSpace {
    match l {
        Lib::Stairwell => LibSpace { t: 4.2, slope: 0.18, pre: 0.012, build: 0.02, ds: 0.037, ne: 24, ea: 0.55, fl: 160.0, fh: 14_000.0, name_len: 9 },
        Lib::Church => LibSpace { t: 7.0, slope: 0.5, pre: 0.045, build: 0.14, ds: 0.0, ne: 0, ea: 0.0, fl: 90.0, fh: 9_000.0, name_len: 6 },
        Lib::Tunnel => LibSpace { t: 3.3, slope: 0.28, pre: 0.02, build: 0.03, ds: 0.11, ne: 14, ea: 0.7, fl: 60.0, fh: 11_000.0, name_len: 6 },
        Lib::Tiled => LibSpace { t: 1.7, slope: 0.0, pre: 0.005, build: 0.004, ds: 0.0, ne: 0, ea: 0.0, fl: 200.0, fh: 18_000.0, name_len: 5 },
        Lib::Cave => LibSpace { t: 9.0, slope: 0.75, pre: 0.08, build: 0.22, ds: 0.21, ne: 9, ea: 0.35, fl: 70.0, fh: 6_000.0, name_len: 4 },
    }
}

/// Stretch a response in time without changing its pitch: frame magnitudes read at 1 / s,
/// fresh phases (the demo's stretchTF).
fn stretch_tf(x: &[f64], s: f64, rate: f64, seed: u64) -> Vec<f64> {
    let nw = win_len(2048, rate);
    if x.len() < 2 * nw {
        return x.to_vec();
    }
    let hop = nw / 4;
    let half = nw / 2;
    let fft = Fft::new(nw);
    let win: Vec<f64> = (0..nw).map(|i| libm::sqrt(0.5 - 0.5 * libm::cos(TAU * i as f64 / nw as f64))).collect();
    let f = x.len() / hop + 2;
    let mut mags = vec![0.0; f * (half + 1)];
    let (mut re, mut im) = (vec![0.0; nw], vec![0.0; nw]);
    for m in 0..f {
        let base = (m * hop) as i64 - half as i64;
        for i in 0..nw {
            let j = base + i as i64;
            re[i] = if j >= 0 && (j as usize) < x.len() { x[j as usize] * win[i] } else { 0.0 };
            im[i] = 0.0;
        }
        fft.run(&mut re, &mut im, false);
        for k in 0..=half {
            mags[m * (half + 1) + k] = libm::sqrt(re[k] * re[k] + im[k] * im[k]);
        }
    }
    let out_len = libm::round(x.len() as f64 * s) as usize;
    let fo = out_len / hop + 2;
    let mut out = vec![0.0; out_len];
    let mut r = Rng::new(seed);
    for m in 0..fo {
        let p = m as f64 / s;
        let i0 = (libm::floor(p) as usize).min(f - 1);
        let i1 = (i0 + 1).min(f - 1);
        let fr = p - libm::floor(p);
        for k in 0..=half {
            let a = mags[i0 * (half + 1) + k] * (1.0 - fr) + mags[i1 * (half + 1) + k] * fr;
            let ph = if k == 0 || k == half { 0.0 } else { TAU * uniform(&mut r) };
            re[k] = a * libm::cos(ph);
            im[k] = a * libm::sin(ph);
            if k > 0 && k < half {
                re[nw - k] = re[k];
                im[nw - k] = -im[k];
            }
        }
        fft.run(&mut re, &mut im, true);
        let base = (m * hop) as i64 - half as i64;
        for i in 0..nw {
            let j = base + i as i64;
            if j >= 0 && (j as usize) < out_len {
                out[j as usize] += re[i] * win[i] * 0.5;
            }
        }
    }
    out
}

/// A spectral tilt of ±4.5 dB per octave around 1 kHz at ±1 (the demo's tilt).
fn tilt(x: &mut Vec<f64>, tone: f64, rate: f64) {
    if libm::fabs(tone) < 0.02 {
        return;
    }
    let mut nf = 1;
    while nf < x.len() {
        nf <<= 1;
    }
    let fft = Fft::new(nf);
    let mut re = vec![0.0; nf];
    let mut im = vec![0.0; nf];
    re[..x.len()].copy_from_slice(x);
    fft.run(&mut re, &mut im, false);
    for k in 0..=nf / 2 {
        let f = libm::fmax(k as f64 * rate / nf as f64, 20.0);
        let g = libm::pow(10.0, clamp(tone * 4.5 * libm::log2(f / 1_000.0), -24.0, 24.0) / 20.0);
        re[k] *= g;
        im[k] *= g;
        if k > 0 && k < nf / 2 {
            re[nf - k] *= g;
            im[nf - k] *= g;
        }
    }
    fft.run(&mut re, &mut im, true);
    let n = x.len();
    x.copy_from_slice(&re[..n]);
}

/// Space: a stock space, stretched, tilted and swelled.
fn space_ir(q: &Quad, rate: f64) -> Ir {
    let p = q.space;
    let sp = lib_space(p.lib);
    let len = libm::round(libm::fmin(12.0, sp.t * 1.15) * rate) as usize;
    let mut ch: Vec<Vec<f64>> = Vec::new();
    for c in 0..2u64 {
        let seed = 101 + c * 17 + sp.name_len;
        let mut jr = Rng::new(seed);
        let jit: Vec<f64> = (0..512).map(|_| libm::pow(10.0, randn(&mut jr) * 3.0 / 20.0)).collect();
        ch.push(tf_synth(len, rate, seed * 3, |f, tau, k| {
            let t = tau - sp.pre;
            if t < 0.0 {
                return 0.0;
            }
            let a = jit[k.min(511)] / libm::sqrt(1.0 + libm::pow(sp.fl / f, 4.0)) / libm::sqrt(1.0 + libm::pow(f / sp.fh, 4.0));
            let tf = libm::fmax(0.08, sp.t * libm::exp(-sp.slope * libm::log(libm::fmax(f, 80.0) / 1_000.0)));
            let mut env = libm::exp(-6.9078 * t / tf) * libm::fmin(1.0, t / sp.build + 0.02);
            if sp.ne > 0 {
                let k0 = libm::round(t / sp.ds) as i64;
                for qq in k0 - 1..=k0 + 1 {
                    if qq < 1 || qq > sp.ne {
                        continue;
                    }
                    let d = (t - qq as f64 * sp.ds) / 0.006;
                    env += sp.ea * libm::exp(-6.9078 * qq as f64 * sp.ds / tf) * libm::exp(-d * d);
                }
            }
            a * env
        }));
    }
    let mut r = ch.pop().unwrap_or_default();
    let mut l = ch.pop().unwrap_or_default();
    end_fade(&mut l, &mut r, rate, 0.1);
    let stretch = clamp(p.stretch * libm::pow(2.0, 0.8 * q.size), 0.4, 3.0);
    if libm::fabs(stretch - 1.0) > 0.02 {
        l = stretch_tf(&l, stretch, rate, q.seed.wrapping_add(5));
        r = stretch_tf(&r, stretch, rate, q.seed.wrapping_add(6));
    }
    let cap = libm::round(MAX_IR_S * rate) as usize;
    l.truncate(cap);
    r.truncate(cap);
    let tone = clamp(p.tone + 0.5 * q.tone, -1.0, 1.0);
    tilt(&mut l, tone, rate);
    tilt(&mut r, tone, rate);
    let swell = clamp(p.swell, 0.0, 1.0);
    let mut lead = 0;
    if swell > 0.01 {
        lead = l.len().min(libm::round(2.5 * rate) as usize);
        let ph = swell * PI / 2.0;
        let (cn, sn) = (libm::cos(ph), libm::sin(ph));
        let mut ol = vec![0.0; lead + l.len()];
        let mut or = vec![0.0; lead + r.len()];
        for i in 0..l.len() {
            ol[lead + i] = cn * l[i];
            or[lead + i] = cn * r[i];
        }
        for i in 0..lead {
            ol[i] += sn * l[lead - 1 - i];
            or[i] += sn * r[lead - 1 - i];
        }
        l = ol;
        r = or;
    }
    end_fade(&mut l, &mut r, rate, 0.05);
    unit(&mut l);
    unit(&mut r);
    Ir { l, r, lead }
}

/// The four responses blended by the puck into one stereo response.
pub fn blend(q: &Quad, rate: f64) -> Ir {
    let w = weights(q);
    let mut irs: Vec<Option<Ir>> = Vec::new();
    for e in 0..ENGINES {
        irs.push(if w[e] <= 1e-6 {
            None
        } else {
            Some(match e {
                ROOM => room_ir(q, rate),
                HALL => hall_ir(q, rate),
                PLATE => plate_ir(q, rate),
                _ => space_ir(q, rate),
            })
        });
    }
    let lead = irs.iter().flatten().map(|i| i.lead).max().unwrap_or(0);
    let len = irs.iter().flatten().map(|i| lead - i.lead + i.l.len().max(i.r.len())).max().unwrap_or(1).min(libm::round(MAX_IR_S * rate) as usize + lead);
    let mut l = vec![0.0; len.max(1)];
    let mut r = vec![0.0; len.max(1)];
    for (e, ir) in irs.iter().enumerate() {
        let Some(ir) = ir else { continue };
        let off = lead - ir.lead;
        for (i, v) in ir.l.iter().enumerate() {
            if off + i < l.len() {
                l[off + i] += w[e] * v;
            }
        }
        for (i, v) in ir.r.iter().enumerate() {
            if off + i < r.len() {
                r[off + i] += w[e] * v;
            }
        }
    }
    Ir { l, r, lead }
}

/// How many numbers `from_params` reads.
pub const PARAMS: usize = 36;

/// The settings from a flat list, in this order: Room size, absorb, spread, sx, sy, lx, ly;
/// Hall decay, density; Plate spring (0 or 1), decay, tone, splash, colour, dx, dy, px, py;
/// Space library (0 Stairwell to 4 Cave), stretch, tone, swell; puck x, y; mute ×4; solo ×4;
/// Size, Tone, pre-delay, mix. None when the list is short or holds a number that is not finite.
pub fn from_params(p: &[f64], seed: u64) -> Option<Quad> {
    if p.len() < PARAMS || p[..PARAMS].iter().any(|v| !v.is_finite()) {
        return None;
    }
    let lib = match p[18] as i64 {
        0 => Lib::Stairwell,
        1 => Lib::Church,
        2 => Lib::Tunnel,
        3 => Lib::Tiled,
        4 => Lib::Cave,
        _ => return None,
    };
    let flag = |v: f64| v >= 0.5;
    Some(clamped(&Quad {
        room: Room { size: p[0], absorb: p[1], spread: p[2], sx: p[3], sy: p[4], lx: p[5], ly: p[6] },
        hall: Hall { decay_s: p[7], density: p[8], predelay_ms: 0.0, mix: 1.0, seed },
        plate: Plate { spring: flag(p[9]), decay_s: p[10], tone: p[11], splash: p[12], colour: p[13], dx: p[14], dy: p[15], px: p[16], py: p[17] },
        space: Space { lib, stretch: p[19], tone: p[20], swell: p[21] },
        x: p[22],
        y: p[23],
        mute: [flag(p[24]), flag(p[25]), flag(p[26]), flag(p[27])],
        solo: [flag(p[28]), flag(p[29]), flag(p[30]), flag(p[31])],
        size: p[32],
        tone: p[33],
        predelay_ms: p[34],
        mix: p[35],
        seed,
    }))
}

/// The settings held to their ranges.
pub fn clamped(q: &Quad) -> Quad {
    let mut c = *q;
    c.hall = q.hall.clamped();
    c.size = clamp(q.size, -1.0, 1.0);
    c.tone = clamp(q.tone, -1.0, 1.0);
    c.predelay_ms = clamp(q.predelay_ms, MIN_PREDELAY_MS, MAX_PREDELAY_MS);
    c.mix = clamp(q.mix, 0.0, 1.0);
    c.x = clamp(q.x, 0.0, 1.0);
    c.y = clamp(q.y, 0.0, 1.0);
    c.room = Room { size: clamp(q.room.size, 0.0, 1.0), absorb: clamp(q.room.absorb, 0.0, 100.0), spread: clamp(q.room.spread, 0.0, 100.0), ..q.room };
    c.plate = Plate { decay_s: clamp(q.plate.decay_s, 0.3, 8.0), tone: clamp(q.plate.tone, -1.0, 1.0), ..q.plate };
    c.space = Space { stretch: clamp(q.space.stretch, 0.5, 2.0), tone: clamp(q.space.tone, -1.0, 1.0), swell: clamp(q.space.swell, 0.0, 1.0), ..q.space };
    c
}

/// Samples the reverb adds after its input at these settings (the response and a positive
/// pre-delay, less the swell's lead).
pub fn tail_len(q: &Quad, rate: f64) -> usize {
    prepare(q, rate).tail
}

/// The blended response made once, so its tail can be asked for before the render without
/// building it twice.
pub struct Prepared {
    q: Quad,
    rate: f64,
    ir: Ir,
    pub tail: usize,
}

pub fn prepare(q: &Quad, rate: f64) -> Prepared {
    let q = clamped(q);
    let ir = blend(&q, rate);
    let tail = tail_of(&ir, &q, rate);
    Prepared { q, rate, ir, tail }
}

fn tail_of(ir: &Ir, q: &Quad, rate: f64) -> usize {
    let pd = libm::round(q.predelay_ms / 1000.0 * rate) as i64 - ir.lead as i64;
    (ir.l.len() as i64 + pd).max(0) as usize
}

/// Render `in` (mono, or left and right; the reverb hears their mono sum) into `out`, which must
/// be the input plus `tail_len` long. Returns false and writes nothing when the lengths do not fit.
pub fn render(q: &Quad, rate: f64, in_l: &[f32], in_r: Option<&[f32]>, out_l: &mut [f32], out_r: Option<&mut [f32]>) -> bool {
    render_prepared(&prepare(q, rate), in_l, in_r, out_l, out_r)
}

/// `render` with a response already made.
pub fn render_prepared(p: &Prepared, in_l: &[f32], in_r: Option<&[f32]>, out_l: &mut [f32], out_r: Option<&mut [f32]>) -> bool {
    let (q, rate, ir) = (p.q, p.rate, &p.ir);
    let n_in = in_l.len();
    let n = n_in + p.tail;
    if out_l.len() != n || in_r.map_or(false, |r| r.len() != n_in) || out_r.as_ref().map_or(false, |r| r.len() != n) {
        return false;
    }
    // A sample that is not a number is heard as silence: through the FFT it would spoil the
    // whole block's wet signal.
    let finite = |v: f32| if v.is_finite() { v as f64 } else { 0.0 };
    let mono: Vec<f64> = (0..n_in).map(|i| match in_r {
        Some(r) => 0.5 * (finite(in_l[i]) + finite(r[i])),
        None => finite(in_l[i]),
    }).collect();
    // The wet lands `shift` samples after the note: pre-delay less the swell's lead.
    let shift = libm::round(q.predelay_ms / 1000.0 * rate) as i64 - ir.lead as i64;
    let (wl, wr) = convolve(&mono, &ir.l, &ir.r);
    let a = q.mix * PI / 2.0;
    let (dg, wg) = (libm::cos(a), libm::sin(a));
    let mut out_r = out_r;
    for i in 0..n {
        let j = i as i64 - shift;
        let (yl, yr) = if j >= 0 && (j as usize) < wl.len() { (wl[j as usize], wr[j as usize]) } else { (0.0, 0.0) };
        let xl = if i < n_in { in_l[i] as f64 } else { 0.0 };
        let xr = if i < n_in { in_r.map_or(xl, |r| r[i] as f64) } else { 0.0 };
        out_l[i] = (dg * xl + wg * yl) as f32;
        if let Some(o) = out_r.as_deref_mut() {
            o[i] = (dg * xr + wg * yr) as f32;
        }
    }
    true
}

/// Convolve a mono signal with a stereo response: overlap-add with one FFT per block (the
/// response's two sides packed as real and imaginary, as in the demo).
pub fn convolve(x: &[f64], hl: &[f64], hr: &[f64]) -> (Vec<f64>, Vec<f64>) {
    let lh = hl.len().max(hr.len()).max(1);
    let total = x.len() + lh - 1;
    let mut b = 8192;
    while b < lh {
        b <<= 1;
    }
    let nf = 2 * b;
    let fft = Fft::new(nf);
    let (mut zr, mut zi) = (vec![0.0; nf], vec![0.0; nf]);
    zr[..hl.len()].copy_from_slice(hl);
    zi[..hr.len()].copy_from_slice(hr);
    fft.run(&mut zr, &mut zi, false);
    // The two sides' spectra are unpacked bin by bin as they are used, so only the packed one is
    // held (half the memory of holding both).
    let mut yl = vec![0.0; total];
    let mut yr = vec![0.0; total];
    let (mut re, mut im) = (vec![0.0; nf], vec![0.0; nf]);
    let mut at = 0;
    while at < x.len() {
        let m = b.min(x.len() - at);
        re.iter_mut().for_each(|v| *v = 0.0);
        im.iter_mut().for_each(|v| *v = 0.0);
        re[..m].copy_from_slice(&x[at..at + m]);
        fft.run(&mut re, &mut im, false);
        // Y = X·HL + i·X·HR: the inverse's real part is the left, its imaginary the right.
        for k in 0..nf {
            let k2 = (nf - k) & (nf - 1);
            let (ar, ai, br, bi) = (zr[k], zi[k], zr[k2], zi[k2]);
            let (lr, li, rr, ri) = ((ar + br) / 2.0, (ai - bi) / 2.0, (ai + bi) / 2.0, -(ar - br) / 2.0);
            let (xr, xi) = (re[k], im[k]);
            let (ylr, yli) = (xr * lr - xi * li, xr * li + xi * lr);
            let (yrr, yri) = (xr * rr - xi * ri, xr * ri + xi * rr);
            re[k] = ylr - yri;
            im[k] = yli + yrr;
        }
        fft.run(&mut re, &mut im, true);
        for t in 0..(m + lh - 1).min(nf) {
            if at + t < total {
                yl[at + t] += re[t];
                yr[at + t] += im[t];
            }
        }
        at += m;
    }
    (yl, yr)
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;

    fn quad() -> Quad {
        Quad {
            room: Room { size: 0.5, absorb: 45.0, spread: 50.0, sx: 0.25, sy: 0.5, lx: 0.72, ly: 0.5 },
            hall: Hall { decay_s: 2.0, density: 0.7, predelay_ms: 0.0, mix: 1.0, seed: 7 },
            plate: Plate { spring: false, decay_s: 1.7, tone: 0.2, splash: 0.3, colour: 0.4, dx: 0.3, dy: 0.35, px: 0.7, py: 0.65 },
            space: Space { lib: Lib::Church, stretch: 1.0, tone: 0.0, swell: 0.0 },
            x: 0.5,
            y: 0.5,
            mute: [false; 4],
            solo: [false; 4],
            size: 0.0,
            tone: 0.0,
            predelay_ms: 0.0,
            mix: 1.0,
            seed: 11,
        }
    }

    fn energy(x: &[f64]) -> f64 {
        x.iter().map(|v| v * v).sum()
    }

    #[test]
    fn the_puck_keeps_the_total_power_and_a_corner_takes_one_engine() {
        for (x, y) in [(0.5, 0.5), (0.1, 0.8), (0.9, 0.3), (0.0, 0.0)] {
            let w = weights(&Quad { x, y, ..quad() });
            let p: f64 = w.iter().map(|v| v * v).sum();
            assert!((p - 1.0).abs() < 1e-12, "power {p} at {x},{y}");
        }
        let c = weights(&Quad { x: 1.0, y: 1.0, ..quad() });
        assert_eq!(c, [0.0, 0.0, 0.0, 1.0]);
        // Solo and mute.
        let s = weights(&Quad { solo: [false, true, false, false], ..quad() });
        assert_eq!(s, [0.0, 0.5, 0.0, 0.0]);
        let m = weights(&Quad { mute: [true, false, false, false], ..quad() });
        assert_eq!(m[0], 0.0);
    }

    #[test]
    fn convolution_matches_direct_convolution() {
        let mut r = Rng::new(3);
        let x: std::vec::Vec<f64> = (0..20_000).map(|_| r.next_f64()).collect();
        let hl: std::vec::Vec<f64> = (0..9_000).map(|i| libm::exp(-(i as f64) / 900.0) * r.next_f64()).collect();
        let hr: std::vec::Vec<f64> = (0..7_000).map(|i| libm::exp(-(i as f64) / 500.0) * r.next_f64()).collect();
        let (yl, yr) = convolve(&x, &hl, &hr);
        for &i in &[0usize, 1, 500, 8_191, 8_192, 15_000, 27_000] {
            let d = |h: &[f64]| (0..h.len()).filter(|&k| k <= i && i - k < x.len()).map(|k| h[k] * x[i - k]).sum::<f64>();
            assert!((yl[i] - d(&hl)).abs() < 1e-9, "left at {i}");
            assert!((yr[i] - d(&hr)).abs() < 1e-9, "right at {i}");
        }
    }

    #[test]
    fn every_engine_makes_a_unit_response_at_both_rates_and_the_same_bits_twice() {
        for rate in [44_100.0, 48_000.0] {
            let q = quad();
            for e in 0..ENGINES {
                let ir = match e {
                    ROOM => room_ir(&q, rate),
                    HALL => hall_ir(&q, rate),
                    PLATE => plate_ir(&q, rate),
                    _ => space_ir(&q, rate),
                };
                assert!((energy(&ir.l) - 1.0).abs() < 1e-9 && (energy(&ir.r) - 1.0).abs() < 1e-9, "engine {e} at {rate}");
            }
            let spring = plate_ir(&Quad { plate: Plate { spring: true, ..q.plate }, ..q }, rate);
            assert!((energy(&spring.l) - 1.0).abs() < 1e-9);
        }
        let a = blend(&quad(), 48_000.0);
        let b = blend(&quad(), 48_000.0);
        assert_eq!(a.l, b.l);
        assert_eq!(a.r, b.r);
    }

    #[test]
    fn room_is_early_and_space_is_long_and_size_lengthens_the_tail() {
        let rate = 48_000.0;
        let q = quad();
        let room = room_ir(&q, rate);
        assert!((room.l.len() as f64) < 0.5 * rate, "the room's reflections end early: {}", room.l.len());
        let space = space_ir(&q, rate);
        assert!(space.l.len() as f64 > 5.0 * rate, "the church is long: {}", space.l.len());
        let big = tail_len(&Quad { size: 1.0, ..q }, rate);
        let small = tail_len(&Quad { size: -1.0, ..q }, rate);
        assert!(big > small, "Size lengthens the tail: {big} against {small}");
    }

    #[test]
    fn negative_pre_delay_and_swell_put_the_reverb_ahead_of_the_note() {
        let rate = 48_000.0;
        let q = Quad { x: 1.0, y: 1.0, space: Space { swell: 0.8, ..quad().space }, predelay_ms: -100.0, mix: 1.0, ..quad() };
        let n_in = 4 * 48_000;
        let mut x = std::vec![0f32; n_in];
        x[3 * 48_000] = 1.0;
        let tl = tail_len(&q, rate);
        let (mut l, mut r) = (std::vec![0f32; n_in + tl], std::vec![0f32; n_in + tl]);
        assert!(render(&q, rate, &x, None, &mut l, Some(&mut r)));
        let before: f64 = l[..3 * 48_000].iter().map(|v| (*v as f64) * (*v as f64)).sum();
        assert!(before > 0.05, "a swell is heard before the note: {before}");
        // Fully dry passes the input through.
        let dry = Quad { mix: 0.0, ..q };
        let tl = tail_len(&dry, rate);
        let (mut l, mut r) = (std::vec![0f32; n_in + tl], std::vec![0f32; n_in + tl]);
        render(&dry, rate, &x, None, &mut l, Some(&mut r));
        assert_eq!(&l[..n_in], &x[..]);
    }

    #[test]
    fn a_sample_that_is_not_a_number_is_heard_as_silence() {
        let rate = 48_000.0;
        let q = Quad { x: 0.0, y: 0.0, ..quad() };
        let mut x = std::vec![0f32; 24_000];
        x[100] = 0.5;
        let tl = tail_len(&q, rate);
        let (mut a, mut b) = (std::vec![0f32; x.len() + tl], std::vec![0f32; x.len() + tl]);
        assert!(render(&q, rate, &x, None, &mut a, None));
        x[5_000] = f32::NAN;
        assert!(render(&q, rate, &x, None, &mut b, None));
        assert!(b.iter().enumerate().all(|(i, v)| i == 5_000 || v.is_finite()));
        assert_eq!(a[..5_000], b[..5_000]);
    }
}
