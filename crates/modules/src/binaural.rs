//! PAN+'s binaural render (draft pp. 71–72; docs/spec/modules/pan-plus.md), ported from the PAN+
//! demo's KEMAR path and made to move: a mono source placed at an angle, a height and a distance
//! that may change over time (a position lane), rendered for headphones.
//!
//! As in the demo: the KEMAR magnitude for a direction is interpolated between the two nearest
//! measured elevations and, on each, the two nearest azimuths; it is normalised against a mix of
//! the frontal and the diffuse-field response (colour 0.4) and tapered outside 100 Hz to 20 kHz;
//! the near-field level cue grows inside 1 m and air absorption softens the top with distance;
//! each ear's response is made minimum-phase (cepstral folding); the pair is normalised to unit
//! energy. The nearer ear is placed on the dry signal and the further ear the interaural delay
//! later (the demo centres the two on it), with an 8-tap windowed sinc, so the render and the
//! stand-in line up. Everything the demo states at 48 kHz is rescaled to the project's rate
//! (engine rule 1).
//!
//! Distance keeps the level (owner's notes, 2026-12-10: "Distance corresponds to unwanted
//! gain-changes"): the demo's 1 / distance gain is left out, as its loudness match to the stereo
//! mix takes it out again on the demo's own page, and the pair is normalised before air
//! absorption, so air only takes off the top; distance is heard as the top softening and, inside
//! 1 m, the ears' level difference growing.
//!
//! Moving (owner's notes, 2026-12-10: "glitchy"): the input is cut into 20 ms blocks that
//! overlap by half under a squared-sine window (the windows sum to one), and each block is
//! filtered by the response for the position at its centre; the overlapping blocks cross-fade
//! from one response to the next, so a moving source never switches response at a block edge.
//! The base delay is taken off again, so the direct sound lines up with the dry signal.
#![allow(clippy::too_many_arguments, clippy::needless_range_loop)]
extern crate alloc;
use crate::noise::Fft;
use alloc::vec;
use alloc::vec::Vec;
use core::f64::consts::PI;

static KEMAR: &[u8] = include_bytes!("../data/kemar.bin");

const NB: usize = 257;
const NFFT: usize = 512;
const FSR: f64 = 48_000.0;
/// The demo's response length (192 samples at 48 kHz, 4 ms) and base delay (40 samples).
const LIR_MS: f64 = 4.0;
const BASE_48: f64 = 40.0;
const BLOCK_MS: f64 = 20.0;
const COLOUR: f64 = 0.4;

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

struct Ring {
    el: f64,
    idx: Vec<usize>,
    azs: Vec<f64>,
}

struct Set {
    db: Vec<f64>,
    itd: Vec<f64>,
    rings: Vec<Ring>,
    front: Vec<f64>,
    diffuse: Vec<f64>,
}

fn azn(a: f64) -> f64 {
    let r = a - 360.0 * libm::floor(a / 360.0);
    if r >= 360.0 {
        r - 360.0
    } else {
        r
    }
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

fn le_f32(b: &[u8], at: usize) -> f64 {
    f32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) as f64
}

fn kemar() -> Set {
    let b = KEMAR;
    let n = u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize;
    let az: Vec<f64> = (0..n).map(|i| le_f32(b, 4 + i * 4)).collect();
    let el: Vec<f64> = (0..n).map(|i| le_f32(b, 4 + n * 4 + i * 4)).collect();
    let o = 4 + n * 8;
    let db: Vec<f64> = (0..n * 2 * NB).map(|i| (b[o + i] as i8) as f64 / 2.0).collect();
    let o = o + n * 2 * NB;
    let itd: Vec<f64> = (0..n).map(|i| i16::from_le_bytes([b[o + i * 2], b[o + i * 2 + 1]]) as f64 / 32.0).collect();
    // Rings of equal elevation, each sorted by azimuth.
    let mut els: Vec<f64> = Vec::new();
    for &e in &el {
        if !els.contains(&e) {
            els.push(e);
        }
    }
    els.sort_by(|a, b| a.total_cmp(b));
    let rings: Vec<Ring> = els
        .iter()
        .map(|&e| {
            let mut idx: Vec<usize> = (0..n).filter(|&i| el[i] == e).collect();
            idx.sort_by(|&a, &b| azn(az[a]).total_cmp(&azn(az[b])).then(a.cmp(&b)));
            let azs = idx.iter().map(|&i| azn(az[i])).collect();
            Ring { el: e, idx, azs }
        })
        .collect();
    // The frontal reference and the area-weighted diffuse-field mean (power), both ears.
    let mut fi = 0;
    let mut best = f64::MAX;
    for i in 0..n {
        let d = libm::fabs(azn(az[i] + 180.0) - 180.0) + libm::fabs(el[i]);
        if d < best {
            best = d;
            fi = i;
        }
    }
    let front: Vec<f64> = (0..NB).map(|k| (db[fi * 2 * NB + k] + db[(fi * 2 + 1) * NB + k]) / 2.0).collect();
    let mut p = vec![0f64; NB];
    let mut wsum = 0.0;
    let d2r = PI / 180.0;
    for r in &rings {
        let band = libm::sin(libm::fmin(r.el + 5.0, 90.0) * d2r) - libm::sin(libm::fmax(r.el - 5.0, -90.0) * d2r);
        let w = band / r.idx.len() as f64;
        for &i in &r.idx {
            wsum += w;
            for k in 0..NB {
                p[k] += w * (libm::pow(10.0, db[i * 2 * NB + k] / 10.0) + libm::pow(10.0, db[(i * 2 + 1) * NB + k] / 10.0)) / 2.0;
            }
        }
    }
    let diffuse = p.iter().map(|&v| 10.0 * libm::log10(v / wsum + 1e-12)).collect();
    Set { db, itd, rings, front, diffuse }
}

impl Set {
    fn ring_at(&self, r: usize, a: f64, l: &mut [f64], rr: &mut [f64], w: f64) -> f64 {
        let ring = &self.rings[r];
        let m = ring.idx.len();
        let azs = &ring.azs;
        let (i0, i1, t) = if m == 1 {
            (ring.idx[0], ring.idx[0], 0.0)
        } else {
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
        };
        let (o0, o1, s) = (i0 * 2 * NB, i1 * 2 * NB, 1.0 - t);
        for k in 0..NB {
            l[k] += w * (s * self.db[o0 + k] + t * self.db[o1 + k]);
            rr[k] += w * (s * self.db[o0 + NB + k] + t * self.db[o1 + NB + k]);
        }
        w * (s * self.itd[i0] + t * self.itd[i1])
    }

    /// Both ears' magnitudes (dB, 48 kHz bins) and the interaural delay (samples at 48 kHz) for a
    /// place, with the demo's default listener settings, before air absorption.
    fn shape(&self, p: Place) -> (Vec<f64>, Vec<f64>, f64) {
        let mut l = vec![0f64; NB];
        let mut r = vec![0f64; NB];
        let els = &self.rings;
        let el = clamp(p.el, els[0].el, els[els.len() - 1].el);
        let mut ri = 0;
        while ri < els.len() - 2 && els[ri + 1].el <= el {
            ri += 1;
        }
        let u = if els.len() > 1 { clamp((el - els[ri].el) / (els[ri + 1].el - els[ri].el), 0.0, 1.0) } else { 0.0 };
        let a = azn(p.az);
        let mut itd = self.ring_at(ri, a, &mut l, &mut r, 1.0 - u);
        if u > 0.0 {
            itd += self.ring_at(ri + 1, a, &mut l, &mut r, u);
        }
        for k in 0..NB {
            let f = k as f64 * FSR / NFFT as f64;
            let taper = smoothstep((f - 100.0) / 300.0) * (1.0 - smoothstep((f - 17_000.0) / 3_000.0));
            let reference = (1.0 - COLOUR) * self.front[k] + COLOUR * self.diffuse[k];
            l[k] = (l[k] - reference) * taper;
            r[k] = (r[k] - reference) * taper;
        }
        // The near-field level cue (inside 1 m); air absorption follows in `air`.
        let d2r = PI / 180.0;
        let side = libm::fabs(libm::sin(p.az * d2r) * libm::cos(el * d2r));
        if p.dist < 1.0 {
            let g = 1.0 + 0.9 * (1.0 - libm::fmax(p.dist, 0.25)) * side;
            for k in 0..NB {
                // The ears' difference grows as in the demo; their summed power at this frequency
                // is kept, so coming close moves level from one ear to the other and adds none.
                let (m, d) = ((l[k] + r[k]) / 2.0, (l[k] - r[k]) / 2.0);
                let p0 = libm::pow(10.0, (m + d) / 10.0) + libm::pow(10.0, (m - d) / 10.0);
                let d2 = g * d;
                let m2 = 10.0 * libm::log10(p0 / (libm::pow(10.0, d2 / 10.0) + libm::pow(10.0, -d2 / 10.0)));
                l[k] = m2 + d2;
                r[k] = m2 - d2;
            }
        }
        (l, r, clamp(itd, -72.0, 72.0))
    }
}

/// Air absorption (the demo's distance cue): a gentle low-pass whose corner falls with distance,
/// 22 kHz / (1 + d / 4), on both ears.
fn air(l: &mut [f64], r: &mut [f64], dist: f64) {
    let fc = 22_000.0 / (1.0 + 0.25 * dist);
    for k in 0..NB {
        let f = k as f64 * FSR / NFFT as f64;
        let cut = 10.0 * libm::log10(1.0 + (f / fc) * (f / fc));
        l[k] -= cut;
        r[k] -= cut;
    }
}

/// The renderer: the set, the transforms and the sizes for one rate.
pub struct Renderer {
    set: Set,
    rate: f64,
    lir: usize,
    base: f64,
    /// The length of one ear's response (with the delays).
    lh: usize,
    block: usize,
    /// The squared-sine window over one block: w[i] + w[i + block / 2] = 1.
    win: Vec<f64>,
    n: usize,
    fft: Fft,
    cep: Fft,
}

impl Renderer {
    pub fn new(rate: f64) -> Renderer {
        let lir = (libm::round(LIR_MS * rate / 1000.0) as usize).max(16);
        let base = libm::round(BASE_48 * rate / FSR);
        let lh = lir + base as usize + libm::ceil(72.0 * rate / FSR) as usize + 16;
        // Even, so two half-overlapping windows sum to exactly one.
        let block = ((libm::round(BLOCK_MS * rate / 2000.0) as usize) * 2).max(64);
        let mut n = 1;
        while n < block + lh {
            n <<= 1;
        }
        let win = (0..block).map(|i| libm::pow(libm::sin(PI * (i as f64 + 0.5) / block as f64), 2.0)).collect();
        Renderer { set: kemar(), rate, lir, base, lh, block, win, n, fft: Fft::new(n), cep: Fft::new(NFFT) }
    }

    /// The pair of responses for a place (left, right), each `lh` long, as the demo builds them.
    pub fn responses(&self, p: Place) -> (Vec<f64>, Vec<f64>) {
        let (mut l, mut r, itd48) = self.set.shape(p);
        // The pair is brought to unit energy before air absorption, so distance never changes the
        // level: air only takes off the top, and inside 1 m the near-field cue only moves level
        // from one ear to the other.
        let mut e = 0.0;
        {
            let (il, ir) = (self.min_phase(&l), self.min_phase(&r));
            for i in 0..self.lir {
                e += il[i] * il[i] + ir[i] * ir[i];
            }
        }
        let g = if e > 0.0 { 1.0 / libm::sqrt(e) } else { 1.0 };
        air(&mut l, &mut r, p.dist);
        let il = self.min_phase(&l);
        let ir = self.min_phase(&r);
        // The nearer ear hears the direct sound in line with the dry signal and the further ear
        // the interaural delay later, as the stand-in places them, so the two pass into each other
        // without combing.
        let itd = itd48 * self.rate / FSR;
        let (dl, dr) = if itd >= 0.0 { (0.0, itd) } else { (-itd, 0.0) };
        let mut hl = vec![0f64; self.lh];
        let mut hr = vec![0f64; self.lh];
        add_ir(&mut hl, &il, self.base + dl, g);
        add_ir(&mut hr, &ir, self.base + dr, g);
        (hl, hr)
    }

    /// A minimum-phase response from 48 kHz-bin magnitudes, at this rate (bins read off the
    /// 48 kHz curve by frequency), `lir` long with a raised-cosine end.
    fn min_phase(&self, db48: &[f64]) -> Vec<f64> {
        let n = NFFT;
        let k0 = core::f64::consts::LN_10 / 20.0;
        let mut re = vec![0f64; n];
        let mut im = vec![0f64; n];
        for k in 0..NB {
            let f = k as f64 * self.rate / n as f64;
            let pos = clamp(f * NFFT as f64 / FSR, 0.0, (NB - 1) as f64 - 1e-9);
            let i = libm::floor(pos) as usize;
            let t = pos - i as f64;
            let v = (db48[i] * (1.0 - t) + db48[i + 1] * t) * k0;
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
        im.iter_mut().for_each(|v| *v = 0.0);
        self.cep.run(&mut re, &mut im, false);
        for k in 0..n {
            let (m, a) = (libm::exp(re[k]), im[k]);
            re[k] = m * libm::cos(a);
            im[k] = m * libm::sin(a);
        }
        self.cep.run(&mut re, &mut im, true);
        let fade = (self.lir / 4).max(1);
        (0..self.lir)
            .map(|i| {
                let g = if i > self.lir - fade { 0.5 + 0.5 * libm::cos(PI * (i - (self.lir - fade)) as f64 / fade as f64) } else { 1.0 };
                re[i] * g
            })
            .collect()
    }

    /// Render a mono input along a path (at least one point; flat beyond its ends) into the two
    /// ears, each as long as the input.
    pub fn render(&self, input: &[f32], path: &[Point], out_l: &mut [f32], out_r: &mut [f32]) {
        let len = input.len();
        let n = self.n;
        let base = self.base as usize;
        let b = self.block;
        let hop = b / 2;
        // The squared-sine window: w[i] + w[i + hop] = 1, so the blocks add back to the input.
        let win = &self.win;
        // Only the stretch the current block still adds to is kept: tail[i] is position start + i,
        // where start runs from −hop in steps of hop. Each position sums its blocks' parts in block
        // order, so the bits are those of a whole-song accumulator.
        let mut tail_l = vec![0f64; n];
        let mut tail_r = vec![0f64; n];
        let mut re = vec![0f64; n];
        let mut im = vec![0f64; n];
        let mut hre = vec![0f64; n];
        let mut him = vec![0f64; n];
        let mut last: Option<Place> = None;
        let emit = |pos: i64, l: f64, r: f64, out_l: &mut [f32], out_r: &mut [f32]| {
            let at = pos - base as i64;
            if at >= 0 && (at as usize) < len && (at as usize) < out_l.len() && (at as usize) < out_r.len() {
                out_l[at as usize] = l as f32;
                out_r[at as usize] = r as f32;
            }
        };
        let mut start: i64 = -(hop as i64);
        while start < len as i64 {
            let place = quantise(place_at(path, start as f64 + b as f64 / 2.0));
            re.iter_mut().for_each(|v| *v = 0.0);
            im.iter_mut().for_each(|v| *v = 0.0);
            let mut any = false;
            for i in 0..b {
                let at = start + i as i64;
                if at >= 0 && (at as usize) < len {
                    let v = input[at as usize] as f64 * win[i];
                    re[i] = v;
                    any |= v != 0.0;
                }
            }
            if any {
                if last != Some(place) {
                    // One packed spectrum holds both ears: H = H_L + i·H_R.
                    let (hl, hr) = self.responses(place);
                    hre.iter_mut().for_each(|v| *v = 0.0);
                    him.iter_mut().for_each(|v| *v = 0.0);
                    hre[..self.lh].copy_from_slice(&hl);
                    him[..self.lh].copy_from_slice(&hr);
                    self.fft.run(&mut hre, &mut him, false);
                    last = Some(place);
                }
                self.fft.run(&mut re, &mut im, false);
                // X is real, so X·H = X·H_L + i·X·H_R, and its inverse holds the left ear in the real
                // part and the right in the imaginary part.
                for k in 0..n {
                    let (a, c) = (re[k], im[k]);
                    re[k] = a * hre[k] - c * him[k];
                    im[k] = a * him[k] + c * hre[k];
                }
                self.fft.run(&mut re, &mut im, true);
                for i in 0..n {
                    tail_l[i] += re[i];
                    tail_r[i] += im[i];
                }
            }
            // Positions before the next block's start are final.
            for i in 0..hop {
                emit(start + i as i64, tail_l[i], tail_r[i], out_l, out_r);
            }
            tail_l.copy_within(hop.., 0);
            tail_r.copy_within(hop.., 0);
            for i in n - hop..n {
                tail_l[i] = 0.0;
                tail_r[i] = 0.0;
            }
            start += hop as i64;
        }
        for i in 0..n {
            emit(start + i as i64, tail_l[i], tail_r[i], out_l, out_r);
        }
    }
}

/// Positions repeat exactly in a still stretch, so a block reuses the last response; a moving
/// source is read to 0.1° and 1 cm, finer than the set's own spacing.
fn quantise(p: Place) -> Place {
    Place { az: libm::round(p.az * 10.0) / 10.0, el: libm::round(p.el * 10.0) / 10.0, dist: libm::round(p.dist * 100.0) / 100.0 }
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
            let mut d = b.place.az - a.place.az;
            d -= 360.0 * libm::round(d / 360.0);
            let az = a.place.az + d * u;
            return Place { az: az - 360.0 * libm::round(az / 360.0), el: a.place.el + (b.place.el - a.place.el) * u, dist: a.place.dist + (b.place.dist - a.place.dist) * u };
        }
    }
    path[path.len() - 1].place
}

/// Add a response at a fractional delay with an 8-tap windowed sinc (the demo's addIR).
fn add_ir(tgt: &mut [f64], ir: &[f64], delay: f64, gain: f64) {
    let id = libm::floor(delay);
    let f = delay - id;
    let mut w = [0f64; 8];
    let mut s = 0.0;
    for k in 0..8 {
        let x = (k as f64 - 3.0) - f;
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
    let len = if len.is_finite() && len >= 1.0 { len } else { 1.0 };
    for i in 0..n {
        let u = clamp((from + i as f64 - at) / len, 0.0, 1.0);
        let w = 0.5 - 0.5 * libm::cos(PI * u);
        old[i] = (old[i] as f64 * (1.0 - w) + new[i] as f64 * w) as f32;
    }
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

    fn render_at(r: &Renderer, x: &[f32], path: &[Point]) -> (Vec<f32>, Vec<f32>) {
        let (mut l, mut rr) = (vec![0f32; x.len()], vec![0f32; x.len()]);
        r.render(x, path, &mut l, &mut rr);
        (l, rr)
    }

    // Owner's notes, 2026-12-10: "Binaural audio rendering is glitchy". A 500 Hz tone swept from
    // ahead to behind in 2 s: before the overlapping blocks, each 20 ms block switched response
    // at its edge and the energy above 4 kHz stood at -61.5 dB of the whole (-150 dB still).
    #[test]
    fn a_moving_source_renders_without_clicks() {
        for rate in [44_100.0, 48_000.0] {
            let r = Renderer::new(rate);
            let n = (2.0 * rate) as usize;
            let x = sine(500.0, n, rate);
            let moving = [Point { at: 0.0, place: Place { az: 0.0, el: 0.0, dist: 1.2 } }, Point { at: n as f64, place: Place { az: 180.0, el: 0.0, dist: 1.2 } }];
            let (l, rr) = render_at(&r, &x, &moving);
            let (a, b) = (n / 20, n - n / 20);
            let hf = ears_db(&l[a..b], &rr[a..b], rate, 4_000.0, 20_000.0) - ears_db(&l[a..b], &rr[a..b], rate, 20.0, rate / 2.0);
            std::println!("REPORT clicks at {rate}: energy above 4 kHz, moving, {hf:.1} dB of the whole");
            assert!(hf < -100.0, "moving leaves {hf:.1} dB above 4 kHz at {rate}");
        }
    }

    // Owner's notes, 2026-12-10: "Distance corresponds to unwanted gain-changes". Before, the
    // level fell as 1 / distance: +12.1 dB at 0.3 m, -18.4 dB at 10 m against 1.2 m.
    #[test]
    fn distance_keeps_the_level_and_softens_the_top() {
        let rate = 48_000.0;
        let r = Renderer::new(rate);
        let nz = noise(48_000, 9);
        let at = |d: f64| render_at(&r, &nz, &[Point { at: 0.0, place: Place { az: 30.0, el: 0.0, dist: d } }]);
        let (l0, r0) = at(1.2);
        // Below the air's cut-off the level holds at every distance (the review found the top
        // that air took off coming back as gain everywhere below it: +2.8 dB at 100 Hz to 1 kHz
        // at 10 m).
        for d in [0.3, 0.6, 3.0, 10.0] {
            let (l, rr) = at(d);
            let cols: Vec<f64> = [(100.0, 1_000.0), (1_000.0, 2_000.0), (2_000.0, 4_000.0)].iter().map(|&(lo, hi)| ears_db(&l, &rr, rate, lo, hi) - ears_db(&l0, &r0, rate, lo, hi)).collect();
            std::println!("REPORT distance {d} m against 1.2 m, 100 Hz-1k, 1-2k, 2-4k: {:+.2} {:+.2} {:+.2} dB", cols[0], cols[1], cols[2]);
            assert!(cols[0].abs() < 0.3 && cols[1].abs() < 0.3, "{d} m changes the level below 2 kHz: {cols:?}");
        }
        // Air: the top softens with distance (the demo's distance cue), and the level is kept.
        let (l, rr) = at(10.0);
        let top = |l: &[f32], r: &[f32]| ears_db(l, r, rate, 8_000.0, 16_000.0) - ears_db(l, r, rate, 20.0, 24_000.0);
        let soft = top(&l, &rr) - top(&l0, &r0);
        std::println!("REPORT air: 10 m against 1.2 m above 8 kHz, {soft:+.1} dB of the whole");
        assert!(soft < -1.0, "10 m against 1.2 m above 8 kHz: {soft:.1} dB");
        // The stand-in keeps its level too.
        let s = |d: f64| {
            let (l, rr) = standin(&nz, &[Point { at: 0.0, place: Place { az: 30.0, el: 0.0, dist: d } }], rate, &[128]);
            energy(&l) + energy(&rr)
        };
        let sd = 10.0 * libm::log10(s(10.0) / s(0.3));
        assert!(sd.abs() < 0.1, "the stand-in from 0.3 m to 10 m: {sd:.2} dB");
    }

    // Owner's notes, 2026-12-10: the head shadow was "applied indiscriminately from direction".
    // Before, the stand-in played 150° exactly as 30° (0.0 dB in every band).
    #[test]
    fn front_and_back_differ_in_the_render_and_the_stand_in() {
        let rate = 48_000.0;
        let r = Renderer::new(rate);
        let nz = noise(48_000, 9);
        let place = |az: f64| [Point { at: 0.0, place: Place { az, el: 0.0, dist: 1.2 } }];
        for (name, use_standin) in [("final", false), ("stand-in", true)] {
            let get = |az: f64| if use_standin { standin(&nz, &place(az), rate, &[128]) } else { render_at(&r, &nz, &place(az)) };
            let ((fl, fr), (bl, br)) = (get(30.0), get(150.0));
            let cols: Vec<f64> = [(200.0, 1_000.0), (1_000.0, 4_000.0), (4_000.0, 8_000.0), (8_000.0, 16_000.0)].iter().map(|&(lo, hi)| ears_db(&bl, &br, rate, lo, hi) - ears_db(&fl, &fr, rate, lo, hi)).collect();
            std::println!("REPORT front/back ({name}, 150° against 30°, 200 Hz-1k, 1-4k, 4-8k, 8-16k): {:+.1} {:+.1} {:+.1} {:+.1} dB", cols[0], cols[1], cols[2], cols[3]);
            assert!(cols[2] < -2.0, "{name}: behind is darker at 4 to 8 kHz: {:.1} dB", cols[2]);
        }
        // Ahead, the stand-in stays close to the final render's tone.
        let (sl, sr) = standin(&nz, &place(0.0), rate, &[128]);
        let (fl, fr) = render_at(&r, &nz, &place(0.0));
        for (lo, hi) in [(200.0, 1_000.0), (1_000.0, 4_000.0), (4_000.0, 8_000.0), (8_000.0, 16_000.0)] {
            let d = ears_db(&sl, &sr, rate, lo, hi) - ears_db(&fl, &fr, rate, lo, hi);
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
    }

    #[test]
    fn a_source_on_the_right_is_louder_and_earlier_in_the_right_ear_at_both_rates() {
        for rate in [44_100.0, 48_000.0] {
            let r = Renderer::new(rate);
            let mut click = vec![0f32; (rate * 0.1) as usize];
            click[2000] = 1.0;
            let path = [Point { at: 0.0, place: Place { az: 90.0, el: 0.0, dist: 1.0 } }];
            let (mut l, mut rr) = (vec![0f32; click.len()], vec![0f32; click.len()]);
            r.render(&click, &path, &mut l, &mut rr);
            assert!(energy(&rr) > 4.0 * energy(&l), "ILD at {rate}: {} vs {}", energy(&rr), energy(&l));
            let (tl, tr) = (onset(&l), onset(&rr));
            assert!(tr < tl, "the right ear hears it first at {rate}: {tr} vs {tl}");
            // About 0.65 ms of interaural delay at 90°.
            let itd_ms = (tl - tr) as f64 * 1000.0 / rate;
            assert!(itd_ms > 0.4 && itd_ms < 0.9, "ITD {itd_ms} ms at {rate}");
            // The nearer ear hears it on the dry click (the base delay is taken off), as the
            // stand-in places it.
            std::println!("REPORT onsets at {rate}: near {tr}, far {tl}");
            assert!((1998..=2004).contains(&tr), "the near ear at {tr}");
            // Unit energy before air absorption, which only takes a little off the top at 1 m.
            let e = energy(&l) + energy(&rr);
            assert!(e > 0.7 && e <= 1.0, "{e}");
        }
    }

    #[test]
    fn ahead_is_balanced_and_the_same_recipe_renders_identical_bits() {
        let rate = 48_000.0;
        let r = Renderer::new(rate);
        let x = noise(48_000, 3);
        let path = [Point { at: 0.0, place: Place { az: 0.0, el: 0.0, dist: 1.2 } }, Point { at: 24_000.0, place: Place { az: 300.0, el: 20.0, dist: 2.0 } }];
        let (mut l, mut rr) = (vec![0f32; x.len()], vec![0f32; x.len()]);
        r.render(&x, &path[..1], &mut l, &mut rr);
        let ratio = energy(&l) / energy(&rr);
        assert!(ratio > 0.8 && ratio < 1.25, "ahead is balanced: {ratio}");
        let (mut a, mut b) = (vec![0f32; x.len()], vec![0f32; x.len()]);
        let (mut c, mut d) = (vec![0f32; x.len()], vec![0f32; x.len()]);
        r.render(&x, &path, &mut a, &mut b);
        Renderer::new(rate).render(&x, &path, &mut c, &mut d);
        assert_eq!(a, c);
        assert_eq!(b, d);
    }

    #[test]
    fn the_path_takes_the_short_way_round() {
        let path = [Point { at: 0.0, place: Place { az: 350.0, el: 0.0, dist: 1.0 } }, Point { at: 100.0, place: Place { az: 10.0, el: 0.0, dist: 1.0 } }];
        let mid = place_at(&path, 50.0);
        assert!(mid.az.abs() < 1e-9, "350° to 10° passes through 0°: {}", mid.az);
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
            let path = [Point { at: 0.0, place: Place { az: 90.0, el: 0.0, dist: 1.2 } }];
            let (l, r) = standin(&click, &path, rate, &[128]);
            let (tl, tr) = (onset(&l), onset(&r));
            assert_eq!(tr, 2000, "the near ear is not delayed");
            let itd_ms = (tl - tr) as f64 * 1000.0 / rate;
            assert!(itd_ms > 0.6 && itd_ms < 0.7, "Woodworth's delay at 90°: {itd_ms} ms at {rate}");
            assert!(energy(&r) > 4.0 * energy(&l), "the far ear is shadowed: {} vs {}", energy(&r), energy(&l));
            // Ahead: no delay, the same shadow either side.
            let ahead = [Point { at: 0.0, place: Place { az: 0.0, el: 0.0, dist: 1.2 } }];
            let (l, r) = standin(&click, &ahead, rate, &[128]);
            assert_eq!(l, r);
            assert_eq!(onset(&l), 2000);
        }
    }

    #[test]
    fn the_stand_in_shadows_the_top_not_the_bottom() {
        let rate = 48_000.0;
        let path = [Point { at: 0.0, place: Place { az: -90.0, el: 0.0, dist: 1.2 } }];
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
}
