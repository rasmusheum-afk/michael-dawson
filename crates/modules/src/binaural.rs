//! PAN+'s binaural render (draft pp. 71–72; docs/spec/modules/pan-plus.md), after the owner's
//! PAN+ artifact (owner's notes, 2026-12-10: "All FX should closely match their corresponding
//! artifacts both in processing and interface"). The artifact's sound engine is the PAN+ demo's
//! (reference/demos/pan-channel-panner.html holds the same code and the same KEMAR data), and it is
//! ported here step by step:
//!
//! - Each ear's response for a direction: the KEMAR magnitude (or a sphere's: Brown and Duda's head
//!   shadow with Woodworth's interaural delay) interpolated between the two nearest measured heights
//!   and, on each, the two nearest angles; measured against a mix of the frontal and the
//!   diffuse-field response (Colour) and tapered outside 100 Hz to 20 kHz; the difference from the
//!   mirrored direction (front against back) smoothed over ±12 % of each bin and scaled
//!   (Front/back); the ears' level difference scaled (Level cue) and, inside 1 m, grown (the
//!   near-field cue); stretched in frequency (Pinna size); softened by air with distance; the
//!   interaural delay scaled by Time cue and Head width and held within ±72 samples at 48 kHz.
//! - Each ear made minimum-phase (cepstral folding, 512 points, 4 ms with a 1 ms raised-cosine
//!   end); the direct pair brought to unit energy (after air, as the artifact does); the ears
//!   placed half the interaural delay either side of a base delay (an 8-tap windowed sinc), and the
//!   base taken off again, so the direct sound is centred on the dry signal.
//! - A room (Room above 1 %): the 24 first- and second-order image sources of a shoebox
//!   4 + 10 × size metres wide (the listener at 45 % of its width, 42 % of its depth, 1.2 m up),
//!   each heard through the ears from its own direction and distance, its top softened by each wall
//!   (15 kHz / walls), at the direct sound's gain × room × ρ^walls / distance, ρ from Sabine's
//!   absorption for the room's reverberation time (0.2 + 0.6 × size s); then, from 40 ms, a
//!   decaying tail of two correlated noises (0.3) in three bands (below 400 Hz, 400 Hz to 3 kHz,
//!   above, decaying over 1.25, 1 and 0.5 × the reverberation time), seeded, at energy room² × 0.12.
//! - A stereo channel as two virtual speakers Spread degrees apart, each with the tail at −3 dB.
//! - Bass anchor: below its frequency (a zero-phase low-pass) the channel bypasses the ears and is
//!   added to both, a mono channel at −3 dB, a stereo one as the mean of its sides.
//!
//! What differs from the artifact, and why:
//! - A song is not a loop: the render is linear where the artifact's is circular, and it runs past
//!   its input by the room's tail (`Renderer::reach`); what the artifact wraps to the loop's start
//!   comes after the song instead.
//! - Every time and length the artifact states at 48 kHz is rescaled to the project's rate. Above
//!   24 kHz, where the artifact holds nothing, the ears fall away (120 dB within 4 kHz), so a
//!   render at a higher rate keeps the level and colour it has at 48 kHz.
//! - Distance keeps the level (owner's notes, 2026-12-10: "Distance corresponds to unwanted
//!   gain-changes"). With distance cues on, the artifact's direct sound falls as 1 / distance; here
//!   the whole response (direct sound, reflections and tail, in the artifact's balance) is scaled so
//!   that its energy is what it is at 1.2 m, the artifact's default, in the same direction: at
//!   1.2 m nothing changes. Distance is heard as the balance of direct sound to room, as air, and
//!   inside 1 m as the near-field cue.
//! - A source can move along a position lane. The input is cut into 20 ms blocks that overlap by
//!   half under a squared-sine window (the windows sum to one), and each block is filtered by the
//!   direct sound and the reflections for the place at its centre, so the responses cross-fade
//!   from block to block. A block whose place holds still over its whole length is heard exactly
//!   as a still source. While the place moves, the direct sound and every reflection's delay,
//!   gain and interaural delay follow it exactly; each reflection's ears are blended from the
//!   four directions around it on a grid of 5° (at the nearest 5 % of distance), worked out once
//!   and kept, so the room moves smoothly with the source. The tail, which is the same in every
//!   place, runs on the whole input at each block's level.
//! - Places are held to the artifact's ranges: height −40° to 90°, distance 0.3 to 10 m (the
//!   artifact's dial ends at 8 m, the project's at 10).
#![allow(clippy::too_many_arguments, clippy::needless_range_loop, clippy::type_complexity)]
extern crate alloc;
use crate::noise::Fft;
use alloc::collections::BTreeMap;
use alloc::vec;
use alloc::vec::Vec;
use core::cell::OnceCell;
use core::f64::consts::{FRAC_1_SQRT_2, PI};

static KEMAR: &[u8] = include_bytes!("../data/kemar.bin");

const NB: usize = 257;
const NFFT: usize = 512;
const FSR: f64 = 48_000.0;
const TAU: f64 = PI * 2.0;
const D2R: f64 = PI / 180.0;
const C_AIR: f64 = 343.0;
/// The artifact's response length (192 samples at 48 kHz) and base delay (40 samples).
const LIR_MS: f64 = 4.0;
const BASE_48: f64 = 40.0;
/// The interaural delay's limit, in samples at 48 kHz.
const ITD_MAX: f64 = 72.0;
const BLOCK_MS: f64 = 20.0;
/// A moving source's reflections' ears are read on this grid: degrees, and a ratio of distance.
const GRID_DEG: f64 = 5.0;
const GRID_DIST: f64 = 1.05;
/// Above 24 kHz (rates above the artifact's 48 kHz), the ears fall away by this much within this
/// width.
const ROLL_OFF_DB: f64 = 120.0;
const ROLL_OFF_HZ: f64 = 4_000.0;
/// The places a render reads are held to these.
const EL_MIN: f64 = -40.0;
const EL_MAX: f64 = 90.0;
const DIST_MIN: f64 = 0.3;
const DIST_MAX: f64 = 10.0;
/// The distance at which distance changes nothing (the artifact's default).
const DIST_REF: f64 = 1.2;

/// PAN+'s binaural settings for one channel (the artifact's per-channel dials).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    /// Time cue: scales the interaural delay (0 to 1.5).
    pub itd: f64,
    /// Level cue: scales the ears' level difference (0 to 1.5).
    pub ild: f64,
    /// Head width: scales the interaural delay (0.8 to 1.25).
    pub head: f64,
    /// Pinna size: stretches the ear's filtering in frequency (0.8 to 1.25).
    pub pinna: f64,
    /// Front/back: scales the difference between a direction and its mirror (0 to 2).
    pub fb: f64,
    /// Colour: what the ear is measured against, frontal (0) to diffuse field (1).
    pub colour: f64,
    /// Room: the reflections' and the tail's level (0 to 1; off at 1 % and below).
    pub room: f64,
    /// Room size (0 to 1: 4 to 14 m wide).
    pub room_size: f64,
    /// Bass anchor: below this frequency the channel stays in the middle (Hz; off at 41 and below).
    pub anchor: f64,
    /// Distance cues: air, the near-field cue and the direct sound's distance.
    pub cues: bool,
    /// The sphere head in place of the measured KEMAR head.
    pub sphere: bool,
    /// A stereo channel's two virtual speakers, this many degrees apart (0 to 120).
    pub spread: f64,
    /// The tail's seed.
    pub seed: u32,
    /// Doppler (owner's list, 2026-12-20): a moving source's sound reaches each ear along its own
    /// path in metres, so it plays faster as it nears that ear and slower as it leaves.
    pub doppler: bool,
}

/// The artifact's defaults for a channel (its `chDef`, seed 11 for its first channel).
pub const DEFAULTS: Params = Params { itd: 1.0, ild: 1.0, head: 1.0, pinna: 1.0, fb: 1.0, colour: 0.4, room: 0.2, room_size: 0.4, anchor: 0.0, cues: true, sphere: false, spread: 60.0, seed: 11, doppler: false };

impl Params {
    /// From 13 numbers (in the order of the fields; cues and sphere as 0 or 1), each held to its
    /// range, and a 14th for Doppler (0 or 1; off when left out). None when any is not finite.
    pub fn from_values(v: &[f64]) -> Option<Params> {
        if v.len() < 13 || !v.iter().take(13).all(|x| x.is_finite()) {
            return None;
        }
        Some(Params {
            itd: clamp(v[0], 0.0, 1.5),
            ild: clamp(v[1], 0.0, 1.5),
            head: clamp(v[2], 0.8, 1.25),
            pinna: clamp(v[3], 0.8, 1.25),
            fb: clamp(v[4], 0.0, 2.0),
            colour: clamp(v[5], 0.0, 1.0),
            room: clamp(v[6], 0.0, 1.0),
            room_size: clamp(v[7], 0.0, 1.0),
            anchor: clamp(v[8], 0.0, 400.0),
            cues: v[9] != 0.0,
            sphere: v[10] != 0.0,
            spread: clamp(v[11], 0.0, 120.0),
            seed: (libm::fmod(libm::floor(libm::fabs(v[12])), 4_294_967_296.0)) as u32,
            doppler: v.len() > 13 && v[13].is_finite() && v[13] != 0.0,
        })
    }
}

/// Where the source is: degrees of azimuth (0 ahead, 90 right, −90 left), degrees of height
/// (−40 to 90) and metres of distance.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Place {
    pub az: f64,
    pub el: f64,
    pub dist: f64,
}

/// A breakpoint of a position lane, at a sample of the input.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub at: f64,
    pub place: Place,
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

fn smoothstep(x: f64) -> f64 {
    let t = clamp(x, 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// A value as the artifact keeps it (its arrays hold 32-bit floats).
fn f(v: f64) -> f64 {
    v as f32 as f64
}

/// An angle in [0, 360), as the artifact's `azn`.
fn azn(a: f64) -> f64 {
    libm::fmod(libm::fmod(a, 360.0) + 360.0, 360.0)
}

/// JavaScript's Math.hypot for three values: scaled by the largest, with a compensated sum.
fn hypot3(a: f64, b: f64, c: f64) -> f64 {
    let v = [libm::fabs(a), libm::fabs(b), libm::fabs(c)];
    let max = libm::fmax(libm::fmax(v[0], v[1]), v[2]);
    if max == 0.0 {
        return 0.0;
    }
    let (mut sum, mut comp) = (0.0, 0.0);
    for x in v {
        let n = x / max;
        let summand = n * n - comp;
        let pre = sum + summand;
        comp = (pre - sum) - summand;
        sum = pre;
    }
    libm::sqrt(sum) * max
}

fn le_f32(b: &[u8], at: usize) -> f64 {
    f32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) as f64
}

struct Ring {
    idx: Vec<usize>,
    azs: Vec<f64>,
}

/// A head set: magnitudes in dB (both ears, 257 bins at 48 kHz) and interaural delays (samples at
/// 48 kHz) per direction, in rings of equal height, with its frontal and diffuse-field references.
struct Set {
    db: Vec<f64>,
    itd: Vec<f64>,
    ring_el: Vec<f64>,
    rings: Vec<Ring>,
    front: [f64; NB],
    diffuse: [f64; NB],
}

/// The measured directions and data held in kemar.bin.
struct Measured {
    az: Vec<f64>,
    el: Vec<f64>,
    db: Vec<f64>,
    itd: Vec<f64>,
}

fn measured() -> Measured {
    let b = KEMAR;
    let n = u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize;
    let az = (0..n).map(|i| le_f32(b, 4 + i * 4)).collect();
    let el = (0..n).map(|i| le_f32(b, 4 + n * 4 + i * 4)).collect();
    let o = 4 + n * 8;
    let db = (0..n * 2 * NB).map(|i| (b[o + i] as i8) as f64 / 2.0).collect();
    let o = o + n * 2 * NB;
    let itd = (0..n).map(|i| i16::from_le_bytes([b[o + i * 2], b[o + i * 2 + 1]]) as f64 / 32.0).collect();
    Measured { az, el, db, itd }
}

/// The artifact's `finishSet`: rings of equal height sorted by angle, the frontal reference and
/// the area-weighted diffuse-field mean (power, both ears).
fn finish(az: &[f64], el: &[f64], db: Vec<f64>, itd: Vec<f64>) -> Set {
    let n = az.len();
    let mut els: Vec<f64> = Vec::new();
    for &e in el {
        if !els.contains(&e) {
            els.push(e);
        }
    }
    els.sort_by(|a, b| a.total_cmp(b));
    let rings: Vec<Ring> = els
        .iter()
        .map(|&e| {
            let mut idx: Vec<usize> = (0..n).filter(|&i| el[i] == e).collect();
            idx.sort_by(|&a, &b| azn(az[a]).total_cmp(&azn(az[b])));
            let azs = idx.iter().map(|&i| f(azn(az[i]))).collect();
            Ring { idx, azs }
        })
        .collect();
    let mut fi = 0;
    let mut bd = 1e9;
    for i in 0..n {
        let d = libm::fabs(azn(az[i] + 180.0) - 180.0) + libm::fabs(el[i]);
        if d < bd {
            bd = d;
            fi = i;
        }
    }
    let mut front = [0.0; NB];
    for k in 0..NB {
        front[k] = f((db[(fi * 2) * NB + k] + db[(fi * 2 + 1) * NB + k]) / 2.0);
    }
    let mut p = [0.0; NB];
    let mut wsum = 0.0;
    for (r, &e) in els.iter().enumerate() {
        let ring = &rings[r];
        let band = libm::sin(libm::fmin(e + 5.0, 90.0) * D2R) - libm::sin(libm::fmax(e - 5.0, -90.0) * D2R);
        let w = band / ring.idx.len() as f64;
        for &i in &ring.idx {
            wsum += w;
            for k in 0..NB {
                p[k] += w * (libm::pow(10.0, db[(i * 2) * NB + k] / 10.0) + libm::pow(10.0, db[(i * 2 + 1) * NB + k] / 10.0)) / 2.0;
            }
        }
    }
    let mut diffuse = [0.0; NB];
    for k in 0..NB {
        diffuse[k] = f(10.0 * libm::log10(p[k] / wsum + 1e-12));
    }
    Set { db, itd, ring_el: els, rings, front, diffuse }
}

/// The artifact's sphere head (`buildSphere`): Brown and Duda's head shadow and Woodworth's
/// interaural delay for a sphere of 8.75 cm, at the measured set's directions.
fn sphere(m: &Measured) -> Set {
    let n = m.az.len();
    let a = 0.0875;
    let w0 = C_AIR / a;
    let mut db = vec![0.0; n * 2 * NB];
    let mut itd = vec![0.0; n];
    for i in 0..n {
        let (az, el) = (m.az[i], m.el[i]);
        let sl = clamp(libm::sin(az * D2R) * libm::cos(el * D2R), -1.0, 1.0);
        let phi = libm::asin(sl);
        let th_r = libm::acos(sl) / D2R;
        itd[i] = f(-(a / C_AIR) * (phi + libm::sin(phi)) * FSR);
        for e in 0..2 {
            let th = if e == 1 { th_r } else { 180.0 - th_r };
            let al = 1.05 + 0.95 * libm::cos(th * PI / 150.0);
            for k in 0..NB {
                let x = TAU * (k as f64 * FSR / NFFT as f64) / (2.0 * w0);
                db[(i * 2 + e) * NB + k] = f(10.0 * libm::log10((1.0 + al * al * x * x) / (1.0 + x * x)));
            }
        }
    }
    finish(&m.az, &m.el, db, itd)
}

impl Set {
    /// Where an angle falls on a ring: the measured directions either side and how far along.
    fn ring_pos(&self, r: usize, a: f64) -> (usize, usize, f64) {
        let ring = &self.rings[r];
        let m = ring.idx.len();
        let azs = &ring.azs;
        if m == 1 {
            return (ring.idx[0], ring.idx[0], 0.0);
        }
        let (j, aj, an, jn) = if a < azs[0] {
            (m - 1, azs[m - 1] - 360.0, azs[0], 0)
        } else {
            let mut j = 0;
            while j < m - 1 && azs[j + 1] <= a {
                j += 1;
            }
            if j == m - 1 {
                (j, azs[j], azs[0] + 360.0, 0)
            } else {
                (j, azs[j], azs[j + 1], j + 1)
            }
        };
        (ring.idx[j], ring.idx[jn], (a - aj) / (an - aj))
    }

    /// The rings either side of a height and how far along (the artifact's `interpAt`).
    fn rings_at(&self, el: f64) -> (usize, f64) {
        let e = &self.ring_el;
        let el = clamp(el, e[0], e[e.len() - 1]);
        let mut ri = 0;
        while ri + 2 < e.len() && e[ri + 1] <= el {
            ri += 1;
        }
        let u = if e.len() > 1 { clamp((el - e[ri]) / (e[ri + 1] - e[ri]), 0.0, 1.0) } else { 0.0 };
        (ri, u)
    }

    fn ring_at(&self, r: usize, a: f64, l: &mut [f64; NB], rr: &mut [f64; NB], w: f64) -> f64 {
        let (i0, i1, t) = self.ring_pos(r, a);
        let (o0, o1, s) = (i0 * 2 * NB, i1 * 2 * NB, 1.0 - t);
        for k in 0..NB {
            l[k] = f(l[k] + w * (s * self.db[o0 + k] + t * self.db[o1 + k]));
            rr[k] = f(rr[k] + w * (s * self.db[o0 + NB + k] + t * self.db[o1 + NB + k]));
        }
        w * (s * self.itd[i0] + t * self.itd[i1])
    }

    /// The artifact's `interpAt`: both ears' magnitudes for a direction, and its interaural delay.
    fn interp(&self, az: f64, el: f64, l: &mut [f64; NB], r: &mut [f64; NB]) -> f64 {
        l.fill(0.0);
        r.fill(0.0);
        let (ri, u) = self.rings_at(el);
        let a = azn(az);
        let mut it = self.ring_at(ri, a, l, r, 1.0 - u);
        if u > 0.0 {
            it += self.ring_at(ri + 1, a, l, r, u);
        }
        it
    }

    /// The interaural delay alone for a direction, as `interp` gives it.
    fn itd_at(&self, az: f64, el: f64) -> f64 {
        let (ri, u) = self.rings_at(el);
        let a = azn(az);
        let on = |r: usize, w: f64| {
            let (i0, i1, t) = self.ring_pos(r, a);
            w * ((1.0 - t) * self.itd[i0] + t * self.itd[i1])
        };
        let mut it = on(ri, 1.0 - u);
        if u > 0.0 {
            it += on(ri + 1, u);
        }
        it
    }
}

/// Both ears' magnitudes (dB, 257 bins at 48 kHz) and the interaural delay (samples at 48 kHz).
struct Shape {
    l: [f64; NB],
    r: [f64; NB],
    itd: f64,
}

/// The artifact's `smoothLog`: each bin above the first becomes the mean of the bins within
/// ±12 % of it (at least one either side).
fn smooth_log(a: &mut [f64; NB]) {
    let s = *a;
    for k in 1..NB {
        let hw = libm::fmax(1.0, libm::round(k as f64 * 0.12)) as usize;
        let (lo, hi) = (k.saturating_sub(hw), (k + hw).min(NB - 1));
        let (mut t, mut n) = (0.0, 0.0);
        for j in lo..=hi {
            t += s[j];
            n += 1.0;
        }
        a[k] = f(t / n);
    }
}

/// The artifact's `warp`: the curve stretched in frequency by `s` (the top falls to 0 dB).
fn warp(a: &mut [f64; NB], s: f64) {
    let o = *a;
    for k in 0..NB {
        let p = k as f64 / s;
        let i = libm::floor(p);
        a[k] = if i >= (NB - 1) as f64 {
            f(o[NB - 1] * 0.0)
        } else {
            let iu = i as usize;
            f(o[iu] * (1.0 - (p - i)) + o[iu + 1] * (p - i))
        };
    }
}

/// The artifact's `lpDb`: a gentle low-pass (one pole's magnitude) at `fc`.
fn lp_db(a: &mut [f64; NB], fc: f64) {
    for k in 0..NB {
        let fk = k as f64 * FSR / NFFT as f64;
        a[k] = f(a[k] - 10.0 * libm::log10(1.0 + (fk / fc) * (fk / fc)));
    }
}

/// The artifact's `rng`: mulberry32.
struct Mulberry(u32);

impl Mulberry {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6D2B_79F5);
        let a = self.0;
        let mut t = (a ^ (a >> 15)).wrapping_mul(1 | a);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        (t ^ (t >> 14)) as f64 / 4_294_967_296.0
    }
}

/// The artifact's `randn`: a normal draw (Box–Muller).
fn randn(r: &mut Mulberry) -> f64 {
    let mut u = 0.0;
    while u == 0.0 {
        u = r.next();
    }
    let v = r.next();
    libm::sqrt(-2.0 * libm::log(u)) * libm::cos(TAU * v)
}

/// The artifact's `biquad`: an RBJ low-pass (`lp`) or high-pass, as [b0, b1, b2, a1, a2] / a0.
fn biquad(lp: bool, fc: f64, fs: f64, q: f64) -> [f64; 5] {
    let w = TAU * fc / fs;
    let (cw, sw) = (libm::cos(w), libm::sin(w));
    let al = sw / (2.0 * q);
    let (b0, b1) = if lp { ((1.0 - cw) / 2.0, 1.0 - cw) } else { ((1.0 + cw) / 2.0, -(1.0 + cw)) };
    let a0 = 1.0 + al;
    [b0 / a0, b1 / a0, b0 / a0, -2.0 * cw / a0, (1.0 - al) / a0]
}

/// The artifact's `biquadRun`, in place on 32-bit values (its state is kept in 64 bits).
fn biquad_run(x: &mut [f64], c: &[f64; 5]) {
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    for v in x.iter_mut() {
        let xi = *v;
        let y = c[0] * xi + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
        x2 = x1;
        x1 = xi;
        y2 = y1;
        y1 = y;
        *v = f(y);
    }
}

fn biquad_run32(x: &mut [f32], c: &[f64; 5]) {
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    for v in x.iter_mut() {
        let xi = *v as f64;
        let y = c[0] * xi + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
        x2 = x1;
        x1 = xi;
        y2 = y1;
        y1 = y;
        *v = y as f32;
    }
}

/// The artifact's `zeroPhase`: the filter forwards, then backwards.
fn zero_phase(x: &mut [f32], c: &[f64; 5]) {
    biquad_run32(x, c);
    x.reverse();
    biquad_run32(x, c);
    x.reverse();
}

struct Room {
    w: f64,
    d: f64,
    h: f64,
    rt: f64,
}

/// The artifact's `roomOf`: a shoebox and its reverberation time for a size from 0 to 1.
fn room_of(size: f64) -> Room {
    Room { w: 4.0 + 10.0 * size, d: 3.5 + 8.0 * size, h: 2.6 + 2.2 * size, rt: 0.2 + 0.6 * size }
}

#[derive(Clone, Copy, Default)]
struct Image {
    r: f64,
    m: f64,
    az: f64,
    el: f64,
}

/// The artifact's `earlyImages`: the first- and second-order image sources (24) of the source in
/// the room, and the direct distance.
fn early_images(room: &Room, az: f64, el: f64, dist: f64) -> ([Image; 24], usize, f64) {
    let lis = [room.w * 0.45, room.d * 0.42, 1.2];
    let dg = libm::fmin(dist, 0.42 * libm::fmin(room.w, room.d));
    let ce = libm::cos(el * D2R);
    let s = [
        clamp(lis[0] + dg * libm::sin(az * D2R) * ce, 0.2, room.w - 0.2),
        clamp(lis[1] + dg * libm::cos(az * D2R) * ce, 0.2, room.d - 0.2),
        clamp(lis[2] + dg * libm::sin(el * D2R), 0.2, room.h - 0.2),
    ];
    let dd = hypot3(s[0] - lis[0], s[1] - lis[1], s[2] - lis[2]);
    let mut out = [Image::default(); 24];
    let mut count = 0;
    for nx in -1i32..=1 {
        for ny in -1i32..=1 {
            for nz in -1i32..=1 {
                for qx in 0i32..2 {
                    for qy in 0i32..2 {
                        for qz in 0i32..2 {
                            let m = (2 * nx - qx).abs() + (2 * ny - qy).abs() + (2 * nz - qz).abs();
                            if !(1..=2).contains(&m) || count == out.len() {
                                continue;
                            }
                            let dx = (1 - 2 * qx) as f64 * s[0] + (2 * nx) as f64 * room.w - lis[0];
                            let dy = (1 - 2 * qy) as f64 * s[1] + (2 * ny) as f64 * room.d - lis[1];
                            let dz = (1 - 2 * qz) as f64 * s[2] + (2 * nz) as f64 * room.h - lis[2];
                            let r = hypot3(dx, dy, dz);
                            out[count] = Image { r, m: m as f64, az: libm::atan2(dx, dy) / D2R, el: libm::asin(dz / r) / D2R };
                            count += 1;
                        }
                    }
                }
            }
        }
    }
    (out, count, dd)
}

/// The artifact's `makeTail`: from 40 ms, two noises correlated by 0.3, each in three bands with
/// their own decay, at energy amount² × 0.12 over both ears.
fn make_tail(room: &Room, amount: f64, seed: u32, fs: f64) -> (Vec<f64>, Vec<f64>) {
    let mut rn = Mulberry(seed);
    let t0 = libm::round(0.04 * fs) as usize;
    let n = libm::fmin(libm::round(room.rt * fs * 1.05), libm::round(0.9 * fs)) as usize;
    let c = 0.3;
    let n1: Vec<f64> = (0..n).map(|_| f(randn(&mut rn))).collect();
    let n2: Vec<f64> = (0..n).map(|_| f(randn(&mut rn))).collect();
    let mut l = vec![0.0; t0 + n];
    let mut r = vec![0.0; t0 + n];
    let (lpc, hpc) = (biquad(true, 400.0, fs, 0.707), biquad(false, 3000.0, fs, 0.707));
    let mk = |src: &[f64]| {
        let mut lo = src.to_vec();
        let mut hi = src.to_vec();
        biquad_run(&mut lo, &lpc);
        biquad_run(&mut hi, &hpc);
        let mid: Vec<f64> = (0..n).map(|i| f(src[i] - lo[i] - hi[i])).collect();
        [lo, mid, hi]
    };
    let e2: Vec<f64> = (0..n).map(|i| f(c * n1[i] + libm::sqrt(1.0 - c * c) * n2[i])).collect();
    let bands = [mk(&n1), mk(&e2)];
    let rt = [room.rt * 1.25, room.rt, room.rt * 0.5];
    let am = [1.0, 1.0, 0.7];
    for b in 0..3 {
        for i in 0..n {
            let env = libm::exp(-6.9078 * (i as f64 / fs) / rt[b]) * am[b];
            l[t0 + i] = f(l[t0 + i] + bands[0][b][i] * env);
            r[t0 + i] = f(r[t0 + i] + bands[1][b][i] * env);
        }
    }
    let mut e = 0.0;
    for i in 0..l.len() {
        e += l[i] * l[i] + r[i] * r[i];
    }
    let g = if e > 0.0 { libm::sqrt(amount * amount * 0.12 / e) } else { 0.0 };
    for i in 0..l.len() {
        l[i] = f(l[i] * g);
        r[i] = f(r[i] * g);
    }
    (l, r)
}

/// Distance keeps the level (owner's notes, 2026-12-10): with distance cues on, the response for a
/// distance is scaled so that its energy (the direct sound's, the reflections' and the tail's) is
/// what it is at 1.2 m in the same direction. `e_cur` and `e_ref` are the reflections' energy at the
/// distance and at 1.2 m, summed over the virtual sources. Exactly one at 1.2 m, and without cues.
fn level(p: &Params, stereo: bool, dist: f64, e_cur: f64, e_ref: f64) -> f64 {
    if !p.cues {
        return 1.0;
    }
    let g = |d: f64| 1.0 / libm::fmax(d, 0.3);
    let k = if stereo { 2.0 } else { 1.0 };
    let tail = if p.room > 0.01 { (if stereo { 0.5 } else { 1.0 }) * p.room * p.room * 0.12 } else { 0.0 };
    let (g0, g1) = (g(DIST_REF), g(dist));
    libm::sqrt((k * (g0 * g0 + tail) + e_ref) / (k * (g1 * g1 + tail) + e_cur))
}

/// Add a response at a fractional delay with an 8-tap windowed sinc (the artifact's `addIR`).
fn add_ir(tgt: &mut [f64], ir: &[f64], delay: f64, gain: f64) {
    let id = libm::floor(delay);
    let fr = delay - id;
    let mut w = [0f64; 8];
    let mut s = 0.0;
    for k in 0..8 {
        let x = (k as f64 - 3.0) - fr;
        let sc = if libm::fabs(x) < 1e-9 { 1.0 } else { libm::sin(PI * x) / (PI * x) };
        w[k] = sc * (0.5 + 0.5 * libm::cos(PI * x / 4.0));
        s += w[k];
    }
    for v in w.iter_mut() {
        *v /= s;
    }
    let n = tgt.len() as i64;
    for (m, &v0) in ir.iter().enumerate() {
        let v = v0 * gain;
        if v == 0.0 {
            continue;
        }
        let b = id as i64 + m as i64 - 3;
        if b < 0 || b + 7 >= n {
            continue;
        }
        for k in 0..8 {
            tgt[(b + k as i64) as usize] += v * w[k];
        }
    }
}

/// A place held to the ranges a render reads: the angle within ±180°, height and distance.
fn held(p: Place) -> Place {
    Place { az: wrap180(p.az), el: clamp(p.el, EL_MIN, EL_MAX), dist: clamp(p.dist, DIST_MIN, DIST_MAX) }
}

/// An angle within ±180°, by its exact remainder; an angle already within is kept as it is.
fn wrap180(a: f64) -> f64 {
    if (-180.0..=180.0).contains(&a) {
        return a;
    }
    let w = libm::fmod(a, 360.0);
    if w > 180.0 {
        w - 360.0
    } else if w < -180.0 {
        w + 360.0
    } else {
        w
    }
}

/// The place on a path at a time: straight lines between points, azimuth the short way round.
pub fn place_at(path: &[Point], t: f64) -> Place {
    if path.is_empty() {
        return Place { az: 0.0, el: 0.0, dist: 1.0 };
    }
    if t <= path[0].at {
        return path[0].place;
    }
    for w in path.windows(2) {
        let (a, b) = (w[0], w[1]);
        if t <= b.at {
            if b.at <= a.at {
                return b.place;
            }
            let u = (t - a.at) / (b.at - a.at);
            let (a0, b0) = (wrap180(a.place.az), wrap180(b.place.az));
            let mut d = b0 - a0;
            d -= 360.0 * libm::round(d / 360.0);
            let az = a0 + d * u;
            return Place { az: az - 360.0 * libm::round(az / 360.0), el: a.place.el + (b.place.el - a.place.el) * u, dist: a.place.dist + (b.place.dist - a.place.dist) * u };
        }
    }
    path[path.len() - 1].place
}

/// What the window reads for a place (the artifact's `shapeMeta`): the interaural delay in µs, the
/// ears' level difference (left minus right) and their mean ("colour") in dB at 48 frequencies
/// from 100 Hz to 16 kHz, spaced evenly in pitch, and how much front and back differ (mean dB
/// between 2 and 10 kHz against the mirrored direction).
#[derive(Clone, Copy, Debug)]
pub struct Meta {
    pub itd_us: f64,
    pub ild: [f64; 48],
    pub col: [f64; 48],
    pub fbc: f64,
}

/// The 48 frequencies of `Meta`, as the artifact's `CF`.
pub fn meta_freq(i: usize) -> f64 {
    f(100.0 * libm::pow(160.0, i as f64 / 47.0))
}

/// A direction's ears: both ears' minimum-phase responses (`lir` samples) and the interaural delay
/// (samples at 48 kHz).
struct Ears {
    l: Vec<f64>,
    r: Vec<f64>,
    itd: f64,
}

/// The gain that brings a direct pair to unit energy (the artifact's `gN`).
fn unit(e: &Ears) -> f64 {
    let mut s = 0.0;
    for i in 0..e.l.len() {
        s += e.l[i] * e.l[i] + e.r[i] * e.r[i];
    }
    if s > 0.0 {
        1.0 / libm::sqrt(s)
    } else {
        1.0
    }
}

/// A moving source's reflections' ears, worked out on a grid (5° of angle and of height, 5 % of
/// distance, and the walls passed), kept while the source moves, and blended for each reflection
/// from the four grid directions around it. What it holds never changes a render: it is emptied
/// when it holds about 16 MB, and its ears are worked out again alike.
struct EarCache {
    map: BTreeMap<[i64; 4], Ears>,
    cap: usize,
    mix: Ears,
}

impl EarCache {
    fn new(lir: usize) -> EarCache {
        EarCache { map: BTreeMap::new(), cap: ((16usize << 20) / (16 * lir)).max(64), mix: Ears { l: vec![0.0; lir], r: vec![0.0; lir], itd: 0.0 } }
    }

    /// An image's ears blended from the grid's four directions around it, at the grid distance
    /// nearest its own.
    fn blend(&mut self, r: &Renderer, set: &Set, p: &Params, im: &Image) -> &Ears {
        let turn = libm::round(360.0 / GRID_DEG) as i64;
        let fa = azn(im.az) / GRID_DEG;
        let a0 = libm::floor(fa);
        let ua = fa - a0;
        let fe = im.el / GRID_DEG;
        let e0 = libm::floor(fe);
        let ue = fe - e0;
        let kd = libm::round(libm::log(im.r / DIST_REF) / libm::log(GRID_DIST)) as i64;
        self.mix.l.fill(0.0);
        self.mix.r.fill(0.0);
        for (da, wa) in [(0.0, 1.0 - ua), (1.0, ua)] {
            for (de, we) in [(0.0, 1.0 - ue), (1.0, ue)] {
                let w = wa * we;
                if w == 0.0 {
                    continue;
                }
                let key = [((a0 + da) as i64) % turn, (e0 + de) as i64, kd, im.m as i64];
                if !self.map.contains_key(&key) {
                    if self.map.len() >= self.cap {
                        self.map.clear();
                    }
                    let e = r.ears(set, key[0] as f64 * GRID_DEG, key[1] as f64 * GRID_DEG, p, DIST_REF * libm::pow(GRID_DIST, kd as f64), im.m);
                    self.map.insert(key, e);
                }
                let e = &self.map[&key];
                for i in 0..self.mix.l.len() {
                    self.mix.l[i] += w * e.l[i];
                    self.mix.r[i] += w * e.r[i];
                }
            }
        }
        &self.mix
    }
}

/// The renderer: the head sets, the transforms and the sizes for one rate.
pub struct Renderer {
    rate: f64,
    measured: Measured,
    kemar: Set,
    sphere: OnceCell<Set>,
    taper: [f64; NB],
    lir: usize,
    fade: usize,
    base: f64,
    block: usize,
    /// The squared-sine window over one block: w[i] + w[i + block / 2] = 1.
    win: Vec<f64>,
    /// A moving block's transform length.
    n: usize,
    fft: Fft,
    /// The minimum-phase transform's length: 512 points at 48 kHz, longer at high rates so it
    /// keeps the artifact's resolution and holds the whole response.
    cep_n: usize,
    cep: Fft,
}

impl Renderer {
    pub fn new(rate: f64) -> Renderer {
        let m = measured();
        let kemar = finish(&m.az, &m.el, m.db.clone(), m.itd.clone());
        let mut taper = [0.0; NB];
        for k in 0..NB {
            let fk = k as f64 * FSR / NFFT as f64;
            taper[k] = f(smoothstep((fk - 100.0) / 300.0) * (1.0 - smoothstep((fk - 17_000.0) / 3_000.0)));
        }
        let lir = (libm::round(LIR_MS * rate / 1000.0) as usize).max(16);
        let fade = (lir / 4).max(1);
        // The artifact's 40 samples at 48 kHz, rescaled; at low rates no less than the leading
        // ear's widest lead plus the sinc's three samples, so its first taps are never cut.
        let base = libm::fmax(libm::round(BASE_48 * rate / FSR), 3.0 + libm::ceil(ITD_MAX / 2.0 * rate / FSR));
        // Even, so two half-overlapping windows sum to exactly one.
        let block = ((libm::round(BLOCK_MS * rate / 2000.0) as usize) * 2).max(64);
        let mut n = 1;
        while n < 2 * block {
            n <<= 1;
        }
        let win = (0..block).map(|i| libm::pow(libm::sin(PI * (i as f64 + 0.5) / block as f64), 2.0)).collect();
        let mut cep_n = NFFT;
        while (cep_n as f64) < NFFT as f64 * rate / FSR || cep_n < 2 * lir {
            cep_n <<= 1;
        }
        Renderer { rate, measured: m, kemar, sphere: OnceCell::new(), taper, lir, fade, base, block, win, n, fft: Fft::new(n), cep_n, cep: Fft::new(cep_n) }
    }

    fn set(&self, p: &Params) -> &Set {
        if p.sphere {
            self.sphere.get_or_init(|| sphere(&self.measured))
        } else {
            &self.kemar
        }
    }

    fn norm_db(&self, set: &Set, l: &mut [f64; NB], r: &mut [f64; NB], c: f64) {
        for k in 0..NB {
            let reference = (1.0 - c) * set.front[k] + c * set.diffuse[k];
            let w = self.taper[k];
            l[k] = f((l[k] - reference) * w);
            r[k] = f((r[k] - reference) * w);
        }
    }

    /// The artifact's `hrtfShape`, for a direction at a distance, through `wall` walls.
    fn shape(&self, set: &Set, az: f64, el: f64, p: &Params, dist: f64, wall: f64) -> Shape {
        let mut l = [0.0; NB];
        let mut r = [0.0; NB];
        let it = set.interp(az, el, &mut l, &mut r);
        self.norm_db(set, &mut l, &mut r, p.colour);
        if libm::fabs(p.fb - 1.0) > 0.01 {
            let mut lm = [0.0; NB];
            let mut rm = [0.0; NB];
            set.interp(180.0 - az, el, &mut lm, &mut rm);
            self.norm_db(set, &mut lm, &mut rm, p.colour);
            for k in 0..NB {
                lm[k] = f(l[k] - lm[k]);
                rm[k] = f(r[k] - rm[k]);
            }
            smooth_log(&mut lm);
            smooth_log(&mut rm);
            let g = (p.fb - 1.0) / 2.0;
            for k in 0..NB {
                l[k] = f(l[k] + g * lm[k]);
                r[k] = f(r[k] + g * rm[k]);
            }
        }
        let sl = libm::fabs(libm::sin(az * D2R) * libm::cos(el * D2R));
        let mut a = p.ild;
        if p.cues && dist < 1.0 {
            a *= 1.0 + 0.9 * (1.0 - libm::fmax(dist, 0.25)) * sl;
        }
        if libm::fabs(a - 1.0) > 1e-3 {
            for k in 0..NB {
                let m = (l[k] + r[k]) / 2.0;
                let d = (l[k] - r[k]) / 2.0;
                l[k] = f(m + a * d);
                r[k] = f(m - a * d);
            }
        }
        if libm::fabs(p.pinna - 1.0) > 1e-3 {
            warp(&mut l, p.pinna);
            warp(&mut r, p.pinna);
        }
        if p.cues {
            let fc = 22_000.0 / (1.0 + 0.25 * dist);
            lp_db(&mut l, fc);
            lp_db(&mut r, fc);
        }
        if wall != 0.0 {
            let fc = 15_000.0 / wall;
            lp_db(&mut l, fc);
            lp_db(&mut r, fc);
        }
        Shape { l, r, itd: clamp(it * p.itd * p.head, -ITD_MAX, ITD_MAX) }
    }

    /// A minimum-phase response from 48 kHz-bin magnitudes (the artifact's `minPhaseIR`), at this
    /// rate (bins read off the 48 kHz curve by frequency), `lir` long with a raised-cosine end.
    fn min_phase(&self, db48: &[f64; NB], out: &mut [f64]) {
        let n = self.cep_n;
        let k0 = core::f64::consts::LN_10 / 20.0;
        let mut re = vec![0f64; n];
        let mut im = vec![0f64; n];
        for k in 0..=n / 2 {
            let db = if self.rate == FSR && n == NFFT {
                db48[k]
            } else {
                let fk = k as f64 * self.rate / n as f64;
                let pos = clamp(fk * NFFT as f64 / FSR, 0.0, (NB - 1) as f64 - 1e-9);
                let i = libm::floor(pos) as usize;
                let t = pos - i as f64;
                // Above the artifact's 24 kHz, where it holds nothing, the ears fall away, so a
                // render at a higher rate keeps the level and colour it has at 48 kHz.
                db48[i] * (1.0 - t) + db48[i + 1] * t - ROLL_OFF_DB * smoothstep((fk - FSR / 2.0) / ROLL_OFF_HZ)
            };
            let v = f(db * k0);
            re[k] = v;
            if k > 0 && k < n / 2 {
                re[n - k] = v;
            }
        }
        self.cep.run(&mut re, &mut im, true);
        for i in 1..n / 2 {
            re[i] *= 2.0;
        }
        for i in n / 2 + 1..n {
            re[i] = 0.0;
        }
        im.fill(0.0);
        self.cep.run(&mut re, &mut im, false);
        for k in 0..n {
            let (m, a) = (libm::exp(re[k]), im[k]);
            re[k] = m * libm::cos(a);
            im[k] = m * libm::sin(a);
        }
        self.cep.run(&mut re, &mut im, true);
        let (lir, fade) = (self.lir, self.fade);
        for i in 0..lir.min(out.len()) {
            let g = if i > lir - fade { 0.5 + 0.5 * libm::cos(PI * (i - (lir - fade)) as f64 / fade as f64) } else { 1.0 };
            out[i] = re[i] * g;
        }
    }

    /// A direction's ears: both ears' minimum-phase responses and the interaural delay.
    fn ears(&self, set: &Set, az: f64, el: f64, p: &Params, dist: f64, wall: f64) -> Ears {
        let sh = self.shape(set, az, el, p, dist, wall);
        let (mut l, mut r) = (vec![0.0; self.lir], vec![0.0; self.lir]);
        self.min_phase(&sh.l, &mut l);
        self.min_phase(&sh.r, &mut r);
        Ears { l, r, itd: sh.itd }
    }

    /// Add a pair of ears `delay` samples after the base delay, each ear half the interaural delay
    /// (`itd`, in samples at 48 kHz) either side (the artifact's `composite`).
    fn add_pair(&self, e: &Ears, itd: f64, delay: f64, gain: f64, hl: &mut [f64], hr: &mut [f64]) {
        let k = self.rate / FSR;
        add_ir(hl, &e.l, self.base + delay - itd * k / 2.0, gain);
        add_ir(hr, &e.r, self.base + delay + itd * k / 2.0, gain);
    }

    /// A virtual source's reflections (the artifact's image sources) added into `hl` and `hr`: each
    /// image heard through the ears from its own direction and distance, softened by its walls,
    /// after the direct sound by its extra path, at the direct pair's unit gain `gn` × room ×
    /// ρ^walls / distance × `gain`. With `cache`, each image's ears are blended from the cache's
    /// grid; its delay, gain and interaural delay stay exact.
    fn add_images(&self, set: &Set, p: &Params, az: f64, el: f64, dist: f64, gn: f64, gain: f64, mut cache: Option<&mut EarCache>, hl: &mut [f64], hr: &mut [f64]) {
        let room = room_of(p.room_size);
        let (w, d, h) = (room.w, room.d, room.h);
        let rho = libm::sqrt(1.0 - clamp(0.161 * w * d * h / (2.0 * (w * d + w * h + d * h) * room.rt), 0.08, 0.9));
        let (imgs, count, dd) = early_images(&room, az, el, dist);
        for im in &imgs[..count] {
            let g = gn * p.room * libm::pow(rho, im.m) / im.r;
            let delay = (im.r - dd) * self.rate / C_AIR;
            if g < 1e-4 || delay < 0.0 {
                continue;
            }
            match cache.as_deref_mut() {
                None => {
                    let e = self.ears(set, im.az, im.el, p, im.r, im.m);
                    self.add_pair(&e, e.itd, delay, g * gain, hl, hr);
                }
                Some(c) => {
                    let itd = clamp(set.itd_at(im.az, im.el) * p.itd * p.head, -ITD_MAX, ITD_MAX);
                    let e = c.blend(self, set, p, im);
                    self.add_pair(e, itd, delay, g * gain, hl, hr);
                }
            }
        }
    }

    /// A virtual source's reflections into `rl` and `rr` (cleared first) at the direct pair's unit
    /// gain `gn`, and their energy.
    fn reflect(&self, set: &Set, p: &Params, az: f64, el: f64, dist: f64, gn: f64, cache: Option<&mut EarCache>, rl: &mut [f64], rr: &mut [f64]) -> f64 {
        rl.fill(0.0);
        rr.fill(0.0);
        self.add_images(set, p, az, el, dist, gn, 1.0, cache, rl, rr);
        rl.iter().chain(rr.iter()).map(|v| v * v).sum()
    }

    /// The energy of the same direction's reflections at 1.2 m, where distance changes nothing
    /// (`rl` and `rr` are scratch).
    fn reflect_ref(&self, set: &Set, p: &Params, az: f64, el: f64, cache: Option<&mut EarCache>, rl: &mut [f64], rr: &mut [f64]) -> f64 {
        let gn = unit(&self.ears(set, az, el, p, DIST_REF, 0.0));
        self.reflect(set, p, az, el, DIST_REF, gn, cache, rl, rr)
    }

    fn room_on(p: &Params) -> bool {
        p.room > 0.01
    }

    /// The reflections' reach (the artifact's `maxD`).
    fn early_len(&self, p: &Params) -> usize {
        libm::round(if Self::room_on(p) { 0.12 } else { 0.0 } * self.rate) as usize + self.lir + self.base as usize + 16
    }

    /// A whole response's length (the artifact's `Lh`).
    fn lh(&self, p: &Params) -> usize {
        let tail = if Self::room_on(p) {
            let r = room_of(p.room_size);
            (libm::fmin(libm::round(r.rt * self.rate * 1.05), libm::round(0.9 * self.rate)) + libm::round(0.04 * self.rate)) as usize
        } else {
            0
        };
        self.early_len(p).max(tail + 8)
    }

    /// How many samples a render runs past its input: the response's length less the base delay.
    pub fn reach(&self, p: &Params) -> usize {
        self.lh(p) - 1 - self.base as usize + if p.doppler { self.doppler_pad() } else { 0 }
    }

    /// The most Doppler can delay a sound past its place at the path's start: the whole range of
    /// distances, and a head either side, in samples, with the interpolation's own reach.
    fn doppler_pad(&self) -> usize {
        (libm::ceil((DIST_MAX - DIST_MIN + 2.0 * HEAD_RADIUS * 1.25) / C_AIR * self.rate) as usize) + 4
    }

    /// Doppler for a moving source (owner's list, 2026-12-20: "playback speed variation per ear
    /// based on velocity, using the meter markings; height as a sphere"). The source sits on a
    /// sphere around the head (angle, height, distance in metres) and each ear, at the head's
    /// radius either side, hears it along its own straight path at 343 m/s, measured from the
    /// path's first place, so the sound is late when further than it started and early when nearer:
    /// that change is the pitch shift, faster toward an ear, slower away, and each ear's own. The
    /// far-field time difference between the ears, already in the ear filters, is taken out, so
    /// only the change of path (and the near-field parallax) is added. Read with a four-point
    /// cubic between samples.
    fn doppler(&self, path: &[Point], p: &Params, out_l: &mut [f32], out_r: &mut [f32]) {
        let n = out_l.len().min(out_r.len());
        if n == 0 || path.is_empty() {
            return;
        }
        let a = HEAD_RADIUS * p.head;
        let d0 = held(path[0].place).dist;
        let k = self.rate / C_AIR;
        let (yl, yr) = (out_l[..n].to_vec(), out_r[..n].to_vec());
        let read = |y: &[f32], s: f64| -> f64 {
            let i = libm::floor(s);
            let u = s - i;
            let i = i as i64;
            let at = |j: i64| -> f64 { if j >= 0 && (j as usize) < y.len() { y[j as usize] as f64 } else { 0.0 } };
            let (y0, y1, y2, y3) = (at(i - 1), at(i), at(i + 1), at(i + 2));
            // Catmull-Rom.
            y1 + 0.5 * u * (y2 - y0 + u * (2.0 * y0 - 5.0 * y1 + 4.0 * y2 - y3 + u * (3.0 * (y1 - y2) + y3 - y0)))
        };
        let mut seg = 0usize;
        for i in 0..n {
            let t = i as f64;
            while seg + 1 < path.len() && path[seg + 1].at < t {
                seg += 1;
            }
            let pl = held(place_at(&path[seg..], t));
            let (az, el) = (pl.az * D2R, pl.el * D2R);
            let (ce, se) = (libm::cos(el), libm::sin(el));
            let (x, y, z) = (pl.dist * ce * libm::sin(az), pl.dist * ce * libm::cos(az), pl.dist * se);
            let ff = a * ce * libm::sin(az);
            let dl = hypot3(x + a, y, z) - ff;
            let dr = hypot3(x - a, y, z) + ff;
            out_l[i] = f(read(&yl, t - (dl - d0) * k)) as f32;
            out_r[i] = f(read(&yr, t - (dr - d0) * k)) as f32;
        }
    }

    /// Render one input (a mono channel) or two (a stereo channel's left and right, as two virtual
    /// speakers `spread` degrees apart) along a path into the two ears. Each output holds the
    /// input's length plus `reach(p)` samples; shorter outputs are cut, longer ones end in silence.
    pub fn render(&self, inputs: &[&[f32]], p: &Params, path: &[Point], out_l: &mut [f32], out_r: &mut [f32]) {
        self.render_with(inputs, p, path, out_l, out_r, false);
    }

    /// `render`, with `exact`, working out every moving reflection's ears at its own direction
    /// (the tests' measure of the grid's blend).
    fn render_with(&self, inputs: &[&[f32]], p: &Params, path: &[Point], out_l: &mut [f32], out_r: &mut [f32], exact: bool) {
        out_l.fill(0.0);
        out_r.fill(0.0);
        let stereo = inputs.len() > 1;
        let n = if stereo { inputs[0].len().min(inputs[1].len()) } else { inputs.first().map_or(0, |x| x.len()) };
        if n == 0 || path.is_empty() {
            return;
        }
        let inputs = &inputs[..if stereo { 2 } else { 1 }];
        // The bass anchor: what lies below it is taken out here and added to both ears at the end.
        let anchor = if p.anchor > 41.0 { p.anchor } else { 0.0 };
        let lows: Vec<Vec<f32>> = if anchor > 0.0 {
            let c = biquad(true, anchor, self.rate, 0.707);
            inputs
                .iter()
                .map(|x| {
                    let mut v = x[..n].to_vec();
                    zero_phase(&mut v, &c);
                    v
                })
                .collect()
        } else {
            Vec::new()
        };
        let x = |c: usize, i: usize| -> f64 {
            if lows.is_empty() {
                inputs[c][i] as f64
            } else {
                f(inputs[c][i] as f64 - lows[c][i] as f64)
            }
        };
        let still = path.windows(2).all(|w| w[0].place == w[1].place);
        if still {
            self.render_still(n, &x, stereo, p, held(path[0].place), out_l, out_r);
        } else {
            self.render_moving(n, &x, stereo, p, path, out_l, out_r, exact);
        }
        if !lows.is_empty() {
            for i in 0..n.min(out_l.len()).min(out_r.len()) {
                let l = if stereo { (lows[0][i] as f64 + lows[1][i] as f64) / 2.0 } else { lows[0][i] as f64 * FRAC_1_SQRT_2 };
                out_l[i] = (out_l[i] as f64 + l) as f32;
                out_r[i] = (out_r[i] as f64 + l) as f32;
            }
        }
        if p.doppler && !still {
            self.doppler(path, p, out_l, out_r);
        }
    }

    /// A still source: each virtual source's whole response (direct, reflections, tail) at its
    /// place, as the artifact builds it, run over the input.
    fn render_still(&self, n: usize, x: &dyn Fn(usize, usize) -> f64, stereo: bool, p: &Params, place: Place, out_l: &mut [f32], out_r: &mut [f32]) {
        let set = self.set(p);
        let (lh, le) = (self.lh(p), self.early_len(p));
        let room = Self::room_on(p);
        let (el, dist) = (place.el, place.dist);
        let azs: Vec<f64> = if stereo { vec![place.az - p.spread / 2.0, place.az + p.spread / 2.0] } else { vec![place.az] };
        // Each virtual source's ears and their gain to unit energy, its reflections, and for the
        // level, the reflections' energy here and at 1.2 m in the same direction.
        let (mut e_cur, mut e_ref) = (0.0, 0.0);
        let (mut ql, mut qr) = (vec![0.0; le], vec![0.0; le]);
        let srcs: Vec<(Ears, f64, Vec<f64>, Vec<f64>)> = azs
            .iter()
            .map(|&az| {
                let e = self.ears(set, az, el, p, dist, 0.0);
                let gn = unit(&e);
                let (mut rl, mut rr) = if room { (vec![0.0; le], vec![0.0; le]) } else { (Vec::new(), Vec::new()) };
                if room {
                    let es = self.reflect(set, p, az, el, dist, gn, None, &mut rl, &mut rr);
                    e_cur += es;
                    e_ref += if p.cues && dist != DIST_REF { self.reflect_ref(set, p, az, el, None, &mut ql, &mut qr) } else { es };
                }
                (e, gn, rl, rr)
            })
            .collect();
        let gain = level(p, stereo, dist, e_cur, e_ref);
        let gdist = if p.cues { 1.0 / libm::fmax(dist, 0.3) } else { 1.0 };
        let tail = if room { Some(make_tail(&room_of(p.room_size), p.room, p.seed, self.rate)) } else { None };
        let hs: Vec<(Vec<f64>, Vec<f64>)> = srcs
            .iter()
            .map(|(e, gn, rl, rr)| {
                let (mut hl, mut hr) = (vec![0.0; lh], vec![0.0; lh]);
                self.add_pair(e, e.itd, 0.0, gn * gdist * gain, &mut hl, &mut hr);
                for i in 0..rl.len().min(lh) {
                    hl[i] += rl[i] * gain;
                    hr[i] += rr[i] * gain;
                }
                if let Some((tl, tr)) = &tail {
                    let g = if stereo { FRAC_1_SQRT_2 } else { 1.0 } * gain;
                    for i in 0..tl.len().min(lh) {
                        hl[i] += tl[i] * g;
                        hr[i] += tr[i] * g;
                    }
                }
                (hl, hr)
            })
            .collect();
        self.convolve(n, x, &hs, lh, out_l, out_r, false);
    }

    /// Convolve the inputs (`x(c, i)` for i below `n`) with their responses (one per input, both
    /// ears) in long blocks, and write the sum, advanced by the base delay, into the outputs: in
    /// place of what they hold, or added to it with `add`.
    fn convolve(&self, n: usize, x: &dyn Fn(usize, usize) -> f64, hs: &[(Vec<f64>, Vec<f64>)], lh: usize, out_l: &mut [f32], out_r: &mut [f32], add: bool) {
        let mut nf = 4096;
        while nf < 2 * lh {
            nf <<= 1;
        }
        let fft = Fft::new(nf);
        let blk = nf - lh + 1;
        // One spectrum holds both ears: H = H_L + i·H_R. The input is real, so the product's
        // inverse holds the left ear in its real part and the right in its imaginary part.
        let spec: Vec<(Vec<f64>, Vec<f64>)> = hs
            .iter()
            .map(|(hl, hr)| {
                let (mut re, mut im) = (vec![0.0; nf], vec![0.0; nf]);
                re[..lh].copy_from_slice(&hl[..lh]);
                im[..lh].copy_from_slice(&hr[..lh]);
                fft.run(&mut re, &mut im, false);
                (re, im)
            })
            .collect();
        let (mut yr, mut yi) = (vec![0.0; nf], vec![0.0; nf]);
        let (mut xr, mut xi) = (vec![0.0; nf], vec![0.0; nf]);
        let (mut cl, mut cr) = (vec![0.0; nf], vec![0.0; nf]);
        let base = self.base as usize;
        let out_n = out_l.len().min(out_r.len());
        let mut emit = |pos: usize, l: f64, r: f64| {
            if pos < base || pos - base >= out_n {
                return;
            }
            let at = pos - base;
            if add {
                out_l[at] = (out_l[at] as f64 + l) as f32;
                out_r[at] = (out_r[at] as f64 + r) as f32;
            } else {
                out_l[at] = l as f32;
                out_r[at] = r as f32;
            }
        };
        let mut start = 0;
        while start < n {
            let len = blk.min(n - start);
            yr.fill(0.0);
            yi.fill(0.0);
            let mut any = false;
            for (c, (hre, him)) in spec.iter().enumerate() {
                xr.fill(0.0);
                xi.fill(0.0);
                let mut some = false;
                for i in 0..len {
                    let v = x(c, start + i);
                    xr[i] = v;
                    some |= v != 0.0;
                }
                if !some {
                    continue;
                }
                any = true;
                fft.run(&mut xr, &mut xi, false);
                for k in 0..nf {
                    yr[k] += xr[k] * hre[k] - xi[k] * him[k];
                    yi[k] += xr[k] * him[k] + xi[k] * hre[k];
                }
            }
            if any {
                fft.run(&mut yr, &mut yi, true);
                for i in 0..nf {
                    cl[i] += yr[i];
                    cr[i] += yi[i];
                }
            }
            // What lies before the next block's start is final.
            for i in 0..blk {
                emit(start + i, cl[i], cr[i]);
            }
            cl.copy_within(blk.., 0);
            cr.copy_within(blk.., 0);
            for i in nf - blk..nf {
                cl[i] = 0.0;
                cr[i] = 0.0;
            }
            start += blk;
        }
        for i in 0..nf - blk {
            emit(start + i, cl[i], cr[i]);
        }
    }

    /// A moving source: 20 ms blocks overlapping by half, each through the direct sound and the
    /// reflections for its own place (the reflections run in parts of the block's length, so they
    /// cost one short transform each), then the tail over the whole input at each block's level.
    /// A block whose place holds still over its whole length is heard exactly as a still source.
    /// While the place moves, each reflection's ears are blended from a grid of 5° and 5 % kept for
    /// the blocks that follow; the direct sound, and the reflections' delays, gains and interaural
    /// delays, follow the place exactly.
    fn render_moving(&self, n: usize, x: &dyn Fn(usize, usize) -> f64, stereo: bool, p: &Params, path: &[Point], out_l: &mut [f32], out_r: &mut [f32], exact: bool) {
        let set = self.set(p);
        let room = Self::room_on(p);
        let (b, nf) = (self.block, self.n);
        let hop = b / 2;
        let lh = self.lh(p);
        // The direct pair's length: within one block; without a room, the artifact's whole length.
        let ld = if room { b } else { lh.min(b) };
        let le = if room { self.early_len(p) } else { 0 };
        let kp = le.div_ceil(b);
        let ring = 2 * kp.max(1);
        let srcs = if stereo { 2 } else { 1 };
        let half = p.spread / 2.0;
        let src_az = |az: f64, s: usize| if !stereo { az } else if s == 0 { az - half } else { az + half };
        let gdist = |d: f64| if p.cues { 1.0 / libm::fmax(d, 0.3) } else { 1.0 };
        let raw = |t: i64| held(place_at(path, t as f64));
        // Frequency-domain sums for the output blocks still open: block j's product with
        // partition q of a response lands on output block j + 2q (partitions are two hops long).
        let mut acc_re = vec![0.0; ring * nf];
        let mut acc_im = vec![0.0; ring * nf];
        let mut dirty = vec![false; ring];
        let (mut xr, mut xi) = (vec![0.0; nf], vec![0.0; nf]);
        let (mut tl, mut tr) = (vec![0.0; nf], vec![0.0; nf]);
        let mut direct: Vec<(Vec<f64>, Vec<f64>)> = (0..srcs).map(|_| (vec![0.0; nf], vec![0.0; nf])).collect();
        let mut early: Vec<Vec<(Vec<f64>, Vec<f64>)>> = (0..srcs).map(|_| (0..kp).map(|_| (vec![0.0; nf], vec![0.0; nf])).collect()).collect();
        let mut cache = EarCache::new(self.lir);
        // The place (and whether it held still) the responses were last worked out for.
        let mut last_place: Option<(Place, bool)> = None;
        let (mut e_cur, mut e_ref) = (0.0, 0.0);
        let (mut cl, mut cr) = (vec![0.0; nf], vec![0.0; nf]);
        let base = self.base as i64;
        let out_n = out_l.len().min(out_r.len()) as i64;
        let win = &self.win;
        // The blocks that hold input, then those that only flush the reflections still open.
        let last_in = n.div_ceil(hop);
        let last = last_in + 2 * kp.saturating_sub(1);
        let mut levels = vec![0.0; last_in + 1];
        let (mut hl, mut hr) = (vec![0.0; nf], vec![0.0; nf]);
        let (mut bl, mut br) = (vec![0.0; le], vec![0.0; le]);
        let (mut ql, mut qr) = (vec![0.0; le], vec![0.0; le]);
        for j in 0..=last {
            let start = j as i64 * hop as i64 - hop as i64;
            let slot = j % ring;
            if j <= last_in && start < n as i64 {
                let pl = raw(start + hop as i64);
                let still = raw(start) == pl && raw(start + b as i64) == pl;
                if last_place != Some((pl, still)) {
                    e_cur = 0.0;
                    e_ref = 0.0;
                    for s in 0..srcs {
                        let az = src_az(pl.az, s);
                        let e = self.ears(set, az, pl.el, p, pl.dist, 0.0);
                        let gn = unit(&e);
                        hl.fill(0.0);
                        hr.fill(0.0);
                        self.add_pair(&e, e.itd, 0.0, gn * gdist(pl.dist), &mut hl[..ld], &mut hr[..ld]);
                        let (re, im) = &mut direct[s];
                        re.copy_from_slice(&hl);
                        im.copy_from_slice(&hr);
                        self.fft.run(re, im, false);
                        if room {
                            let es = self.reflect(set, p, az, pl.el, pl.dist, gn, if still || exact { None } else { Some(&mut cache) }, &mut bl, &mut br);
                            e_cur += es;
                            e_ref += if p.cues && pl.dist != DIST_REF { self.reflect_ref(set, p, az, pl.el, if still || exact { None } else { Some(&mut cache) }, &mut ql, &mut qr) } else { es };
                            for q in 0..kp {
                                let (re, im) = &mut early[s][q];
                                re.fill(0.0);
                                im.fill(0.0);
                                let (a, z) = (q * b, ((q + 1) * b).min(le));
                                re[..z - a].copy_from_slice(&bl[a..z]);
                                im[..z - a].copy_from_slice(&br[a..z]);
                                self.fft.run(re, im, false);
                            }
                        }
                    }
                    last_place = Some((pl, still));
                }
                let gain = level(p, stereo, pl.dist, e_cur, e_ref);
                levels[j] = gain;
                for s in 0..srcs {
                    xr.fill(0.0);
                    xi.fill(0.0);
                    let mut any = false;
                    for i in 0..b {
                        let at = start + i as i64;
                        if at >= 0 && (at as usize) < n {
                            let v = x(s, at as usize) * win[i] * gain;
                            xr[i] = v;
                            any |= v != 0.0;
                        }
                    }
                    if !any {
                        continue;
                    }
                    self.fft.run(&mut xr, &mut xi, false);
                    for q in 0..kp.max(1) {
                        let o = ((j + 2 * q) % ring) * nf;
                        dirty[(j + 2 * q) % ring] = true;
                        let (dre, dim) = &direct[s];
                        for k in 0..nf {
                            let (mut hre, mut him) = if q == 0 { (dre[k], dim[k]) } else { (0.0, 0.0) };
                            if room {
                                hre += early[s][q].0[k];
                                him += early[s][q].1[k];
                            }
                            acc_re[o + k] += xr[k] * hre - xi[k] * him;
                            acc_im[o + k] += xr[k] * him + xi[k] * hre;
                        }
                    }
                }
            }
            if dirty[slot] {
                let o = slot * nf;
                tl.copy_from_slice(&acc_re[o..o + nf]);
                tr.copy_from_slice(&acc_im[o..o + nf]);
                self.fft.run(&mut tl, &mut tr, true);
                for i in 0..nf {
                    cl[i] += tl[i];
                    cr[i] += tr[i];
                }
                acc_re[o..o + nf].fill(0.0);
                acc_im[o..o + nf].fill(0.0);
                dirty[slot] = false;
            }
            // What lies before the next block's start is final.
            for i in 0..hop {
                let at = start + i as i64 - base;
                if at >= 0 && at < out_n {
                    out_l[at as usize] = cl[i] as f32;
                    out_r[at as usize] = cr[i] as f32;
                }
            }
            cl.copy_within(hop.., 0);
            cr.copy_within(hop.., 0);
            for i in nf - hop..nf {
                cl[i] = 0.0;
                cr[i] = 0.0;
            }
        }
        let start = (last as i64 + 1) * hop as i64 - hop as i64;
        for i in 0..nf - hop {
            let at = start + i as i64 - base;
            if at >= 0 && at < out_n {
                out_l[at as usize] = cl[i] as f32;
                out_r[at as usize] = cr[i] as f32;
            }
        }
        // The tail is the same in every place: it runs once over the input (a stereo channel's
        // sides each at −3 dB), at each block's level under the blocks' windows.
        if room {
            let (tl, tr) = make_tail(&room_of(p.room_size), p.room, p.seed, self.rate);
            let mut hl = vec![0.0; lh];
            let mut hr = vec![0.0; lh];
            let m = tl.len().min(lh);
            hl[..m].copy_from_slice(&tl[..m]);
            hr[..m].copy_from_slice(&tr[..m]);
            let g = if stereo { FRAC_1_SQRT_2 } else { 1.0 };
            let lv = |i: usize| {
                let j1 = i / hop + 1;
                let s1 = (j1 * hop - hop) as i64;
                let w1 = win[(i as i64 - s1) as usize];
                let w0 = win[(i as i64 - s1 + hop as i64) as usize];
                w1 * levels.get(j1).copied().unwrap_or(0.0) + w0 * levels.get(j1 - 1).copied().unwrap_or(0.0)
            };
            let mix = |_c: usize, i: usize| if stereo { g * (x(0, i) + x(1, i)) * lv(i) } else { x(0, i) * lv(i) };
            self.convolve(n, &mix, &[(hl, hr)], lh, out_l, out_r, true);
        }
    }

    /// The window's readouts for a place (the artifact's `shapeMeta`).
    pub fn meta(&self, p: &Params, place: Place) -> Meta {
        let set = self.set(p);
        let place = held(place);
        let el = place.el;
        let sh = self.shape(set, place.az, el, p, place.dist, 0.0);
        let sample = |a: &[f64; NB], fr: f64| {
            let q = clamp(fr * NFFT as f64 / FSR, 0.0, NB as f64 - 1.001);
            let i = libm::floor(q) as usize;
            a[i] * (1.0 - (q - i as f64)) + a[i + 1] * (q - i as f64)
        };
        let mut ild = [0.0; 48];
        let mut col = [0.0; 48];
        for i in 0..48 {
            let fr = meta_freq(i);
            let (l, r) = (sample(&sh.l, fr), sample(&sh.r, fr));
            ild[i] = f(l - r);
            col[i] = f((l + r) / 2.0);
        }
        let mi = self.shape(set, 180.0 - place.az, el, p, place.dist, 0.0);
        let (mut s, mut cnt) = (0.0, 0.0);
        let bin = FSR / NFFT as f64;
        let (k0, k1) = (libm::round(2000.0 / bin) as usize, libm::round(10_000.0 / bin) as usize);
        for k in k0..=k1 {
            s += libm::fabs(sh.l[k] - mi.l[k]) + libm::fabs(sh.r[k] - mi.r[k]);
            cnt += 2.0;
        }
        Meta { itd_us: sh.itd / FSR * 1e6, ild, col, fbc: s / cnt }
    }
}

/// The artifact's `iacc`: the interaural cross-correlation below about 6 kHz (the ears averaged in
/// fours), over half-second windows within ±1 ms, weighted by each window's energy. 1 for silence.
pub fn iacc(l: &[f32], r: &[f32], fs: f64) -> f64 {
    // The artifact averages fours at 48 kHz (below about 6 kHz); other rates keep that band.
    let dec = (libm::round(fs / 12_000.0) as usize).max(1);
    let n = l.len().min(r.len()) / dec;
    let mean = |x: &[f32], i: usize| {
        let mut s = 0.0;
        for j in 0..dec {
            s += x[i * dec + j] as f64;
        }
        f(s / dec as f64)
    };
    let a: Vec<f64> = (0..n).map(|i| mean(l, i)).collect();
    let b: Vec<f64> = (0..n).map(|i| mean(r, i)).collect();
    let f2 = fs / dec as f64;
    let lag = libm::round(0.001 * f2) as i64;
    let win = libm::round(0.5 * f2) as usize;
    if win == 0 {
        return 1.0;
    }
    let (mut res, mut ws) = (0.0, 0.0);
    let mut s0 = 0;
    while s0 + win <= n {
        let (mut ea, mut eb) = (0.0, 0.0);
        for i in s0..s0 + win {
            ea += a[i] * a[i];
            eb += b[i] * b[i];
        }
        if ea * eb >= 1e-14 {
            let mut best: f64 = 0.0;
            for lg in -lag..=lag {
                let i0 = (s0 as i64).max(-lg);
                let i1 = ((s0 + win) as i64).min(n as i64 - lg);
                let mut c = 0.0;
                let mut i = i0;
                while i < i1 {
                    c += a[i as usize] * b[(i + lg) as usize];
                    i += 1;
                }
                let c = libm::fabs(c);
                if c > best {
                    best = c;
                }
            }
            let w = ea + eb;
            res += libm::fmin(1.0, best / libm::sqrt(ea * eb)) * w;
            ws += w;
        }
        s0 += win;
    }
    if ws > 0.0 {
        res / ws
    } else {
        1.0
    }
}

/// The stand-in heard while a binaural render is not ready or while the puck is being ridden
/// (design chat p. 80: "a lightweight preview applies only the time and level differences
/// between the ears, with simple head-shadow filtering"). A spherical head (radius 8.75 cm,
/// sound at 343 m/s): the far ear is delayed by Woodworth's interaural delay for the lateral
/// angle, and each ear goes through Brown and Duda's one-pole, one-zero head-shadow filter for
/// its angle to the source (α from 2 facing the ear to 0.1 at 150° away). Height narrows the
/// lateral angle. A source behind is shaded at the top in both ears (owner's notes, 2026-12-10:
/// the head shadow was "applied indiscriminately from direction"), as the final render's measured
/// head shades it, so front and back differ. Distance keeps the level, as in the final render; the
/// pair keeps one energy in every direction, scaled so a source ahead matches the final render.
/// It keeps its delay line and filter state across blocks; parameters are read every 0.667 ms
/// on the project's clock and glide in between, so block size never changes the result.
pub struct Standin {
    rate: f64,
    step: f64,
    ring: [f64; STANDIN_RING],
    w: usize,
    /// Each ear's head-shadow filter: last input and last output.
    zl: (f64, f64),
    zr: (f64, f64),
}

const STANDIN_RING: usize = 512;
const HEAD_RADIUS: f64 = 0.0875;
const SOUND_SPEED: f64 = 343.0;
const SHADOW_MIN: f64 = 0.1;
const SHADOW_MIN_DEG: f64 = 150.0;
/// Calibrated against the final render: ahead at 1.2 m, broad signal, same total level.
const STANDIN_SCALE: f64 = 0.944;
/// How often the place is read (0.667 ms: 32 samples at 48 kHz); the settings glide in between.
const STANDIN_STEP_MS: f64 = 32.0 / 48.0;
/// How much a source straight behind loses at the top, in dB, in both ears (scaled by how far
/// behind it is). Calibrated against the final render: 150° against 30°, 4 to 8 kHz.
const REAR_DB: f64 = 6.0;
/// How long a channel takes to pass from the stand-in to its render, or from one render to the
/// next, when one replaces the other during playback (the render's own block length).
pub const SWITCH_MS: f64 = BLOCK_MS;

/// The stand-in's settings for a place: each ear's delay in samples, each ear's shadow α, and the
/// level.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StandinParams {
    pub delay_l: f64,
    pub delay_r: f64,
    pub alpha_l: f64,
    pub alpha_r: f64,
    pub gain: f64,
}

pub fn standin_params(p: Place, rate: f64) -> StandinParams {
    let x = clamp(libm::sin(p.az * PI / 180.0) * libm::cos(p.el * PI / 180.0), -1.0, 1.0);
    let lat = libm::fabs(libm::asin(x));
    let tau = clamp(HEAD_RADIUS / SOUND_SPEED * (lat + libm::sin(lat)) * rate, 0.0, (STANDIN_RING - 2) as f64);
    let alpha = |cos_to_ear: f64| {
        let theta = libm::acos(clamp(cos_to_ear, -1.0, 1.0)) * 180.0 / PI;
        (1.0 + SHADOW_MIN / 2.0) + (1.0 - SHADOW_MIN / 2.0) * libm::cos(theta / SHADOW_MIN_DEG * PI)
    };
    // Behind: 1 straight behind at ear height, 0 anywhere ahead of the ears' line.
    let rear = libm::fmax(0.0, -libm::cos(p.az * PI / 180.0) * libm::cos(p.el * PI / 180.0));
    let shade = libm::pow(10.0, -REAR_DB * rear / 20.0);
    let (alpha_l, alpha_r) = (alpha(-x) * shade, alpha(x) * shade);
    // The pair keeps the same energy in every direction, as the final render's pair does: the
    // shadow's power averaged over 24 frequencies spaced evenly in pitch from 100 Hz to 12 kHz.
    let mut e = 0.0;
    for k in 0..24 {
        let wt = 2.0 * PI * 100.0 * libm::pow(120.0, k as f64 / 23.0) * HEAD_RADIUS / (2.0 * SOUND_SPEED);
        for a in [alpha_l, alpha_r] {
            e += (1.0 + a * a * wt * wt) / (1.0 + wt * wt);
        }
    }
    let norm = 1.0 / libm::sqrt(e / 24.0);
    StandinParams {
        delay_l: if x > 0.0 { tau } else { 0.0 },
        delay_r: if x < 0.0 { tau } else { 0.0 },
        alpha_l,
        alpha_r,
        gain: STANDIN_SCALE * norm,
    }
}

impl Standin {
    pub fn new(rate: f64) -> Self {
        let rate = if rate.is_finite() && rate > 0.0 { rate } else { 48_000.0 };
        Standin { rate, step: libm::fmax(libm::round(STANDIN_STEP_MS * rate / 1000.0), 1.0), ring: [0.0; STANDIN_RING], w: 0, zl: (0.0, 0.0), zr: (0.0, 0.0) }
    }

    /// Clear the state, as after a jump.
    pub fn reset(&mut self) {
        self.ring = [0.0; STANDIN_RING];
        self.w = 0;
        self.zl = (0.0, 0.0);
        self.zr = (0.0, 0.0);
    }

    /// Add the mono `x`, which starts at sample `from` of the project, into both ears at `gain`.
    pub fn add(&mut self, x: &[f32], out_l: &mut [f32], out_r: &mut [f32], gain: f64, path: &[Point], from: f64) {
        let n = x.len().min(out_l.len()).min(out_r.len());
        let tk = HEAD_RADIUS * self.rate / SOUND_SPEED;
        let at = |t: f64| standin_params(place_at(path, t), self.rate);
        let step = self.step;
        let mut seg = libm::floor(from / step) * step;
        let (mut a, mut b) = (at(seg), at(seg + step));
        for i in 0..n {
            let t = from + i as f64;
            if t >= seg + step {
                seg = libm::floor(t / step) * step;
                a = at(seg);
                b = at(seg + step);
            }
            let u = (t - seg) / step;
            let lerp = |p: f64, q: f64| p + (q - p) * u;
            self.ring[self.w] = x[i] as f64;
            let ear = |ring: &[f64; STANDIN_RING], w: usize, d: f64| {
                let id = libm::floor(d);
                let f = d - id;
                let k = id as usize;
                let s0 = ring[(w + STANDIN_RING - k) % STANDIN_RING];
                let s1 = ring[(w + STANDIN_RING - k - 1) % STANDIN_RING];
                s0 + (s1 - s0) * f
            };
            let el = ear(&self.ring, self.w, lerp(a.delay_l, b.delay_l));
            let er = ear(&self.ring, self.w, lerp(a.delay_r, b.delay_r));
            let shadow = |z: &mut (f64, f64), v: f64, alpha: f64| {
                let d = 1.0 + tk;
                let y = ((1.0 + alpha * tk) * v + (1.0 - alpha * tk) * z.0 - (1.0 - tk) * z.1) / d;
                *z = (v, y);
                y
            };
            let yl = shadow(&mut self.zl, el, lerp(a.alpha_l, b.alpha_l));
            let yr = shadow(&mut self.zr, er, lerp(a.alpha_r, b.alpha_r));
            let g = gain * lerp(a.gain, b.gain);
            out_l[i] = (out_l[i] as f64 + yl * g) as f32;
            out_r[i] = (out_r[i] as f64 + yr * g) as f32;
            self.w = (self.w + 1) % STANDIN_RING;
        }
    }
}

/// Pass from one rendering of a channel to another while it plays: `old` becomes `new` over `len`
/// samples from project sample `at`, on a raised-cosine curve (the two are the same source, so
/// their gains sum to one). `old` starts at project sample `from`; before `at` it is kept, after
/// `at + len` it is `new`.
pub fn switch_fade(old: &mut [f32], new: &[f32], from: f64, at: f64, len: f64) {
    let n = old.len().min(new.len());
    for i in 0..n {
        let w = switch_weight(from + i as f64, at, len);
        old[i] = (old[i] as f64 * (1.0 - w) + new[i] as f64 * w) as f32;
    }
}

/// How far a switch that began at project sample `at` has gone at sample `t`: 0 to 1 over `len`
/// samples on the raised-cosine curve `switch_fade` uses.
pub fn switch_weight(t: f64, at: f64, len: f64) -> f64 {
    let len = if len.is_finite() && len >= 1.0 { len } else { 1.0 };
    let u = clamp((t - at) / len, 0.0, 1.0);
    0.5 - 0.5 * libm::cos(PI * u)
}


#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use dsp_core::signal::Rng;

    fn energy(x: &[f32]) -> f64 {
        x.iter().map(|&v| (v as f64) * (v as f64)).sum()
    }

    fn noise(n: usize, seed: u64) -> Vec<f32> {
        let mut r = Rng::new(seed);
        (0..n).map(|_| (0.25 * r.next_f64()) as f32).collect()
    }

    fn onset(x: &[f32]) -> usize {
        let peak = x.iter().fold(0f32, |m, v| m.max(v.abs()));
        x.iter().position(|v| v.abs() > peak * 0.2).unwrap_or(0)
    }

    /// The power of x between two frequencies, in dB (whole-signal FFT).
    fn band_db(x: &[f32], rate: f64, lo: f64, hi: f64) -> f64 {
        let mut n = 1;
        while n < x.len() {
            n <<= 1;
        }
        let f = crate::noise::Fft::new(n);
        // A Hann window, so a tone's own leakage does not read as clicks.
        let m = x.len() as f64;
        let mut re: Vec<f64> = x.iter().enumerate().map(|(i, &v)| v as f64 * (0.5 - 0.5 * libm::cos(2.0 * PI * (i as f64 + 0.5) / m))).collect();
        re.resize(n, 0.0);
        let mut im = vec![0f64; n];
        f.run(&mut re, &mut im, false);
        let mut e = 1e-30;
        for k in 1..n / 2 {
            let fk = k as f64 * rate / n as f64;
            if fk >= lo && fk < hi {
                e += re[k] * re[k] + im[k] * im[k];
            }
        }
        10.0 * libm::log10(e)
    }

    fn sine(f: f64, n: usize, rate: f64) -> Vec<f32> {
        (0..n).map(|i| (0.25 * libm::sin(2.0 * PI * f * i as f64 / rate)) as f32).collect()
    }

    /// Energy of both ears summed in a band, in dB.
    fn ears_db(l: &[f32], r: &[f32], rate: f64, lo: f64, hi: f64) -> f64 {
        10.0 * libm::log10(libm::pow(10.0, band_db(l, rate, lo, hi) / 10.0) + libm::pow(10.0, band_db(r, rate, lo, hi) / 10.0))
    }

    fn at(az: f64, el: f64, dist: f64) -> [Point; 1] {
        [Point { at: 0.0, place: Place { az, el, dist } }]
    }

    fn dry() -> Params {
        Params { room: 0.0, ..DEFAULTS }
    }

    fn render(r: &Renderer, x: &[&[f32]], p: &Params, path: &[Point]) -> (Vec<f32>, Vec<f32>) {
        let n = x[0].len() + r.reach(p);
        let (mut l, mut rr) = (vec![0f32; n], vec![0f32; n]);
        r.render(x, p, path, &mut l, &mut rr);
        (l, rr)
    }

    // Owner's notes, 2026-12-10: "Binaural audio rendering is glitchy". A 500 Hz tone swept from
    // ahead to behind in 2 s: before the overlapping blocks, each 20 ms block switched response
    // at its edge and the energy above 4 kHz stood at -61.5 dB of the whole (-150 dB still). Now
    // the reflections move too, so the room is swept with the source.
    #[test]
    fn a_moving_source_renders_without_clicks_with_and_without_the_room() {
        for rate in [44_100.0, 48_000.0] {
            let r = Renderer::new(rate);
            let n = (2.0 * rate) as usize;
            let x = sine(500.0, n, rate);
            let moving = [Point { at: 0.0, place: Place { az: 0.0, el: 0.0, dist: 1.2 } }, Point { at: n as f64, place: Place { az: 180.0, el: 0.0, dist: 1.2 } }];
            for p in [dry(), DEFAULTS] {
                let (l, rr) = render(&r, &[&x], &p, &moving);
                let (a, b) = (n / 20, n - n / 20);
                let hf = ears_db(&l[a..b], &rr[a..b], rate, 4_000.0, 20_000.0) - ears_db(&l[a..b], &rr[a..b], rate, 20.0, rate / 2.0);
                std::println!("REPORT clicks at {rate}, room {}: energy above 4 kHz, moving, {hf:.1} dB of the whole", p.room);
                assert!(hf < -100.0, "moving leaves {hf:.1} dB above 4 kHz at {rate}, room {}", p.room);
            }
        }
    }

    // Owner's notes, 2026-12-10: "Distance corresponds to unwanted gain-changes". The artifact's
    // direct sound falls as 1 / distance (+12.1 dB at 0.3 m, -18.4 dB at 10 m against 1.2 m); here
    // the whole response keeps the level of 1.2 m, with or without the room, while the artifact's
    // distance cues remain: air softens the top and the room grows against the direct sound.
    #[test]
    fn distance_keeps_the_level_and_keeps_the_artifacts_distance_cues() {
        let rate = 48_000.0;
        let r = Renderer::new(rate);
        let nz = noise(48_000, 9);
        for p in [dry(), DEFAULTS] {
            let get = |d: f64| render(&r, &[&nz], &p, &at(30.0, 0.0, d));
            let (l0, r0) = get(1.2);
            let whole = |l: &[f32], rr: &[f32]| ears_db(l, rr, rate, 20.0, 24_000.0);
            for d in [0.3, 0.6, 3.0, 10.0] {
                let (l, rr) = get(d);
                let w = whole(&l, &rr) - whole(&l0, &r0);
                let cols: Vec<f64> = [(100.0, 1_000.0), (1_000.0, 4_000.0), (8_000.0, 16_000.0)].iter().map(|&(lo, hi)| ears_db(&l, &rr, rate, lo, hi) - ears_db(&l0, &r0, rate, lo, hi)).collect();
                std::println!("REPORT distance {d} m against 1.2 m, room {}: whole {w:+.2} dB; 100 Hz-1k, 1-4k, 8-16k: {:+.2} {:+.2} {:+.2} dB", p.room, cols[0], cols[1], cols[2]);
                assert!(w.abs() < 1.0, "{d} m changes the whole level by {w:.2} dB, room {}", p.room);
            }
            // Air: the direct sound's top softens with distance (the room's tail, as in the
            // artifact, is not softened, so with the room it fills the top in again).
            let (l, rr) = get(10.0);
            let top = |l: &[f32], r: &[f32]| ears_db(l, r, rate, 8_000.0, 16_000.0) - whole(l, r);
            let soft = top(&l, &rr) - top(&l0, &r0);
            std::println!("REPORT air, room {}: 10 m against 1.2 m above 8 kHz, {soft:+.1} dB of the whole", p.room);
            if p.room == 0.0 {
                assert!(soft < -1.0, "10 m against 1.2 m above 8 kHz: {soft:.1} dB");
            }
        }
        // The room grows against the direct sound with distance: the energy after 20 ms, against
        // the whole, from an impulse.
        let mut click = vec![0f32; 24_000];
        click[100] = 1.0;
        let late = |d: f64| {
            let (l, rr) = render(&r, &[&click], &DEFAULTS, &at(30.0, 0.0, d));
            let cut = 100 + 960;
            10.0 * libm::log10((energy(&l[cut..]) + energy(&rr[cut..])) / (energy(&l) + energy(&rr)))
        };
        let (near, far) = (late(0.6), late(5.0));
        std::println!("REPORT room against the whole after 20 ms: 0.6 m {near:.1} dB, 5 m {far:.1} dB");
        assert!(far > near + 3.0, "the room against the direct sound: 0.6 m {near:.1} dB, 5 m {far:.1} dB");
        // Distance cues off: distance changes nothing at all.
        let off = Params { cues: false, ..DEFAULTS };
        let (b, _) = render(&r, &[&nz], &off, &at(30.0, 0.0, 6.0));
        let (c, _) = render(&r, &[&nz], &off, &at(30.0, 0.0, 1.2));
        let near_far = 10.0 * libm::log10(energy(&b) / energy(&c));
        assert!(near_far.abs() < 1.0, "without distance cues 6 m against 1.2 m: {near_far:.2} dB");
    }

    // Owner's notes, 2026-12-10: the head shadow was "applied indiscriminately from direction".
    // Before, the stand-in played 150° exactly as 30° (0.0 dB in every band).
    #[test]
    fn front_and_back_differ_in_the_render_and_the_stand_in() {
        let rate = 48_000.0;
        let r = Renderer::new(rate);
        let nz = noise(48_000, 9);
        for (name, use_standin) in [("final", false), ("stand-in", true)] {
            let get = |az: f64| {
                if use_standin {
                    standin(&nz, &at(az, 0.0, 1.2), rate, &[128])
                } else {
                    let (l, rr) = render(&r, &[&nz], &dry(), &at(az, 0.0, 1.2));
                    (l[..nz.len()].to_vec(), rr[..nz.len()].to_vec())
                }
            };
            let ((fl, fr), (bl, br)) = (get(30.0), get(150.0));
            let cols: Vec<f64> = [(200.0, 1_000.0), (1_000.0, 4_000.0), (4_000.0, 8_000.0), (8_000.0, 16_000.0)].iter().map(|&(lo, hi)| ears_db(&bl, &br, rate, lo, hi) - ears_db(&fl, &fr, rate, lo, hi)).collect();
            std::println!("REPORT front/back ({name}, 150° against 30°, 200 Hz-1k, 1-4k, 4-8k, 8-16k): {:+.1} {:+.1} {:+.1} {:+.1} dB", cols[0], cols[1], cols[2], cols[3]);
            assert!(cols[2] < -2.0, "{name}: behind is darker at 4 to 8 kHz: {:.1} dB", cols[2]);
        }
        // Ahead, the stand-in stays close to the final render's tone.
        let (sl, sr) = standin(&nz, &at(0.0, 0.0, 1.2), rate, &[128]);
        let (fl, fr) = render(&r, &[&nz], &dry(), &at(0.0, 0.0, 1.2));
        for (lo, hi) in [(200.0, 1_000.0), (1_000.0, 4_000.0), (4_000.0, 8_000.0), (8_000.0, 16_000.0)] {
            let d = ears_db(&sl, &sr, rate, lo, hi) - ears_db(&fl[..nz.len()], &fr[..nz.len()], rate, lo, hi);
            std::println!("REPORT stand-in against final ahead, {lo}-{hi} Hz: {d:+.1} dB");
            assert!(d.abs() < 2.0, "{lo}-{hi} Hz: {d:.1} dB");
        }
    }

    #[test]
    fn a_switch_fades_from_one_rendering_to_the_other_in_any_blocks() {
        let old: Vec<f32> = (0..2_000).map(|i| (i % 7) as f32 * 0.1).collect();
        let new: Vec<f32> = (0..2_000).map(|i| -((i % 5) as f32) * 0.1).collect();
        // Whole, from project sample 10 000; the switch at 10 500 over 960 samples.
        let mut a = old.clone();
        switch_fade(&mut a, &new, 10_000.0, 10_500.0, 960.0);
        assert_eq!(&a[..500], &old[..500]);
        assert_eq!(&a[1_460..], &new[1_460..]);
        assert!(a[500..1_460].iter().zip(&old[500..1_460]).any(|(x, y)| x != y));
        // In blocks of 128 it is the same.
        let mut b = old.clone();
        let mut at = 0;
        while at < b.len() {
            let n = 128.min(b.len() - at);
            switch_fade(&mut b[at..at + n], &new[at..at + n], 10_000.0 + at as f64, 10_500.0, 960.0);
            at += n;
        }
        assert_eq!(a, b);
        // Its weight at any sample is `switch_weight`'s: none before, half way at the middle, all
        // after, and the fade is exactly the two weighted by it.
        assert_eq!(switch_weight(10_499.0, 10_500.0, 960.0), 0.0);
        assert!((switch_weight(10_980.0, 10_500.0, 960.0) - 0.5).abs() < 1e-12);
        assert_eq!(switch_weight(11_460.0, 10_500.0, 960.0), 1.0);
        for i in 0..2_000 {
            let w = switch_weight(10_000.0 + i as f64, 10_500.0, 960.0);
            assert_eq!(a[i], (old[i] as f64 * (1.0 - w) + new[i] as f64 * w) as f32);
        }
    }

    // The artifact centres the ears on the dry signal: the nearer ear half the interaural delay
    // early, the further half late.
    #[test]
    fn a_source_on_the_right_is_louder_and_earlier_in_the_right_ear_centred_at_both_rates() {
        for rate in [44_100.0, 48_000.0] {
            let r = Renderer::new(rate);
            let mut click = vec![0f32; (rate * 0.1) as usize];
            click[2000] = 1.0;
            let (l, rr) = render(&r, &[&click], &dry(), &at(90.0, 0.0, 1.2));
            assert!(energy(&rr) > 4.0 * energy(&l), "ILD at {rate}: {} vs {}", energy(&rr), energy(&l));
            let (tl, tr) = (onset(&l), onset(&rr));
            assert!(tr < tl, "the right ear hears it first at {rate}: {tr} vs {tl}");
            let itd_ms = (tl - tr) as f64 * 1000.0 / rate;
            assert!(itd_ms > 0.4 && itd_ms < 0.9, "ITD {itd_ms} ms at {rate}");
            std::println!("REPORT onsets at {rate}: near {tr}, far {tl}");
            assert!(tr < 2000 && tl > 2000, "the ears either side of the dry click: {tr}, {tl}");
            assert!(((tl + tr) as f64 / 2.0 - 2000.0).abs() <= 4.0, "centred on the dry click: {tr}, {tl}");
            // Unit energy at 1.2 m, the level distance keeps: (1 / 1.2)², less what the sinc's
            // fractional delay and the response's end take off.
            let e = energy(&l) + energy(&rr);
            std::println!("REPORT energy at 1.2 m, {rate}: {e:.4} (1 / 1.44 = {:.4})", 1.0 / 1.44);
            assert!((e / (1.0 / 1.44) - 1.0).abs() < 0.06, "{e}");
        }
    }

    #[test]
    fn ahead_is_balanced_and_the_same_recipe_renders_identical_bits() {
        let rate = 48_000.0;
        let r = Renderer::new(rate);
        let x = noise(48_000, 3);
        let path = [Point { at: 0.0, place: Place { az: 0.0, el: 0.0, dist: 1.2 } }, Point { at: 24_000.0, place: Place { az: 300.0, el: 20.0, dist: 2.0 } }];
        let (l, rr) = render(&r, &[&x], &DEFAULTS, &path[..1]);
        let ratio = energy(&l) / energy(&rr);
        assert!(ratio > 0.8 && ratio < 1.25, "ahead is balanced: {ratio}");
        for p in [DEFAULTS, dry(), Params { sphere: true, anchor: 120.0, fb: 1.6, pinna: 0.9, ..DEFAULTS }] {
            let a = render(&r, &[&x], &p, &path);
            let b = render(&Renderer::new(rate), &[&x], &p, &path);
            assert_eq!(a, b);
        }
    }

    #[test]
    fn the_path_takes_the_short_way_round() {
        let path = [Point { at: 0.0, place: Place { az: 350.0, el: 0.0, dist: 1.0 } }, Point { at: 100.0, place: Place { az: 10.0, el: 0.0, dist: 1.0 } }];
        let mid = place_at(&path, 50.0);
        assert!(mid.az.abs() < 1e-9, "350° to 10° passes through 0°: {}", mid.az);
    }

    // A path whose points all stand still renders as a still source, and a moving path renders
    // a stretch where it stands still exactly as a still source, on the reflections' grid or off.
    #[test]
    fn a_moving_path_renders_its_still_stretch_like_a_still_source() {
        let rate = 48_000.0;
        let r = Renderer::new(rate);
        let x = noise(48_000, 4);
        for place in [Place { az: 40.0, el: 10.0, dist: 1.2 }, Place { az: 33.33, el: 7.0, dist: 1.537 }] {
            let still = render(&r, &[&x], &DEFAULTS, &[Point { at: 0.0, place }]);
            assert_eq!(still, render(&r, &[&x], &DEFAULTS, &[Point { at: 0.0, place }, Point { at: 9_000.0, place }]));
            // Still to 1 s, then away: the first half second is the still source.
            let moving = render(&r, &[&x], &DEFAULTS, &[Point { at: 0.0, place }, Point { at: 48_000.0, place }, Point { at: 96_000.0, place: Place { az: -90.0, ..place } }]);
            let peak = still.0.iter().fold(0f32, |m, v| m.max(v.abs())) as f64;
            let worst = (0..24_000).map(|i| ((still.0[i] - moving.0[i]).abs()).max((still.1[i] - moving.1[i]).abs()) as f64).fold(0.0, f64::max);
            let db = 20.0 * libm::log10(worst / peak + 1e-30);
            std::println!("REPORT still against a moving path standing still at {place:?}: {db:.1} dB of the peak");
            assert!(db < -100.0, "{place:?}: {db:.1} dB");
        }
    }

    // The review found a slow move (32.40° to 32.79° over 4 s at 2 m) stepping the room's level by
    // up to 2.8 dB (room 100 %) each time it crossed a step of 0.1°. Now a moving source's place,
    // and its reflections' delays and gains, follow the path exactly, and each reflection's ears
    // are blended from a 5° grid. A steady two-tone (500 Hz and 1 kHz, whole periods in every
    // 10 ms) is measured in 10 ms hops from 0.9 s, once the room's tail has built up, to the
    // input's last hop: the level never steps (its change from hop to hop changes by less than
    // 0.05 dB), the slow move changes it by less than 0.03 dB a hop, and the grid's blend keeps
    // within 0.05 dB of working every reflection's ears out at its own direction.
    #[test]
    fn a_slow_move_changes_the_room_smoothly() {
        let rate = 48_000.0;
        let r = Renderer::new(rate);
        let n = (5.0 * rate) as usize;
        let x: Vec<f32> = (0..n).map(|i| (0.2 * libm::sin(2.0 * PI * 500.0 * i as f64 / rate) + 0.1 * libm::sin(2.0 * PI * 1_000.0 * i as f64 / rate)) as f32).collect();
        let hop = 480;
        let levels = |exact: bool, path: &[Point], p: &Params| {
            let m = n + r.reach(p);
            let (mut l, mut rr) = (vec![0f32; m], vec![0f32; m]);
            r.render_with(&[&x], p, path, &mut l, &mut rr, exact);
            (90..n / hop - 1).map(|k| 10.0 * libm::log10(energy(&l[k * hop..(k + 1) * hop]) + energy(&rr[k * hop..(k + 1) * hop]))).collect::<Vec<f64>>()
        };
        for (name, a, b, step) in [("slow", Place { az: 32.40, el: 0.0, dist: 2.0 }, Place { az: 32.79, el: 0.0, dist: 2.0 }, 0.03), ("across the grid", Place { az: 27.0, el: 3.0, dist: 1.9 }, Place { az: 43.0, el: 12.0, dist: 2.6 }, f64::MAX)] {
            let p = Params { room: 1.0, ..DEFAULTS };
            let path = [Point { at: rate, place: a }, Point { at: 4.0 * rate, place: b }];
            let lv = levels(false, &path, &p);
            let exact = levels(true, &path, &p);
            let worst = (0..lv.len() - 1).map(|k| libm::fabs(lv[k + 1] - lv[k])).fold(0.0, f64::max);
            let bend = (1..lv.len() - 1).map(|k| libm::fabs(lv[k + 1] - 2.0 * lv[k] + lv[k - 1])).fold(0.0, f64::max);
            let gap = (0..lv.len()).map(|k| libm::fabs(lv[k] - exact[k])).fold(0.0, f64::max);
            let range = lv.iter().fold(f64::MIN, |m, &v| m.max(v)) - lv.iter().fold(f64::MAX, |m, &v| m.min(v));
            std::println!("REPORT {name} move, room 100 %: from one 10 ms hop to the next at most {worst:.3} dB, that change changing by at most {bend:.4} dB (over the move {range:.2} dB); the grid's blend against exact ears at most {gap:.4} dB");
            assert!(bend < 0.05, "{name}: the level steps by {bend:.4} dB");
            assert!(worst < step, "{name}: {worst:.3} dB from hop to hop");
            assert!(gap < 0.05, "{name}: the grid's blend is {gap:.4} dB from exact ears");
        }
    }

    // The review found rates above 128 kHz trapping (the minimum-phase transform held 512 points).
    #[test]
    fn high_rates_render() {
        for rate in [96_000.0, 176_400.0, 192_000.0, 384_000.0] {
            let r = Renderer::new(rate);
            let mut click = vec![0f32; (rate * 0.05) as usize];
            click[1000] = 1.0;
            let (l, rr) = render(&r, &[&click], &dry(), &at(90.0, 0.0, 1.2));
            assert!(l.iter().chain(&rr).all(|v| v.is_finite()));
            assert!(energy(&rr) > 4.0 * energy(&l), "the right ear is louder at {rate}");
            let itd_ms = (onset(&l) as f64 - onset(&rr) as f64) * 1000.0 / rate;
            assert!(itd_ms > 0.5 && itd_ms < 0.8, "ITD {itd_ms} ms at {rate}");
            let e = energy(&l) + energy(&rr);
            assert!((e / (1.0 / 1.44) - 1.0).abs() < 0.06, "{e} at {rate}");
        }
    }

    // The second review found low rates cutting the leading ear's first taps (the energy fell from
    // 0.64 to 0.21 at 8 kHz with the widest time cue): the base delay is never less than the
    // widest lead. Below a quarter of the rate, where the artifact's fractional delay is flat, the
    // widest time cue keeps the default's level; above, that delay softens the top of a low
    // rate's band by an amount that depends on the delay (gaps.md).
    #[test]
    fn low_rates_keep_the_leading_ear_whole() {
        for rate in [8_000.0, 11_025.0, 22_050.0] {
            let r = Renderer::new(rate);
            let mut click = vec![0f32; (rate * 0.05) as usize];
            click[200] = 1.0;
            let wide = Params { itd: 1.5, head: 1.25, ..dry() };
            for az in [90.0, -90.0] {
                let (l0, r0) = render(&r, &[&click], &dry(), &at(az, 0.0, 1.2));
                let (l1, r1) = render(&r, &[&click], &wide, &at(az, 0.0, 1.2));
                let low = ears_db(&l1, &r1, rate, 100.0, rate / 4.0) - ears_db(&l0, &r0, rate, 100.0, rate / 4.0);
                let whole = ears_db(&l1, &r1, rate, 20.0, rate / 2.0) - ears_db(&l0, &r0, rate, 20.0, rate / 2.0);
                std::println!("REPORT {rate} Hz at {az}°, widest time cue against the default: {low:+.2} dB below {} Hz, {whole:+.2} dB in all", rate / 4.0);
                assert!(low.abs() < 0.5, "{rate} Hz at {az}°: {low:.2} dB below a quarter of the rate");
            }
        }
    }

    // The review found a distance of 1e300 rendering non-finite samples, and the second review two
    // angles near ±1.7e308 rendering NaN; places are held to the ranges and angles wrap.
    #[test]
    fn places_are_held_to_their_ranges() {
        let r = Renderer::new(48_000.0);
        let x = noise(4_800, 6);
        let far = render(&r, &[&x], &dry(), &at(10.0, 200.0, 1e300));
        let held_ = render(&r, &[&x], &dry(), &at(10.0, 90.0, 10.0));
        assert!(far.0.iter().all(|v| v.is_finite()));
        assert_eq!(far, held_);
        let near = render(&r, &[&x], &dry(), &at(10.0, -90.0, -3.0));
        assert_eq!(near, render(&r, &[&x], &dry(), &at(10.0, -40.0, 0.3)));
        let huge = [Point { at: 0.0, place: Place { az: 1.7e308, el: 0.0, dist: 1.2 } }, Point { at: 4_800.0, place: Place { az: -1.7e308, el: 0.0, dist: 1.2 } }];
        let (l, rr) = render(&r, &[&x], &dry(), &huge);
        assert!(l.iter().chain(&rr).all(|v| v.is_finite()));
        assert_eq!(render(&r, &[&x], &dry(), &at(370.0, 0.0, 1.2)), render(&r, &[&x], &dry(), &at(10.0, 0.0, 1.2)));
    }

    #[test]
    fn the_room_rings_on_past_the_input_and_ends_within_the_reach() {
        let rate = 48_000.0;
        let r = Renderer::new(rate);
        let mut click = vec![0f32; 4_800];
        click[100] = 1.0;
        for size in [0.0, 0.4, 1.0] {
            let p = Params { room: 0.6, room_size: size, ..DEFAULTS };
            let reach = r.reach(&p);
            let (l, rr) = render(&r, &[&click], &p, &at(0.0, 0.0, 1.2));
            assert_eq!(l.len(), click.len() + reach);
            // The tail starts at 40 ms and lasts the room's reverberation time.
            let rt = 0.2 + 0.6 * size;
            let past = energy(&l[click.len()..]) + energy(&rr[click.len()..]);
            assert!(past > 0.0, "size {size}: the room rings on past the input");
            let end = l.len() - 16;
            let last = energy(&l[end..]) + energy(&rr[end..]);
            std::println!("REPORT room size {size}: reach {reach} samples ({:.2} s, RT {rt:.2} s), energy past the input {past:.4}, last 16 {last:.2e}", reach as f64 / rate);
            assert!(last < past * 1e-6, "size {size}: the tail has ended by the reach");
        }
        // Without a room, the response is the artifact's 248 samples at 48 kHz.
        assert_eq!(r.reach(&dry()), 248 - 1 - 40);
    }

    // The artifact's dials, each doing what it names.
    #[test]
    fn the_dials_change_what_they_name() {
        let rate = 48_000.0;
        let r = Renderer::new(rate);
        let mut click = vec![0f32; 4_800];
        click[1000] = 1.0;
        let on = |p: &Params, az: f64| render(&r, &[&click], p, &at(az, 0.0, 1.2));
        // Time cue 0: both ears at once.
        let (l, rr) = on(&Params { itd: 0.0, ..dry() }, 90.0);
        assert!((onset(&l) as i64 - onset(&rr) as i64).abs() <= 2, "time cue 0: {} {}", onset(&l), onset(&rr));
        // Head width widens the delay.
        let gap = |p: &Params| {
            let (l, rr) = on(p, 60.0);
            onset(&l) as f64 - onset(&rr) as f64
        };
        assert!(gap(&Params { head: 1.25, ..dry() }) > gap(&dry()), "head width widens the delay");
        // Level cue 0: the ears' level difference at 500 Hz to 4 kHz is gone.
        let ild = |p: &Params| {
            let (l, rr) = on(p, 90.0);
            band_db(&rr, rate, 500.0, 4_000.0) - band_db(&l, rate, 500.0, 4_000.0)
        };
        let (full, none) = (ild(&dry()), ild(&Params { ild: 0.0, ..dry() }));
        std::println!("REPORT level cue: 1 {full:.1} dB, 0 {none:.1} dB");
        assert!(full > 6.0 && none.abs() < 1.0, "level cue: {full:.1}, {none:.1}");
        // Front/back 0 against 2: the mirrored direction's difference grows.
        let fb = |p: &Params| {
            let m = r.meta(p, Place { az: 30.0, el: 0.0, dist: 1.2 });
            m.fbc
        };
        let (fb0, fb1, fb2) = (fb(&Params { fb: 0.0, ..dry() }), fb(&dry()), fb(&Params { fb: 2.0, ..dry() }));
        std::println!("REPORT front/back difference, 2-10 kHz: × 0 {fb0:.2} dB, × 1 {fb1:.2}, × 2 {fb2:.2}");
        assert!(fb0 < fb1 && fb1 < fb2, "{fb0} {fb1} {fb2}");
        // Bass anchor: below it, both ears carry the same.
        let x = sine(60.0, 48_000, rate);
        let (l, rr) = render(&r, &[&x], &Params { anchor: 200.0, ..dry() }, &at(90.0, 0.0, 1.2));
        let d = band_db(&l[4_800..43_200], rate, 40.0, 80.0) - band_db(&rr[4_800..43_200], rate, 40.0, 80.0);
        assert!(d.abs() < 0.5, "60 Hz under a 200 Hz anchor, 90°: ears {d:.2} dB apart");
        // The sphere head: no pinna, so ahead its ears are alike and its tone is plain.
        let m = r.meta(&Params { sphere: true, ..dry() }, Place { az: 0.0, el: 0.0, dist: 1.2 });
        assert!(m.ild.iter().all(|v| v.abs() < 1e-3), "the sphere ahead has no level difference");
        assert!(libm::fabs(m.itd_us) < 1e-6);
        let k = r.meta(&dry(), Place { az: 90.0, el: 0.0, dist: 1.2 });
        std::println!("REPORT KEMAR at 90°: ITD {:.0} µs", k.itd_us);
        assert!(k.itd_us < -500.0 && k.itd_us > -800.0, "a source on the right leads in the right ear: {}", k.itd_us);
    }

    #[test]
    fn a_stereo_channel_is_two_speakers_spread_either_side() {
        let rate = 48_000.0;
        let r = Renderer::new(rate);
        let (a, b) = (noise(24_000, 1), noise(24_000, 2));
        let zero = vec![0f32; 24_000];
        let p = Params { spread: 90.0, ..dry() };
        // Only the left side, at 0°: heard from 45° left.
        let (l, rr) = render(&r, &[&a, &zero], &p, &at(0.0, 0.0, 1.2));
        assert!(energy(&l) > 2.0 * energy(&rr), "the left speaker is on the left");
        // As the mono channel at −45°, at the same level.
        let (ml, mr) = render(&r, &[&a], &dry(), &at(-45.0, 0.0, 1.2));
        let worst = l.iter().zip(&ml).chain(rr.iter().zip(&mr)).map(|(x, y)| (x - y).abs()).fold(0f32, f32::max);
        assert!(worst < 1e-5, "the left speaker is the mono source at −45°: {worst}");
        let (l2, r2) = render(&r, &[&zero, &b], &p, &at(0.0, 0.0, 1.2));
        assert!(energy(&r2) > 2.0 * energy(&l2), "the right speaker is on the right");
    }

    #[test]
    fn the_tail_draws_the_artifacts_noise() {
        // mulberry32(11), as the artifact draws it (JavaScript, by hand): its first three values.
        let mut m = Mulberry(11);
        let v: Vec<f64> = (0..3).map(|_| m.next()).collect();
        std::println!("REPORT mulberry32(11): {v:?}");
        assert!(v.iter().all(|x| (0.0..1.0).contains(x)));
        let mut a = Mulberry(11);
        let mut b = Mulberry(12);
        assert_ne!(a.next(), b.next());
    }

    fn standin(x: &[f32], path: &[Point], rate: f64, blocks: &[usize]) -> (Vec<f32>, Vec<f32>) {
        let mut s = Standin::new(rate);
        let (mut l, mut r) = (vec![0f32; x.len()], vec![0f32; x.len()]);
        let mut at = 0;
        let mut k = 0;
        while at < x.len() {
            let n = blocks[k % blocks.len()].min(x.len() - at);
            s.add(&x[at..at + n], &mut l[at..at + n], &mut r[at..at + n], 1.0, path, at as f64);
            at += n;
            k += 1;
        }
        (l, r)
    }

    #[test]
    fn the_stand_in_delays_and_shadows_the_far_ear_at_both_rates() {
        for rate in [44_100.0, 48_000.0] {
            let mut click = vec![0f32; (rate * 0.1) as usize];
            click[2000] = 1.0;
            let (l, r) = standin(&click, &at(90.0, 0.0, 1.2), rate, &[128]);
            let (tl, tr) = (onset(&l), onset(&r));
            assert_eq!(tr, 2000, "the near ear is not delayed");
            let itd_ms = (tl - tr) as f64 * 1000.0 / rate;
            assert!(itd_ms > 0.6 && itd_ms < 0.7, "Woodworth's delay at 90°: {itd_ms} ms at {rate}");
            assert!(energy(&r) > 4.0 * energy(&l), "the far ear is shadowed: {} vs {}", energy(&r), energy(&l));
            // Ahead: no delay, the same shadow either side.
            let (l, r) = standin(&click, &at(0.0, 0.0, 1.2), rate, &[128]);
            assert_eq!(l, r);
            assert_eq!(onset(&l), 2000);
        }
    }

    #[test]
    fn the_stand_in_shadows_the_top_not_the_bottom() {
        let rate = 48_000.0;
        let path = at(-90.0, 0.0, 1.2);
        let tone = |f: f64| (0..48_000).map(|i| (0.25 * libm::sin(2.0 * PI * f * i as f64 / rate)) as f32).collect::<Vec<_>>();
        let ild = |f: f64| {
            let (l, r) = standin(&tone(f), &path, rate, &[128]);
            10.0 * libm::log10(energy(&l[4800..]) / energy(&r[4800..]))
        };
        let (low, high) = (ild(100.0), ild(8_000.0));
        assert!(low.abs() < 1.0, "little level difference at 100 Hz: {low} dB");
        assert!(high > 10.0, "a clear level difference at 8 kHz: {high} dB");
    }

    #[test]
    fn the_stand_in_does_not_depend_on_the_block_size() {
        let x = noise(20_000, 5);
        let path = [Point { at: 0.0, place: Place { az: -60.0, el: 0.0, dist: 1.0 } }, Point { at: 15_000.0, place: Place { az: 120.0, el: 30.0, dist: 3.0 } }];
        let a = standin(&x, &path, 48_000.0, &[128]);
        let b = standin(&x, &path, 48_000.0, &[2400, 7, 1000]);
        assert_eq!(a, b);
    }

    /// Zero crossings per second over a stretch, from the upward crossings' first and last.
    fn pitch(x: &[f32], from: usize, to: usize, rate: f64) -> f64 {
        let ups: Vec<f64> = (from..to - 1).filter(|&i| x[i] <= 0.0 && x[i + 1] > 0.0).map(|i| i as f64 + x[i] as f64 / (x[i] - x[i + 1]) as f64).collect();
        (ups.len() - 1) as f64 / ((ups[ups.len() - 1] - ups[0]) / rate)
    }

    // Owner's list, 2026-12-20: "Doppler in binaural Motion: playback speed variation per ear
    // based on velocity, using the meter markings; height as a sphere".
    #[test]
    fn doppler_lowers_a_receding_source_raises_a_nearing_one_and_each_ear_hears_its_own_owners_list_2026_12_20() {
        let rate = 48_000.0;
        let r = Renderer::new(rate);
        let x = sine(1_000.0, 96_000, rate);
        let on = Params { doppler: true, ..dry() };
        // Straight ahead, from 1 m to 10 m in one second: 9 m/s away, so 1000 × 343 / 352 Hz.
        let away = [Point { at: 24_000.0, place: Place { az: 0.0, el: 0.0, dist: 1.0 } }, Point { at: 72_000.0, place: Place { az: 0.0, el: 0.0, dist: 10.0 } }];
        let (l, rr) = render(&r, &[&x], &on, &away);
        let want = 1_000.0 * C_AIR / (C_AIR + 9.0);
        let (fl, fr) = (pitch(&l, 36_000, 66_000, rate), pitch(&rr, 36_000, 66_000, rate));
        assert!((fl - want).abs() < 1.0 && (fr - want).abs() < 1.0, "{fl} {fr} want {want}");
        // Without Doppler the tone keeps its pitch.
        let (l0, _) = render(&r, &[&x], &dry(), &away);
        assert!((pitch(&l0, 36_000, 66_000, rate) - 1_000.0).abs() < 0.5);
        // Nearing: higher.
        let near = [Point { at: 24_000.0, place: Place { az: 0.0, el: 0.0, dist: 10.0 } }, Point { at: 72_000.0, place: Place { az: 0.0, el: 0.0, dist: 1.0 } }];
        let (l, _) = render(&r, &[&x], &on, &near);
        assert!((pitch(&l, 36_000, 66_000, rate) - 1_000.0 * C_AIR / (C_AIR - 9.0)).abs() < 1.0);
        // Before the move the sound sits where it started: no shift.
        assert!((pitch(&l, 2_000, 22_000, rate) - 1_000.0).abs() < 0.5);
        // Close by, passing from the right to the left at 0.4 m: the right ear hears it leave
        // (lower) while the left hears it come (higher).
        let pass = [Point { at: 24_000.0, place: Place { az: 60.0, el: 0.0, dist: 0.4 } }, Point { at: 72_000.0, place: Place { az: -60.0, el: 0.0, dist: 0.4 } }];
        let (l, rr) = render(&r, &[&x], &on, &pass);
        let (fl, fr) = (pitch(&l, 30_000, 46_000, rate), pitch(&rr, 30_000, 46_000, rate));
        assert!(fl > 1_000.05 && fr < 999.95, "{fl} {fr}");
        // Height counts as a sphere: rising straight up at 1 m keeps the distance, so no shift.
        let up = [Point { at: 24_000.0, place: Place { az: 0.0, el: 0.0, dist: 1.0 } }, Point { at: 72_000.0, place: Place { az: 0.0, el: 80.0, dist: 1.0 } }];
        let (l, _) = render(&r, &[&x], &on, &up);
        assert!((pitch(&l, 36_000, 66_000, rate) - 1_000.0).abs() < 0.5);
        // A still source: as without Doppler; and the same recipe twice renders the same bits.
        let (a, b) = (render(&r, &[&x], &on, &at(30.0, 0.0, 2.0)), render(&r, &[&x], &dry(), &at(30.0, 0.0, 2.0)).pipe_len(r.reach(&on) - r.reach(&dry())));
        // (Only the convolution's rounding past the input differs with the longer output.)
        let worst = (0..a.0.len()).map(|i| libm::fmax(libm::fabs((a.0[i] - b.0[i]) as f64), libm::fabs((a.1[i] - b.1[i]) as f64))).fold(0.0, libm::fmax);
        assert!(a.0[..96_000] == b.0[..96_000] && worst < 1e-6, "still differs by {worst}");
        assert!(render(&r, &[&x], &on, &away) == render(&r, &[&x], &on, &away));
    }

    trait PipeLen {
        fn pipe_len(self, extra: usize) -> Self;
    }
    impl PipeLen for (Vec<f32>, Vec<f32>) {
        fn pipe_len(mut self, extra: usize) -> Self {
            self.0.resize(self.0.len() + extra, 0.0);
            self.1.resize(self.1.len() + extra, 0.0);
            self
        }
    }
}
