//! PAN+'s binaural render (draft pp. 71–72; docs/spec/modules/pan-plus.md), ported from the PAN+
//! demo's KEMAR path and made to move: a mono source placed at an angle, a height and a distance
//! that may change over time (a position lane), rendered for headphones.
//!
//! As in the demo: the KEMAR magnitude for a direction is interpolated between the two nearest
//! measured elevations and, on each, the two nearest azimuths; it is normalised against a mix of
//! the frontal and the diffuse-field response (colour 0.4) and tapered outside 100 Hz to 20 kHz;
//! the near-field level cue grows inside 1 m and air absorption softens the top with distance;
//! each ear's response is made minimum-phase (cepstral folding) and placed at half the interaural
//! delay either side of a fixed base delay, with an 8-tap windowed sinc; the pair is normalised to
//! unit energy and scaled by 1 / distance (from 0.3 m). Everything the demo states at 48 kHz is
//! rescaled to the project's rate (engine rule 1).
//!
//! Moving: the input is cut into 20 ms blocks; each block is filtered by the response for the
//! position at its centre (overlap-add, so a block's tail keeps the response it started with).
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
    /// place, with the demo's default listener settings.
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
        // The near-field level cue (inside 1 m) and air absorption (both on with the distance cue).
        let d2r = PI / 180.0;
        let side = libm::fabs(libm::sin(p.az * d2r) * libm::cos(el * d2r));
        if p.dist < 1.0 {
            let g = 1.0 + 0.9 * (1.0 - libm::fmax(p.dist, 0.25)) * side;
            for k in 0..NB {
                let (m, d) = ((l[k] + r[k]) / 2.0, (l[k] - r[k]) / 2.0);
                l[k] = m + g * d;
                r[k] = m - g * d;
            }
        }
        let fc = 22_000.0 / (1.0 + 0.25 * p.dist);
        for k in 0..NB {
            let f = k as f64 * FSR / NFFT as f64;
            let cut = 10.0 * libm::log10(1.0 + (f / fc) * (f / fc));
            l[k] -= cut;
            r[k] -= cut;
        }
        (l, r, clamp(itd, -72.0, 72.0))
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
    n: usize,
    fft: Fft,
    cep: Fft,
}

impl Renderer {
    pub fn new(rate: f64) -> Renderer {
        let lir = (libm::round(LIR_MS * rate / 1000.0) as usize).max(16);
        let base = libm::round(BASE_48 * rate / FSR);
        let lh = lir + base as usize + libm::ceil(72.0 * rate / FSR) as usize + 16;
        let block = (libm::round(BLOCK_MS * rate / 1000.0) as usize).max(64);
        let mut n = 1;
        while n < block + lh {
            n <<= 1;
        }
        Renderer { set: kemar(), rate, lir, base, lh, block, n, fft: Fft::new(n), cep: Fft::new(NFFT) }
    }

    /// The pair of responses for a place (left, right), each `lh` long, as the demo builds them.
    pub fn responses(&self, p: Place) -> (Vec<f64>, Vec<f64>) {
        let (l, r, itd48) = self.set.shape(p);
        let il = self.min_phase(&l);
        let ir = self.min_phase(&r);
        let mut e = 0.0;
        for i in 0..self.lir {
            e += il[i] * il[i] + ir[i] * ir[i];
        }
        let g = (if e > 0.0 { 1.0 / libm::sqrt(e) } else { 1.0 }) / libm::fmax(p.dist, 0.3);
        let itd = itd48 * self.rate / FSR;
        let mut hl = vec![0f64; self.lh];
        let mut hr = vec![0f64; self.lh];
        add_ir(&mut hl, &il, self.base - itd / 2.0, g);
        add_ir(&mut hr, &ir, self.base + itd / 2.0, g);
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
        // Only the stretch the current block still adds to is kept: tail[i] is position start + i.
        // Each position sums its blocks' parts in block order, so the bits are those of a
        // whole-song accumulator, without holding the whole song twice in f64.
        let mut tail_l = vec![0f64; n];
        let mut tail_r = vec![0f64; n];
        let mut re = vec![0f64; n];
        let mut im = vec![0f64; n];
        let mut hre = vec![0f64; n];
        let mut him = vec![0f64; n];
        let mut last: Option<Place> = None;
        let emit = |pos: usize, l: f64, r: f64, out_l: &mut [f32], out_r: &mut [f32]| {
            if pos >= base && pos - base < len {
                out_l[pos - base] = l as f32;
                out_r[pos - base] = r as f32;
            }
        };
        let mut start = 0;
        while start < len {
            let end = (start + self.block).min(len);
            let place = quantise(place_at(path, (start + end) as f64 / 2.0));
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
            re.iter_mut().for_each(|v| *v = 0.0);
            im.iter_mut().for_each(|v| *v = 0.0);
            for i in start..end {
                re[i - start] = input[i] as f64;
            }
            if re.iter().any(|&v| v != 0.0) {
                self.fft.run(&mut re, &mut im, false);
                // X is real, so X·H = X·H_L + i·X·H_R, and its inverse holds the left ear in the real
                // part and the right in the imaginary part.
                for k in 0..n {
                    let (a, b) = (re[k], im[k]);
                    re[k] = a * hre[k] - b * him[k];
                    im[k] = a * him[k] + b * hre[k];
                }
                self.fft.run(&mut re, &mut im, true);
                for i in 0..n {
                    tail_l[i] += re[i];
                    tail_r[i] += im[i];
                }
            }
            // Positions before the next block's start are final.
            let step = end - start;
            for i in 0..step {
                emit(start + i, tail_l[i], tail_r[i], out_l, out_r);
            }
            tail_l.copy_within(step.., 0);
            tail_r.copy_within(step.., 0);
            for i in n - step..n {
                tail_l[i] = 0.0;
                tail_r[i] = 0.0;
            }
            start = end;
        }
        for i in 0..n {
            emit(start + i, tail_l[i], tail_r[i], out_l, out_r);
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
/// its angle to the source (α from 2 facing the ear to 0.1 at 150° away). Height only narrows
/// the lateral angle; front and back are alike. Level follows 1 / distance (from 0.3 m), as the
/// final render does; the pair keeps one energy in every direction, scaled so a source ahead
/// matches the final render.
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
const STANDIN_SCALE: f64 = 1.175;
/// How often the place is read (0.667 ms: 32 samples at 48 kHz); the settings glide in between.
const STANDIN_STEP_MS: f64 = 32.0 / 48.0;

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
    let dist = if p.dist.is_finite() { libm::fmax(p.dist, 0.3) } else { 1.0 };
    let (alpha_l, alpha_r) = (alpha(-x), alpha(x));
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
        gain: STANDIN_SCALE * norm / dist,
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
            // The two ears straddle the dry click (the base delay is taken off; each ear is half
            // the interaural delay either side).
            let mid = (tl + tr) / 2;
            assert!((1995..=2005).contains(&mid), "the ears' middle at {mid}");
            // Unit energy at 1 m.
            assert!((energy(&l) + energy(&rr) - 1.0).abs() < 0.1, "{}", energy(&l) + energy(&rr));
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
