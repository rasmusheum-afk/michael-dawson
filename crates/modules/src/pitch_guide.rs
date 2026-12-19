//! The Pitch guide (owner's Pitch guide notes and artifact, 2026-12-19): one voice measured
//! against a reference melody every 6 ms, and each note that is off treated in one of three
//! ways. Auto-Dip makes it quieter, Auto-Wow plays its phrase a little faster or slower until it
//! lands on the melody, and Pivot picks one of the two per phrase. Nothing is rebuilt: where no
//! correction is needed the samples are copied as they are.
//!
//! The melody is the Deck's melody lane: notes with a fine offset (±50 ¢) and optional glides,
//! cubic Béziers like CSS easings, from one note to the next. A trim (Tune by ear) moves one
//! note in this clip only.
//!
//! Analysis runs on the mono sum (engine rule 7). Windows are in milliseconds and rescaled to the
//! rate (engine rule 1). This renders a cache off the audio thread, so it may allocate.

extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;
use core::f64::consts::PI;

/// The longest clip the guide takes: seven minutes.
pub const MAX_SECONDS: f64 = 420.0;
const FMIN: f64 = 55.0;
const FMAX: f64 = 1_000.0;
const HOP_MS: f64 = 6.0;
const WIN_MS: f64 = 40.0;
/// The melody may be this early or late.
const TOLERANCE_MS: f64 = 48.0;
/// The centre of a note: a quarter of a second, never across into the next note.
const CENTRE_MS: f64 = 250.0;
/// The deepest dip at full intensity.
const DIP_MAX_DB: f64 = 48.0;
const DIP_BEFORE_MS: f64 = 42.0;
const DIP_AFTER_MS: f64 = 84.0;
/// A pause pays back delay at up to ±8 % speed.
const PAYBACK_MAX: f64 = 0.08;
/// Pitched runs shorter than this are dropped.
const MIN_RUN_MS: f64 = 30.0;

pub fn hop(rate: f64) -> usize {
    (libm::round(HOP_MS / 1000.0 * rate) as usize).max(1)
}

/// A glide from a note to the next: a cubic Bézier easing (x1, y1, x2, y2) over `len` samples,
/// starting `off` samples from the next note's start (negative: before it).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Glide {
    pub off: f64,
    pub len: f64,
    pub x1: f64,
    pub y1: f64,
    pub x2: f64,
    pub y2: f64,
}

/// A melody note in buffer samples: its pitch in MIDI cents (key × 100 + fine), and a glide to
/// the next note when it has one.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Note {
    pub start: f64,
    pub len: f64,
    pub cents: f64,
    pub glide: Option<Glide>,
    /// Tune by ear, this clip only: cents.
    pub trim: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Mode {
    Dip,
    Wow,
    Pivot,
}

/// The settings (the notes' table).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    pub mode: Mode,
    /// 0 to 1: the deepest dip is 48 dB × intensity.
    pub intensity: f64,
    pub ignore_cents: f64,
    pub full_cents: f64,
    /// 0 to 1: how fast a miss is corrected, and how much vibrato is kept.
    pub speed: f64,
    /// Pivot: the timing shift above which a phrase goes to Auto-Dip, ms.
    pub pivot_ms: f64,
    /// Auto-Wow: the most a phrase may drift in time, ms.
    pub max_shift_ms: f64,
    pub pause_ms: f64,
    pub leave_cents: f64,
    pub max_correction: f64,
    pub any_octave: bool,
}

impl Default for Params {
    fn default() -> Self {
        Params { mode: Mode::Pivot, intensity: 0.7, ignore_cents: 10.0, full_cents: 90.0, speed: 0.7, pivot_ms: 30.0, max_shift_ms: 50.0, pause_ms: 200.0, leave_cents: 8.0, max_correction: 200.0, any_octave: true }
    }
}

/// One reading every 6 ms.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Frame {
    /// The sung pitch in MIDI cents, or NaN where nothing steady is heard.
    pub sung: f64,
    /// How far it can be trusted, 0 to 1.
    pub weight: f64,
    /// The melody's pitch here, or NaN between notes.
    pub reference: f64,
    /// The gap at this reading (sung minus melody, cents), or NaN.
    pub gap: f64,
    /// The centre of the note's gap here, or NaN.
    pub centre: f64,
    /// The melody note it belongs to, or −1.
    pub note: i32,
}

/// A phrase and what was done to it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Phrase {
    pub start: usize,
    pub end: usize,
    /// True: Auto-Wow; false: Auto-Dip.
    pub wow: bool,
    /// The largest timing shift inside it, in samples.
    pub shift: f64,
}

/// What the render did, for the window and the status line.
#[derive(Clone, Debug, PartialEq)]
pub struct Report {
    pub frames: Vec<Frame>,
    /// Per reading: the correction applied in cents (Auto-Wow), and the dip in dB (Auto-Dip).
    pub correction: Vec<f64>,
    pub dip_db: Vec<f64>,
    pub phrases: Vec<Phrase>,
    /// The largest timing shift anywhere, in samples.
    pub max_shift: f64,
    /// Some correction was held back to keep inside the timing limit.
    pub held_back: bool,
    /// A pause was too short to pay back all the delay.
    pub unpaid: bool,
    /// The share of voiced readings made quieter, and the deepest dip in dB.
    pub dipped: f64,
    pub deepest: f64,
    /// Per melody note: the centre of its gap before and after (cents; NaN when not sung).
    pub before: Vec<f64>,
    pub after: Vec<f64>,
}

fn cents_of(f: f64) -> f64 {
    6900.0 + 1200.0 * libm::log2(f / 440.0)
}

/// A cubic Bézier easing at x (CSS's cubic-bezier): solve x for t, return y.
pub fn ease(x: f64, g: &Glide) -> f64 {
    let x = x.clamp(0.0, 1.0);
    let bx = |t: f64| 3.0 * (1.0 - t) * (1.0 - t) * t * g.x1 + 3.0 * (1.0 - t) * t * t * g.x2 + t * t * t;
    let by = |t: f64| 3.0 * (1.0 - t) * (1.0 - t) * t * g.y1 + 3.0 * (1.0 - t) * t * t * g.y2 + t * t * t;
    let (mut lo, mut hi) = (0.0, 1.0);
    for _ in 0..40 {
        let m = 0.5 * (lo + hi);
        if bx(m) < x {
            lo = m;
        } else {
            hi = m;
        }
    }
    by(0.5 * (lo + hi))
}

/// The melody's pitch at sample `t` (MIDI cents) and the note it belongs to; NaN between notes.
pub fn melody_at(notes: &[Note], t: f64) -> (f64, i32) {
    for (i, n) in notes.iter().enumerate() {
        if let (Some(g), Some(b)) = (n.glide, notes.get(i + 1)) {
            let s = b.start + g.off;
            if t >= s && t < s + g.len && g.len > 0.0 {
                let y = ease((t - s) / g.len, &g);
                let k = if t < b.start { i } else { i + 1 };
                return (n.cents + (b.cents - n.cents) * y, k as i32);
            }
        }
    }
    for (i, n) in notes.iter().enumerate() {
        if t >= n.start && t < n.start + n.len {
            return (n.cents, i as i32);
        }
    }
    (f64::NAN, -1)
}

/// The trim at sample `t`: the note's own, moving smoothly across a glide.
fn trim_at(notes: &[Note], t: f64) -> f64 {
    for (i, n) in notes.iter().enumerate() {
        if let (Some(g), Some(b)) = (n.glide, notes.get(i + 1)) {
            let s = b.start + g.off;
            if t >= s && t < s + g.len && g.len > 0.0 {
                return n.trim + (b.trim - n.trim) * ease((t - s) / g.len, &g);
            }
        }
        if t >= n.start && t < n.start + n.len {
            return n.trim;
        }
    }
    0.0
}

/// Read the voice every 6 ms from a 40 ms window, 55 to 1000 Hz (YIN on a copy near 16 kHz),
/// with a weight for how far each reading can be trusted.
pub fn track(x: &[f32], rate: f64) -> Vec<(f64, f64)> {
    let n = x.len();
    let h = hop(rate);
    let count = n / h;
    let dec = (libm::round(rate / 16_000.0) as usize).max(1);
    let drate = rate / dec as f64;
    let y: Vec<f32> = (0..n / dec)
        .map(|i| {
            let mut s = 0f32;
            for k in 0..dec {
                s += x[i * dec + k];
            }
            s / dec as f32
        })
        .collect();
    let tmin = (libm::floor(drate / FMAX) as usize).max(2);
    let tmax = libm::ceil(drate / FMIN) as usize;
    let wd = libm::round(WIN_MS / 1000.0 * drate / 2.0) as usize;
    let wf = libm::round(WIN_MS / 1000.0 * rate) as usize;
    let mut level = vec![0f64; count];
    let mut loudest = 0f64;
    for (f, lv) in level.iter_mut().enumerate() {
        let c = f * h;
        let a = c.saturating_sub(wf / 2);
        let b = (c + wf / 2).min(n);
        let mut e = 0.0;
        for v in &x[a..b] {
            e += (*v as f64) * (*v as f64);
        }
        *lv = if b > a { e / (b - a) as f64 } else { 0.0 };
        loudest = loudest.max(*lv);
    }
    let mut dprime = vec![0f64; tmax + 2];
    let mut out = Vec::with_capacity(count);
    for f in 0..count {
        let c = f * h / dec;
        let start = c.saturating_sub(wd / 2);
        if start + wd + tmax + 1 >= y.len() || level[f] < 1e-8 || level[f] < loudest * 1e-5 {
            out.push((f64::NAN, 0.0));
            continue;
        }
        let mut run = 0.0;
        dprime[0] = 1.0;
        for tau in 1..=tmax {
            let mut d = 0.0;
            for j in 0..wd {
                let a = y[start + j] as f64 - y[start + j + tau] as f64;
                d += a * a;
            }
            run += d;
            dprime[tau] = if run > 0.0 { d * tau as f64 / run } else { 1.0 };
        }
        let mut best = 0usize;
        for tau in tmin..=tmax {
            if dprime[tau] < 0.15 {
                let mut t = tau;
                while t < tmax && dprime[t + 1] < dprime[t] {
                    t += 1;
                }
                best = t;
                break;
            }
        }
        if best == 0 {
            let mut m = f64::MAX;
            for (tau, &d) in dprime.iter().enumerate().take(tmax + 1).skip(tmin) {
                if d < m {
                    m = d;
                    best = tau;
                }
            }
        }
        let ap = dprime[best];
        if ap > 0.35 || best <= tmin || best >= tmax {
            out.push((f64::NAN, 0.0));
            continue;
        }
        // A parabola through the minimum on the decimated copy, then the exact period.
        let (a, b, cc) = (dprime[best - 1], dprime[best], dprime[best + 1]);
        let den = a - 2.0 * b + cc;
        let sh = if den > 0.0 { 0.5 * (a - cc) / den } else { 0.0 };
        let period = (best as f64 + if libm::fabs(sh) < 1.0 { sh } else { 0.0 }) * dec as f64;
        let sung = cents_of(rate / period);
        // Trust: clear periodicity and a level well above the quiet parts.
        let clear = ((0.3 - ap) / 0.2).clamp(0.0, 1.0);
        let db = 10.0 * libm::log10(level[f] / loudest + 1e-20);
        let loud = ((db + 45.0) / 15.0).clamp(0.0, 1.0);
        out.push((sung, clear * loud));
    }
    // No one-reading glitches and no octave jumps: a reading an octave from both neighbours
    // that agree is folded back to them; one far from both is dropped.
    for f in 1..count.saturating_sub(1) {
        let (p, c, q) = (out[f - 1].0, out[f].0, out[f + 1].0);
        if p.is_nan() || c.is_nan() || q.is_nan() || libm::fabs(p - q) > 100.0 {
            continue;
        }
        let m = 0.5 * (p + q);
        if libm::fabs(c - m) > 600.0 {
            let k = libm::round((m - c) / 1200.0);
            out[f].0 = c + 1200.0 * k;
            if libm::fabs(out[f].0 - m) > 150.0 {
                out[f] = (f64::NAN, 0.0);
            }
        }
    }
    // Pitched runs shorter than 30 ms are dropped.
    let min_run = (libm::round(MIN_RUN_MS / HOP_MS) as usize).max(1);
    let mut i = 0;
    while i < count {
        if out[i].0.is_nan() {
            i += 1;
            continue;
        }
        let mut j = i;
        while j < count && !out[j].0.is_nan() {
            j += 1;
        }
        if j - i < min_run {
            for o in out.iter_mut().take(j).skip(i) {
                *o = (f64::NAN, 0.0);
            }
        }
        i = j;
    }
    out
}

/// A gap wrapped to the nearest octave when any octave counts as in tune.
fn fold(g: f64, any_octave: bool) -> f64 {
    if any_octave {
        g - 1200.0 * libm::round(g / 1200.0)
    } else {
        g
    }
}

/// The readings against the melody: the gap (the smallest within ±48 ms of melody time) and the
/// centre of each note's gap (a weighted median over a quarter second inside the note).
pub fn measure(tr: &[(f64, f64)], notes: &[Note], rate: f64, any_octave: bool) -> Vec<Frame> {
    let h = hop(rate) as f64;
    let tol = libm::round(TOLERANCE_MS / HOP_MS) as i64;
    let count = tr.len();
    let refs: Vec<(f64, i32)> = (0..count).map(|f| melody_at(notes, f as f64 * h)).collect();
    let mut frames: Vec<Frame> = Vec::with_capacity(count);
    for f in 0..count {
        let (sung, w) = tr[f];
        let (reference, note) = refs[f];
        let mut gap = f64::NAN;
        if !sung.is_nan() {
            let mut best = f64::INFINITY;
            for d in -tol..=tol {
                let k = f as i64 + d;
                if k < 0 || k >= count as i64 {
                    continue;
                }
                let r = refs[k as usize].0;
                if r.is_nan() {
                    continue;
                }
                let g = fold(sung - r, any_octave);
                if libm::fabs(g) < libm::fabs(best) {
                    best = g;
                }
            }
            if best.is_finite() {
                gap = best;
            }
        }
        frames.push(Frame { sung, weight: if gap.is_nan() { 0.0 } else { w }, reference, gap, centre: f64::NAN, note });
    }
    let half = (libm::round(CENTRE_MS / 2.0 / HOP_MS) as usize).max(1);
    let mut pool: Vec<(f64, f64)> = Vec::with_capacity(2 * half + 1);
    for f in 0..count {
        if frames[f].gap.is_nan() || frames[f].note < 0 {
            continue;
        }
        let k = frames[f].note;
        pool.clear();
        let a = f.saturating_sub(half);
        let b = (f + half + 1).min(count);
        for fr in &frames[a..b] {
            if fr.note == k && !fr.gap.is_nan() && fr.weight > 0.05 {
                pool.push((fr.gap, fr.weight));
            }
        }
        if pool.is_empty() {
            continue;
        }
        pool.sort_by(|x, y| x.0.total_cmp(&y.0));
        let total: f64 = pool.iter().map(|p| p.1).sum();
        let mut acc = 0.0;
        let mut med = pool[pool.len() - 1].0;
        for p in pool.iter() {
            acc += p.1;
            if acc >= total / 2.0 {
                med = p.0;
                break;
            }
        }
        frames[f].centre = med;
    }
    frames
}

/// The phrases: stretches between pauses of `pause_ms` or more without a steady pitch.
pub fn phrases(frames: &[Frame], rate: f64, pause_ms: f64) -> Vec<(usize, usize)> {
    let h = hop(rate);
    let pause = (libm::round(pause_ms / HOP_MS) as usize).max(1);
    let mut out: Vec<(usize, usize)> = Vec::new();
    let mut start: Option<usize> = None;
    let mut last = 0usize;
    for (f, fr) in frames.iter().enumerate() {
        let on = !fr.sung.is_nan() && fr.weight > 0.05;
        if on {
            if let Some(s) = start {
                if f - last > pause {
                    out.push((s * h, (last + 1) * h));
                    start = Some(f);
                }
            } else {
                start = Some(f);
            }
            last = f;
        }
    }
    if let Some(s) = start {
        out.push((s * h, (last + 1) * h));
    }
    out
}

fn smoothstep(x: f64) -> f64 {
    let x = x.clamp(0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

/// The dip in dB at each reading (before its edges are widened).
fn dips(frames: &[Frame], notes: &[Note], p: &Params, rate: f64) -> Vec<f64> {
    let h = hop(rate) as f64;
    let span = (p.full_cents - p.ignore_cents).max(1.0);
    frames
        .iter()
        .enumerate()
        .map(|(f, fr)| {
            if fr.centre.is_nan() || fr.weight < 0.2 {
                return 0.0;
            }
            // A trim judges the note as if the voice were that much higher.
            let c = fold(fr.centre + trim_at(notes, f as f64 * h), p.any_octave);
            DIP_MAX_DB * p.intensity * smoothstep((libm::fabs(c) - p.ignore_cents) / span) * fr.weight.min(1.0)
        })
        .collect()
}

/// Widen each dip 42 ms before and 84 ms after, then soften its edges.
fn widen(d: &[f64]) -> Vec<f64> {
    let before = libm::round(DIP_BEFORE_MS / HOP_MS) as usize;
    let after = libm::round(DIP_AFTER_MS / HOP_MS) as usize;
    let n = d.len();
    let mut w = vec![0f64; n];
    for i in 0..n {
        let a = i.saturating_sub(after);
        let b = (i + before + 1).min(n);
        let mut m = 0.0f64;
        for v in &d[a..b] {
            m = m.max(*v);
        }
        w[i] = m;
    }
    // Soft edges: a short raised-cosine smoothing (five readings, 30 ms).
    let k = [0.0670, 0.25, 0.366, 0.25, 0.0670];
    let mut s = vec![0f64; n];
    for i in 0..n {
        let mut acc = 0.0;
        for (j, kj) in k.iter().enumerate() {
            let idx = i as i64 + j as i64 - 2;
            if idx >= 0 && (idx as usize) < n {
                acc += w[idx as usize] * kj;
            }
        }
        s[i] = if w[i] == 0.0 && acc < 1e-9 { 0.0 } else { acc.max(if w[i] > 0.0 { 0.0 } else { 0.0 }) };
    }
    s
}

/// How long the correction takes to fall to 1/e for a 100-cent miss, by retune speed (fitted to
/// the notes: within 10 % after 620 ms at 30 %, 200 ms at 70 %, 110 ms at 100 %).
fn tau_ms(speed: f64) -> f64 {
    let pts = [(0.0, 600.0), (0.3, 269.0), (0.7, 87.0), (1.0, 48.0)];
    let s = speed.clamp(0.0, 1.0);
    for w in pts.windows(2) {
        let ((a, ta), (b, tb)) = (w[0], w[1]);
        if s <= b {
            return ta + (tb - ta) * (s - a) / (b - a);
        }
    }
    48.0
}

/// The correction Auto-Wow aims at for a reading (cents of pitch change), before smoothing.
fn wow_target(fr: &Frame, p: &Params) -> f64 {
    if fr.centre.is_nan() || fr.weight < 0.5 {
        return 0.0;
    }
    let e = fr.centre;
    let a = libm::fabs(e);
    if a <= p.leave_cents {
        return 0.0;
    }
    let mut amount = a - p.leave_cents;
    // A ceiling: past the largest correction, less and less; past twice it, left as sung.
    if a > p.max_correction {
        amount = if a >= 2.0 * p.max_correction { 0.0 } else { p.max_correction * (2.0 - a / p.max_correction) };
    }
    amount = amount.min(p.max_correction);
    let mut t = -libm::copysign(amount, e);
    // Above 70 % the vibrato is pulled toward the target too, down to 18 % of its depth at 100 %.
    if p.speed > 0.7 && !fr.gap.is_nan() {
        let wob = fr.gap - fr.centre;
        if libm::fabs(wob) < 100.0 {
            t -= wob * (p.speed - 0.7) / 0.3 * 0.82;
        }
    }
    t * fr.weight.min(1.0)
}

/// The smoothed correction at each reading: it closes on the target at a rate that grows with
/// the size of the miss.
fn follow(targets: &[f64], rate: f64, speed: f64) -> Vec<f64> {
    let h_ms = hop(rate) as f64 / rate * 1000.0;
    let tau = tau_ms(speed);
    let mut c = 0.0;
    targets
        .iter()
        .map(|&t| {
            let e = t - c;
            let k = tau * libm::sqrt(100.0 / libm::fabs(e).max(10.0));
            c += e * (1.0 - libm::exp(-h_ms / k));
            if libm::fabs(c) < 1e-9 {
                c = 0.0;
            }
            c
        })
        .collect()
}

/// A correction curve per sample, from one per reading (linear between readings).
fn per_sample(per_frame: &[f64], h: usize, n: usize, f: usize) -> f64 {
    let i = f / h;
    let u = (f % h) as f64 / h as f64;
    let a = per_frame.get(i).copied().unwrap_or(0.0);
    let b = per_frame.get(i + 1).copied().unwrap_or(a);
    let _ = n;
    a + (b - a) * u
}

/// The time map: the read position at each sample, from a correction in cents per sample
/// (`raw(i)` times the phrase's factor) over a phrase list; pauses pay back the delay at up to
/// ±8 % speed, eased in and out. Phrase by phrase, in order, `decide(k, shift, factor)` sees the
/// largest shift phrase k would take with its factor (the delay carried into it counted) and may
/// give a new factor to try; it is asked at most four times a phrase. Returns the positions, each
/// phrase's largest shift, and whether a pause left delay unpaid. Two to five passes over the
/// samples, whatever the number of phrases.
fn time_map(raw: &dyn Fn(usize) -> f64, phrases: &[(usize, usize)], n: usize, factor: &mut [f64], decide: &mut dyn FnMut(usize, f64, f64) -> Option<f64>) -> (Vec<f64>, Vec<f64>, bool) {
    let mut pos = vec![0f64; n];
    let mut shifts = vec![0f64; phrases.len()];
    let mut unpaid = false;
    let mut p = 0.0f64;
    let mut i = 0usize;
    let mut k = 0usize;
    // How a phrase's read position moves at sample j with factor f.
    let step = |j: usize, f: f64| if f == 0.0 { 1.0 } else { libm::exp2(raw(j) * f / 1200.0) };
    while i < n {
        // A phrase that ends before here (or is empty) is passed by.
        if k < phrases.len() && phrases[k].1.min(n) <= i {
            k += 1;
            continue;
        }
        // Inside a phrase: read at 2^(c/1200).
        if k < phrases.len() && i >= phrases[k].0 {
            let end = phrases[k].1.min(n);
            for _ in 0..4 {
                let (mut q, mut most) = (p, 0.0f64);
                for j in i..end {
                    most = most.max(libm::fabs(q - j as f64));
                    q += step(j, factor[k]);
                }
                match decide(k, most, factor[k]) {
                    Some(f) if f != factor[k] => factor[k] = f,
                    _ => break,
                }
            }
            while i < end {
                pos[i] = p;
                let d = libm::fabs(p - i as f64);
                if d > shifts[k] {
                    shifts[k] = d;
                }
                p += step(i, factor[k]);
                i += 1;
            }
            k += 1;
            continue;
        }
        // A pause until the next phrase (or the end): pay the delay back.
        let next = if k < phrases.len() { phrases[k].0.min(n) } else { n };
        let len = next.saturating_sub(i);
        let debt = p - i as f64;
        if len == 0 {
            // Cannot happen with phrases in order inside n; never loop on it.
            k += 1;
            continue;
        }
        if libm::fabs(debt) < 1e-9 {
            for slot in pos.iter_mut().take(next).skip(i) {
                *slot = i as f64;
                i += 1;
            }
            p = i as f64;
            continue;
        }
        // A raised-cosine hump of speed change whose sum is the debt, at most 8 % at its peak.
        let most = PAYBACK_MAX * len as f64 / 2.0;
        let pay = if libm::fabs(debt) > most {
            unpaid = true;
            libm::copysign(most, debt)
        } else {
            debt
        };
        let start = i;
        for j in 0..len {
            pos[start + j] = p;
            let u = (j as f64 + 0.5) / len as f64;
            let hump = (1.0 - libm::cos(2.0 * PI * u)) / len as f64;
            p += 1.0 - pay * hump;
        }
        i = next;
        if libm::fabs(p - i as f64) < 1e-6 {
            p = i as f64;
        }
    }
    (pos, shifts, unpaid)
}

/// The 64-point windowed-sinc reader: exact at whole positions.
pub struct Reader {
    k: Vec<f64>,
}

const PHASES: usize = 1_024;
const TAPS: usize = 64;

impl Reader {
    pub fn new() -> Reader {
        let mut k = vec![0.0; (PHASES + 1) * TAPS];
        for ph in 0..=PHASES {
            let fr = ph as f64 / PHASES as f64;
            let mut s = 0.0;
            for t in 0..TAPS {
                let x = t as f64 - (TAPS / 2 - 1) as f64 - fr;
                let sinc = if libm::fabs(x) < 1e-12 { 1.0 } else if x == libm::floor(x) { 0.0 } else { libm::sin(PI * x) / (PI * x) };
                let w = if libm::fabs(x) < TAPS as f64 / 2.0 { 0.42 + 0.5 * libm::cos(2.0 * PI * x / TAPS as f64) + 0.08 * libm::cos(4.0 * PI * x / TAPS as f64) } else { 0.0 };
                k[ph * TAPS + t] = sinc * w;
                s += sinc * w;
            }
            for t in 0..TAPS {
                k[ph * TAPS + t] /= s;
            }
        }
        Reader { k }
    }

    pub fn read(&self, x: &[f32], p: f64) -> f32 {
        let i = libm::floor(p);
        let fr = p - i;
        let i = i as i64;
        if fr == 0.0 {
            return if i >= 0 && (i as usize) < x.len() { x[i as usize] } else { 0.0 };
        }
        let ph = libm::round(fr * PHASES as f64) as usize;
        let o = ph * TAPS;
        let mut s = 0.0;
        for t in 0..TAPS {
            let j = i - (TAPS / 2 - 1) as i64 + t as i64;
            if j >= 0 && (j as usize) < x.len() {
                s += x[j as usize] as f64 * self.k[o + t];
            }
        }
        s as f32
    }
}

impl Default for Reader {
    fn default() -> Self {
        Reader::new()
    }
}

/// Run the guide over one or two channels in place. `notes` are in buffer samples.
pub fn render(chans: &mut [&mut [f32]], rate: f64, notes: &[Note], p: &Params) -> Report {
    let n = chans.iter().map(|c| c.len()).min().unwrap_or(0);
    // Both channels are analysed from their mono sum and processed alike.
    let mono: Vec<f32> = (0..n)
        .map(|i| {
            let mut s = 0.0f32;
            for c in chans.iter() {
                s += c[i];
            }
            s / chans.len().max(1) as f32
        })
        .collect();
    let tr = track(&mono, rate);
    let frames = measure(&tr, notes, rate, p.any_octave);
    let h = hop(rate);
    let ph = phrases(&frames, rate, p.pause_ms);
    let count = frames.len();
    let raw_dips = dips(&frames, notes, p, rate);
    let targets: Vec<f64> = frames.iter().map(|f| wow_target(f, p)).collect();
    // The trims are added after the algorithm, inside each note (Auto-Wow).
    let trim_t: Vec<f64> = (0..count).map(|f| if frames[f].note >= 0 && !frames[f].sung.is_nan() { trim_at(notes, (f * h) as f64) } else { 0.0 }).collect();
    // Each phrase starts from no correction: the follower runs inside phrases only.
    let mut base = vec![0f64; count];
    let mut trims = vec![0f64; count];
    for &(a, b) in &ph {
        let (fa, fb) = (a / h, (b / h + 1).min(count));
        if fa >= fb {
            continue;
        }
        let mut t = targets[fa..fb].to_vec();
        let mut r = trim_t[fa..fb].to_vec();
        // Eased back to nothing by the phrase's end.
        let ease_n = (libm::round(30.0 / HOP_MS) as usize).min(t.len());
        for j in 0..ease_n {
            let k = t.len() - 1 - j;
            let w = j as f64 / ease_n as f64;
            t[k] *= w;
            r[k] *= w;
        }
        base[fa..fb].copy_from_slice(&follow(&t, rate, p.speed));
        trims[fa..fb].copy_from_slice(&follow(&r, rate, 1.0));
    }
    let limit = (if p.mode == Mode::Pivot { p.pivot_ms } else { p.max_shift_ms }) / 1000.0 * rate;
    let phrase_of = |s: usize| ph.iter().position(|&(a, b)| s >= a && s < b);
    let raw = |i: usize| per_sample(&base, h, n, i) + per_sample(&trims, h, n, i);
    // Each phrase's factor on the correction: 1 retuned in full, less when held back, 0 dipped.
    let mut factor = vec![if p.mode == Mode::Dip { 0.0 } else { 1.0 }; ph.len()];
    let mut held = false;
    let (pos, shifts, unpaid) = match p.mode {
        Mode::Dip => time_map(&raw, &ph, n, &mut factor, &mut |_, _, _| None),
        // Pivot, phrase by phrase in order: a phrase that would drift past the threshold
        // (counting any delay carried into it) keeps its timing and is dipped.
        Mode::Pivot => time_map(&raw, &ph, n, &mut factor, &mut |_, shift, f| if f > 0.0 && shift > limit { Some(0.0) } else { None }),
        // Auto-Wow: a phrase that would drift past the limit is scaled down as a whole.
        Mode::Wow => time_map(&raw, &ph, n, &mut factor, &mut |_, shift, f| {
            if f > 0.0 && shift > limit + 0.5 {
                held = true;
                Some(f * limit / shift)
            } else {
                None
            }
        }),
    };
    let wow: Vec<bool> = factor.iter().map(|&f| f > 0.0).collect();
    // The dips: everywhere in Auto-Dip, in the dipped phrases in Pivot, nowhere in Auto-Wow.
    let mut d = vec![0f64; count];
    for f in 0..count {
        let s = f * h;
        let use_dip = match p.mode {
            Mode::Dip => true,
            Mode::Wow => false,
            Mode::Pivot => phrase_of(s).map(|k| !wow[k]).unwrap_or(false),
        };
        if use_dip {
            d[f] = raw_dips[f];
        }
    }
    let d = widen(&d);
    // Render: read along the map (exact copies where it sits on whole samples), then the gain.
    let reader = Reader::new();
    let moved = pos.iter().enumerate().any(|(i, &q)| q != i as f64);
    for c in chans.iter_mut() {
        if moved {
            let src: Vec<f32> = c[..n].to_vec();
            for i in 0..n {
                c[i] = reader.read(&src, pos[i]);
            }
        }
        for i in 0..n {
            let db = per_sample(&d, h, n, i);
            if db > 1e-6 {
                c[i] *= libm::pow(10.0, -db / 20.0) as f32;
            }
        }
    }
    // The report.
    let correction: Vec<f64> = (0..count).map(|f| match phrase_of(f * h) { Some(k) if f * h < n && factor[k] > 0.0 => raw(f * h) * factor[k], _ => 0.0 }).collect();
    let voiced = frames.iter().filter(|f| !f.sung.is_nan()).count();
    let dipped_n = frames.iter().zip(d.iter()).filter(|(f, &x)| !f.sung.is_nan() && x > 0.5).count();
    let deepest = d.iter().fold(0.0f64, |m, &x| m.max(x));
    let mut before = vec![f64::NAN; notes.len()];
    let mut after = vec![f64::NAN; notes.len()];
    for (k, b) in before.iter_mut().enumerate() {
        let (mut s, mut w, mut sa) = (0.0, 0.0, 0.0);
        for (f, fr) in frames.iter().enumerate() {
            if fr.note == k as i32 && !fr.centre.is_nan() {
                s += fr.centre * fr.weight;
                sa += (fr.centre + correction[f]) * fr.weight;
                w += fr.weight;
            }
        }
        if w > 0.0 {
            *b = s / w;
            after[k] = sa / w;
        }
    }
    let phr: Vec<Phrase> = ph.iter().enumerate().map(|(k, &(a, b))| Phrase { start: a, end: b, wow: wow[k] && p.mode != Mode::Dip, shift: shifts.get(k).copied().unwrap_or(0.0) }).collect();
    let max_shift = phr.iter().filter(|x| x.wow).fold(0.0f64, |m, x| m.max(x.shift));
    Report {
        frames,
        correction,
        dip_db: d,
        phrases: phr,
        max_shift,
        held_back: held,
        unpaid,
        dipped: if voiced > 0 { dipped_n as f64 / voiced as f64 } else { 0.0 },
        deepest,
        before,
        after,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f64 = 48_000.0;

    /// How many samples differ.
    fn differ(a: &[f32], b: &[f32]) -> usize {
        a.iter().zip(b.iter()).filter(|(x, y)| x != y).count() + a.len().abs_diff(b.len())
    }

    /// A voice: notes of (seconds, length, Hz) with pauses, a few harmonics, at 48 kHz.
    fn voice(parts: &[(f64, f64, f64)], total: f64) -> Vec<f32> {
        let n = (total * RATE) as usize;
        let mut x = vec![0f32; n];
        for &(s, len, hz) in parts {
            let a = (s * RATE) as usize;
            let b = ((s + len) * RATE) as usize;
            let mut ph = 0.0;
            for (i, slot) in x.iter_mut().enumerate().take(b.min(n)).skip(a) {
                let t = (i - a) as f64 / RATE;
                let env = (t / 0.02).min(1.0) * (((s + len) - (i as f64 / RATE)) / 0.02).min(1.0);
                ph += 2.0 * PI * hz / RATE;
                *slot = (0.3 * env * (libm::sin(ph) + 0.4 * libm::sin(2.0 * ph) + 0.2 * libm::sin(3.0 * ph))) as f32;
            }
        }
        x
    }

    fn hz(key: f64) -> f64 {
        440.0 * libm::exp2((key - 69.0) / 12.0)
    }

    fn note(s: f64, len: f64, key: f64) -> Note {
        Note { start: s * RATE, len: len * RATE, cents: key * 100.0, glide: None, trim: 0.0 }
    }

    #[test]
    fn a_voice_already_in_tune_comes_out_identical() {
        let parts = [(0.2, 0.6, hz(60.0)), (1.2, 0.6, hz(62.0))];
        let x = voice(&parts, 2.2);
        let notes = [note(0.2, 0.6, 60.0), note(1.2, 0.6, 62.0)];
        for mode in [Mode::Wow, Mode::Pivot, Mode::Dip] {
            let mut y = x.clone();
            let r = render(&mut [&mut y[..]], RATE, &notes, &Params { mode, ..Params::default() });
            assert_eq!(differ(&y, &x), 0, "{mode:?}");
            assert!(r.before.iter().all(|b| libm::fabs(*b) < 3.0), "{:?}", r.before);
        }
    }

    #[test]
    fn auto_dip_lowers_a_note_by_the_curve_and_keeps_the_good_one() {
        // The second note 50 cents sharp: with the defaults about 17 dB quieter.
        let parts = [(0.2, 0.6, hz(60.0)), (1.2, 0.6, hz(62.5))];
        let x = voice(&parts, 2.2);
        let notes = [note(0.2, 0.6, 60.0), note(1.2, 0.6, 62.0)];
        let mut y = x.clone();
        let r = render(&mut [&mut y[..]], RATE, &notes, &Params { mode: Mode::Dip, ..Params::default() });
        assert!(libm::fabs(r.before[1] - 50.0) < 3.0, "{:?}", r.before);
        let expect = 48.0 * 0.7 * smoothstep((50.0 - 10.0) / 80.0);
        assert!(libm::fabs(r.deepest - expect) < 2.0, "{} vs {expect}", r.deepest);
        // The good note is untouched, sample for sample, away from the dip's edges.
        let a = (0.3 * RATE) as usize;
        let b = (0.7 * RATE) as usize;
        assert_eq!(differ(&y[a..b], &x[a..b]), 0);
        // Timing never moves.
        assert_eq!(r.max_shift, 0.0);
    }

    #[test]
    fn auto_wow_lands_a_sharp_note_and_every_phrase_starts_on_time() {
        let parts = [(0.2, 0.8, hz(60.3)), (1.6, 0.6, hz(62.0))];
        let x = voice(&parts, 2.6);
        let notes = [note(0.2, 0.8, 60.0), note(1.6, 0.6, 62.0)];
        let mut y = x.clone();
        let r = render(&mut [&mut y[..]], RATE, &notes, &Params { mode: Mode::Wow, ..Params::default() });
        // 30 cents sharp, 8 left alone: corrected toward the melody, never past it.
        assert!(r.after[0].abs() < r.before[0].abs() - 10.0, "{:?} -> {:?}", r.before, r.after);
        assert!(r.after[0] > -1.0);
        // Within the timing limit, and the second phrase starts on time (copied exactly).
        assert!(r.max_shift <= 0.050 * RATE + 1.0, "{}", r.max_shift);
        let a = (1.7 * RATE) as usize;
        let b = (2.1 * RATE) as usize;
        assert_eq!(differ(&y[a..b], &x[a..b]), 0);
        // Measured again, the sharp note sits nearer the melody.
        let tr = track(&y, RATE);
        let again = measure(&tr, &notes, RATE, true);
        let c: Vec<f64> = again.iter().filter(|f| f.note == 0 && !f.centre.is_nan()).map(|f| f.centre).collect();
        let mean = c.iter().sum::<f64>() / c.len() as f64;
        assert!(mean < 22.0 && mean > 0.0, "{mean}");
    }

    #[test]
    fn pivot_dips_a_long_bad_phrase_and_wows_the_good_ones() {
        let parts = [(0.2, 0.5, hz(60.12)), (1.0, 3.0, hz(60.9)), (4.4, 0.5, hz(62.13))];
        let x = voice(&parts, 5.2);
        let notes = [note(0.2, 0.5, 60.0), note(1.0, 3.0, 60.0), note(4.4, 0.5, 62.0)];
        let mut y = x.clone();
        let r = render(&mut [&mut y[..]], RATE, &notes, &Params { mode: Mode::Pivot, ..Params::default() });
        assert_eq!(r.phrases.len(), 3, "{:?}", r.phrases);
        assert_eq!(r.phrases.iter().map(|p| p.wow).collect::<Vec<_>>(), vec![true, false, true]);
        assert!(r.max_shift <= 0.030 * RATE + 1.0);
        // The dipped phrase keeps its timing: it is the input times a gain.
        let a = (1.5 * RATE) as usize;
        for i in a..a + 1000 {
            if x[i] != 0.0 {
                let g = y[i] / x[i];
                assert!(g > 0.0 && g < 1.0);
            }
        }
    }

    #[test]
    fn a_glide_is_followed_and_a_trim_moves_one_note() {
        let g = Glide { off: -2400.0, len: 4800.0, x1: 0.42, y1: 0.0, x2: 0.58, y2: 1.0 };
        let notes = [Note { glide: Some(g), ..note(0.0, 1.0, 60.0) }, note(1.0, 1.0, 62.0)];
        let (mid, _) = melody_at(&notes, RATE);
        assert!(libm::fabs(mid - 6100.0) < 1.0, "{mid}");
        let (before, _) = melody_at(&notes, RATE - 2400.0);
        assert!(libm::fabs(before - 6000.0) < 1e-6);
        // Auto-Dip with a trim: +20 cents makes a flat note's dip shallower.
        let parts = [(0.2, 0.8, hz(59.6))];
        let x = voice(&parts, 1.4);
        let plain = [note(0.2, 0.8, 60.0)];
        let trimmed = [Note { trim: 20.0, ..note(0.2, 0.8, 60.0) }];
        let (mut y1, mut y2) = (x.clone(), x.clone());
        let r1 = render(&mut [&mut y1[..]], RATE, &plain, &Params { mode: Mode::Dip, ..Params::default() });
        let r2 = render(&mut [&mut y2[..]], RATE, &trimmed, &Params { mode: Mode::Dip, ..Params::default() });
        assert!(r2.deepest < r1.deepest - 3.0, "{} {}", r1.deepest, r2.deepest);
    }

    #[test]
    fn the_reader_is_exact_on_whole_samples() {
        let r = Reader::new();
        let x: Vec<f32> = (0..200).map(|i| libm::sin(i as f64 * 0.1) as f32).collect();
        for i in 0..200 {
            assert_eq!(r.read(&x, i as f64), x[i]);
        }
        // Between samples, close to the true sine in the middle.
        let v = r.read(&x, 100.5) as f64;
        assert!(libm::fabs(v - libm::sin(100.5 * 0.1)) < 1e-3, "{v}");
    }
}
