//! Smart-rider's analysis (draft pp. 67–69; docs/spec/modules/smart-rider.md). The Smart-rider is
//! a curve-maker, not an audio processor: it reads the signal at its slot (a mono sum, engine
//! rule 7) and finds what to ride. Three detectors, as the draft lays them out:
//!
//! - Transients: pops (a low-frequency burst) and clicks (a burst under 6 ms) that stand out above
//!   the 100 ms around them. Their dips lead the burst by its own rise time, 5 to 60 ms (p. 68).
//! - Non-tonal: sibilants (most of the energy above 4 kHz) and breaths (the other non-tonal runs),
//!   measured K-weighted over 20 ms frames against the tonal level of the 3 s around them (p. 69,
//!   "What I'd flag", 2). Sibilants count fully, breaths half ("low breaths least").
//! - Tonal leveling, the Leveler: each phrase's tonal loudness against the whole performance's
//!   median, lowering favoured over raising, held across the gaps between phrases (p. 68).
//!
//! Each event carries its dip or lift at unit strength as a trapezoid of four nodes; the page
//! scales them by Intensity and the detectors' trims (p. 69, "What I'd flag", 4). Everything is
//! libm and fixed-order sums, so the same input and settings give the same events.
#![allow(clippy::too_many_arguments, clippy::needless_range_loop)]
extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;
use dsp_core::biquad::{Coeffs, Kind as Shape, Params as Bq, State};
use dsp_core::loudness::{k_filters, KState};

/// What an event is (p. 69, the events list's filter chips).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Pop = 0,
    Click = 1,
    Sibilant = 2,
    Breath = 3,
    Phrase = 4,
    /// The fading end of a phrase, to lift (owner's list, 2026-12-20, "Tail-lift").
    Tail = 5,
}

/// One detector's switch and its one Sensitivity, 0 to 1 (Simple shows these, p. 69).
#[derive(Clone, Copy, Debug)]
pub struct Detector {
    pub on: bool,
    pub sensitivity: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct Params {
    pub transients: Detector,
    pub nontonal: Detector,
    pub tonal: Detector,
    /// Owner's list, 2026-12-20 ("Balance tonal and non-tonal"): every sibilant and breath is
    /// reported with its level against the tonal level around it (`depth_db` = level − tonal
    /// level, in dB), so the page can set how far under the singing they sit without analysing
    /// again. Off: the draft's thresholds and dips, as before.
    pub relative: bool,
    /// Owner's list, 2026-12-20 ("Tail-lift"): report each phrase's fading end, its `depth_db`
    /// how far (dB) it sits under the phrase's own level.
    pub tails: bool,
}

impl Params {
    pub const DEFAULT: Params = Params {
        transients: Detector { on: true, sensitivity: 0.5 },
        nontonal: Detector { on: true, sensitivity: 0.5 },
        tonal: Detector { on: true, sensitivity: 0.5 },
        relative: false,
        tails: false,
    };
}

/// A tail shorter than this is not lifted.
pub const TAIL_MIN_MS: f64 = 60.0;
/// A tail is read over at most the last this-many milliseconds of its phrase.
pub const TAIL_MAX_MS: f64 = 800.0;
/// A frame is in the tail once it is this far under its phrase's level (dB).
pub const TAIL_UNDER_DB: f64 = 3.0;

/// One ride: zero at `lead`, `depth_db` from `start` to `end`, zero again at `tail`. Samples of
/// the input; `depth_db` at unit strength, negative for a cut.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Event {
    pub kind: Kind,
    pub lead: f64,
    pub start: f64,
    pub end: f64,
    pub tail: f64,
    pub depth_db: f64,
}

/// The deepest ride any detector writes at unit strength (Range is applied on the page).
pub const MAX_RIDE_DB: f64 = 12.0;
/// Phrases closer than this are one phrase (Reach at "phrase", p. 68).
pub const PHRASE_GAP_MS: f64 = 250.0;
/// The Leveler's glide in and out of the first and last phrase.
pub const GLIDE_MS: f64 = 100.0;
/// Non-tonal dips ramp in and out over half the Reaction (20 to 120 ms; default 40).
pub const REACTION_MS: f64 = 40.0;

fn db(p: f64) -> f64 {
    10.0 * libm::log10(if p > 1e-20 { p } else { 1e-20 })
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

/// Analyse a mono sum of `l` (and `r`). Events come sorted by start, transients first at a tie.
pub fn analyse(l: &[f32], r: Option<&[f32]>, rate: f64, p: &Params) -> Vec<Event> {
    let n = l.len();
    if n == 0 || !(rate > 0.0) {
        return Vec::new();
    }
    let ms = |v: f64| libm::round(v * rate / 1000.0);
    let hop_t = (ms(1.0) as usize).max(1); // transient frames: 1 ms
    let hop = (ms(5.0) as usize).max(1); // non-tonal and tonal frames: 5 ms hops, 20 ms windows
    let kf = k_filters(rate);
    let lo_c = Coeffs::new(Bq { kind: Shape::LowPass, freq: 150.0, q: core::f64::consts::FRAC_1_SQRT_2, gain_db: 0.0 }, rate);
    let hi_c = Coeffs::new(Bq { kind: Shape::HighPass, freq: if 4000.0 < rate * 0.45 { 4000.0 } else { rate * 0.3 }, q: core::f64::consts::FRAC_1_SQRT_2, gain_db: 0.0 }, rate);
    let (mut ks, mut ks_r, mut lo1, mut lo2, mut hi1, mut hi2) = (KState::default(), KState::default(), State::default(), State::default(), State::default(), State::default());

    let nt = n / hop_t + 1;
    let nh = n / hop + 1;
    let mut t_pow = vec![0f64; nt];
    let mut t_low = vec![0f64; nt];
    let mut h_k = vec![0f64; nh];
    let mut h_hi = vec![0f64; nh];
    let mut h_all = vec![0f64; nh];
    let mut h_zc = vec![0f64; nh];
    let mut prev = 0f64;
    for i in 0..n {
        let x = match r {
            Some(r) => 0.5 * (l[i] as f64 + r[i] as f64),
            None => l[i] as f64,
        };
        // Loudness sums the K-weighted channel powers (engine rule 7); the rest reads the mono sum.
        let kp = match r {
            Some(r) => {
                let (a, b) = (ks.step(&kf, l[i] as f64), ks_r.step(&kf, r[i] as f64));
                a * a + b * b
            }
            None => {
                let a = ks.step(&kf, x);
                a * a
            }
        };
        let lo = lo2.step(&lo_c, lo1.step(&lo_c, x));
        let hi = hi2.step(&hi_c, hi1.step(&hi_c, x));
        let (ti, hi_i) = (i / hop_t, i / hop);
        t_pow[ti] += x * x;
        t_low[ti] += lo * lo;
        h_k[hi_i] += kp;
        h_hi[hi_i] += hi * hi;
        h_all[hi_i] += x * x;
        if (x >= 0.0) != (prev >= 0.0) {
            h_zc[hi_i] += 1.0;
        }
        prev = x;
    }
    for v in t_pow.iter_mut().chain(t_low.iter_mut()) {
        *v /= hop_t as f64;
    }

    let mut out = Vec::new();
    if p.transients.on {
        transients(&t_pow, &t_low, hop_t, rate, n, p.transients.sensitivity, &mut out);
    }
    if p.nontonal.on || p.tonal.on || p.tails {
        frames(&h_k, &h_hi, &h_all, &h_zc, hop, rate, n, p, &mut out);
    }
    out.sort_by(|a, b| a.start.total_cmp(&b.start).then((a.kind as u8).cmp(&(b.kind as u8))));
    out
}

fn transients(pow: &[f64], low: &[f64], hop: usize, rate: f64, n: usize, sens: f64, out: &mut Vec<Event>) {
    let nt = pow.len();
    let threshold = 18.0 - 12.0 * clamp(sens, 0.0, 1.0);
    // The context: the mean power of the 100 ms around a frame, leaving out the 8 ms either side.
    let mut pre = vec![0f64; nt + 1];
    for i in 0..nt {
        pre[i + 1] = pre[i] + pow[i];
    }
    let frames_per_ms = rate / 1000.0 / hop as f64;
    let reach = libm::round(50.0 * frames_per_ms) as usize;
    let near = libm::round(8.0 * frames_per_ms) as usize;
    let join = (libm::round(8.0 * frames_per_ms) as usize).max(1);
    let excess: Vec<f64> = (0..nt)
        .map(|k| {
            let (a, b) = (k.saturating_sub(reach), (k + reach + 1).min(nt));
            let (c, d) = (k.saturating_sub(near), (k + near + 1).min(nt));
            let count = (b - a) - (d - c);
            let ctx = if count > 0 { ((pre[b] - pre[a]) - (pre[d] - pre[c])) / count as f64 } else { 0.0 };
            db(pow[k]) - db(if ctx > 1e-10 { ctx } else { 1e-10 })
        })
        .collect();
    let mut k = 0;
    while k < nt {
        if excess[k] < threshold || pow[k] < 1e-8 {
            k += 1;
            continue;
        }
        // A run of frames standing out, joining gaps of up to 8 ms (a pop's thump crosses zero).
        let first = k;
        let mut last = k;
        let mut j = k + 1;
        while j < nt && j <= last + join {
            if excess[j] >= threshold && pow[j] >= 1e-8 {
                last = j;
            }
            j += 1;
        }
        k = last + 1;
        let (mut peak, mut top, mut sum, mut sum_low) = (first, f64::MIN, 0.0, 0.0);
        for f in first..=last {
            if excess[f] > top {
                top = excess[f];
                peak = f;
            }
        }
        // The low band lags the burst through its filter, so its share is read a little longer.
        for f in first..(last + 1 + join).min(nt) {
            sum += pow[f];
            sum_low += low[f];
        }
        let dur_ms = (last - first + 1) as f64 * hop as f64 * 1000.0 / rate;
        let low_share = if sum > 0.0 { sum_low / sum } else { 0.0 };
        let kind = if low_share >= 0.5 {
            Kind::Pop
        } else if dur_ms <= 6.0 {
            Kind::Click
        } else {
            continue; // an ordinary attack: not a rider's job
        };
        let depth = -clamp(0.5 * (top - threshold * 0.5), 1.0, MAX_RIDE_DB);
        let rise_ms = (peak - first + 1) as f64 * hop as f64 * 1000.0 / rate;
        let lead = libm::round(clamp(rise_ms, 5.0, 60.0) * rate / 1000.0);
        let start = (first * hop) as f64;
        let end = (((last + 1) * hop).min(n)) as f64;
        out.push(Event { kind, lead: (start - lead).max(0.0), start, end, tail: end + lead, depth_db: depth });
    }
}

fn frames(k_pow: &[f64], hi_pow: &[f64], all_pow: &[f64], zc: &[f64], hop: usize, rate: f64, n: usize, p: &Params, out: &mut Vec<Event>) {
    let nh = k_pow.len();
    const WIN: usize = 4; // 20 ms
    let nf = if nh >= WIN { nh - WIN + 1 } else { 1 };
    let mut fk = vec![0f64; nf];
    let mut tonal = vec![0f64; nf];
    let mut hi_share = vec![0f64; nf];
    for f in 0..nf {
        let (mut k, mut h, mut a, mut z) = (0.0, 0.0, 0.0, 0.0);
        for j in f..(f + WIN).min(nh) {
            k += k_pow[j];
            h += hi_pow[j];
            a += all_pow[j];
            z += zc[j];
        }
        let len = ((f + WIN).min(nh) - f) as f64 * hop as f64;
        fk[f] = k / len;
        hi_share[f] = if a > 0.0 { h / a } else { 0.0 };
        let zcr = z * rate / len;
        // Soft classification (p. 69, flag 3): a blend, not a decision.
        let nt = clamp((hi_share[f] - 0.25) / 0.35, 0.0, 1.0).max(clamp((zcr - 2500.0) / 2500.0, 0.0, 1.0));
        tonal[f] = 1.0 - nt;
    }
    // Silence: 45 dB under the loud frames (the 95th percentile), or under −80 dB.
    // Over the frames that sound at all, so silence after the channel ends changes nothing.
    let mut sorted: Vec<f64> = fk.iter().copied().filter(|&v| v > 1e-12).collect();
    if sorted.is_empty() {
        sorted.push(0.0);
    }
    sorted.sort_by(|a, b| a.total_cmp(b));
    let loud = sorted[((sorted.len() - 1) * 95) / 100];
    let floor = (loud * 3.162_277_660_168_379_4e-5).max(1e-8);
    let silent: Vec<bool> = fk.iter().map(|&v| v < floor).collect();
    let at = |f: usize| (f * hop) as f64;
    let end_of = |f: usize| (((f + WIN) * hop).min(n)) as f64;

    // The tonal level around each frame: the tonal-weighted mean over 3 s.
    let mut pt = vec![0f64; nf + 1];
    let mut pw = vec![0f64; nf + 1];
    for f in 0..nf {
        let w = if silent[f] { 0.0 } else { tonal[f] };
        pt[f + 1] = pt[f] + fk[f] * w;
        pw[f + 1] = pw[f] + w;
    }
    let global = if pw[nf] > 0.0 { pt[nf] / pw[nf] } else { loud };
    let span = libm::round(1500.0 * rate / 1000.0 / hop as f64) as usize;
    let tonal_ref = |f: usize| {
        let (a, b) = (f.saturating_sub(span), (f + span + 1).min(nf));
        let w = pw[b] - pw[a];
        if w >= 4.0 {
            (pt[b] - pt[a]) / w
        } else {
            global
        }
    };

    if p.nontonal.on {
        let thr = 12.0 - 12.0 * clamp(p.nontonal.sensitivity, 0.0, 1.0);
        let ramp = libm::round(REACTION_MS * 0.5 * rate / 1000.0);
        let mut f = 0;
        while f < nf {
            if silent[f] || tonal[f] > 0.5 {
                f += 1;
                continue;
            }
            let first = f;
            let mut last = f;
            let mut j = f + 1;
            while j < nf && j <= last + 2 {
                if !silent[j] && tonal[j] <= 0.5 {
                    last = j;
                }
                j += 1;
            }
            f = last + 1;
            let (mut sk, mut sh) = (0.0, 0.0);
            for g in first..=last {
                sk += fk[g];
                sh += hi_share[g];
            }
            let count = (last - first + 1) as f64;
            let level = db(sk / count);
            let around = db(tonal_ref((first + last) / 2));
            let dur_ms = (end_of(last) - at(first)) * 1000.0 / rate;
            let sib = sh / count >= 0.5 && (50.0..=400.0).contains(&dur_ms);
            if !sib && dur_ms < 80.0 {
                continue;
            }
            let (start, end) = (at(first), end_of(last));
            if p.relative {
                // Its level against the singing around it; the page decides how far to dip it.
                out.push(Event { kind: if sib { Kind::Sibilant } else { Kind::Breath }, lead: (start - ramp).max(0.0), start, end, tail: end + ramp, depth_db: level - around });
                continue;
            }
            let (kind, over, weight) = if sib {
                (Kind::Sibilant, level - (around - thr), 1.0)
            } else {
                (Kind::Breath, level - (around - thr - 14.0), 0.5)
            };
            let depth = -clamp(over * weight, 0.0, MAX_RIDE_DB);
            if depth > -0.5 {
                continue;
            }
            out.push(Event { kind, lead: (start - ramp).max(0.0), start, end, tail: end + ramp, depth_db: depth });
        }
    }

    if p.tonal.on || p.tails {
        // Phrases: sounding frames, joined across gaps shorter than 250 ms.
        let gap = libm::round(PHRASE_GAP_MS * rate / 1000.0 / hop as f64) as usize;
        let mut phrases: Vec<(usize, usize)> = Vec::new();
        for f in 0..nf {
            if silent[f] {
                continue;
            }
            match phrases.last_mut() {
                Some(last) if f <= last.1 + gap => last.1 = f,
                _ => phrases.push((f, f)),
            }
        }
        let min_frames = libm::round(100.0 * rate / 1000.0 / hop as f64) as usize;
        phrases.retain(|&(a, b)| b - a + 1 >= min_frames);
        // Each phrase's level is gated as loudness is (BS.1770): frames under −70 LUFS are left
        // out, then frames 10 LU under the rest's mean; tonal frames count by how tonal they are.
        let abs_gate = libm::pow(10.0, (-70.0 + 0.691) / 10.0);
        let levels: Vec<f64> = phrases
            .iter()
            .map(|&(a, b)| {
                let mean = |floor: f64| {
                    let (mut s, mut w, mut plain, mut count) = (0.0, 0.0, 0.0, 0.0);
                    for g in a..=b {
                        if silent[g] || fk[g] < floor {
                            continue;
                        }
                        s += fk[g] * tonal[g];
                        w += tonal[g];
                        plain += fk[g];
                        count += 1.0;
                    }
                    if w >= 2.0 {
                        s / w
                    } else if count > 0.0 {
                        plain / count
                    } else {
                        0.0
                    }
                };
                let ungated = mean(abs_gate);
                db(mean(if ungated * 0.1 > abs_gate { ungated * 0.1 } else { abs_gate }))
            })
            .collect();
        if p.tails {
            // Tail-lift: the end of each phrase where its singing fades under the phrase's own
            // level. Non-tonal frames at the very end (a breath, an "s") are not part of it.
            let min_tail = libm::round(TAIL_MIN_MS * rate / 1000.0 / hop as f64) as usize;
            let max_tail = libm::round(TAIL_MAX_MS * rate / 1000.0 / hop as f64) as usize;
            let ramp = libm::round(50.0 * rate / 1000.0);
            for (i, &(a, b)) in phrases.iter().enumerate() {
                let mut e = b;
                while e > a && (silent[e] || tonal[e] <= 0.5) {
                    e -= 1;
                }
                let under = libm::pow(10.0, -TAIL_UNDER_DB / 10.0) * libm::pow(10.0, levels[i] / 10.0);
                let floor = a.max(e.saturating_sub(max_tail));
                let mut t0 = e + 1;
                while t0 > floor && fk[t0 - 1] < under {
                    t0 -= 1;
                }
                if t0 > e || e + 1 - t0 < min_tail {
                    continue;
                }
                let mean = (t0..=e).map(|g| fk[g]).sum::<f64>() / (e + 1 - t0) as f64;
                let deficit = levels[i] - db(mean);
                if deficit <= 0.0 {
                    continue;
                }
                let (start, end) = (at(t0), end_of(e));
                // The lift comes in over the tail's first 50 ms (half of it at most) and goes
                // within 30 ms of the phrase's end, so what follows is never lifted.
                let rise = libm::floor(if ramp < (end - start) * 0.5 { ramp } else { (end - start) * 0.5 });
                out.push(Event { kind: Kind::Tail, lead: start, start: start + rise, end, tail: end + libm::round(30.0 * rate / 1000.0), depth_db: clamp(deficit, 0.0, MAX_RIDE_DB) });
            }
        }
        if p.tonal.on && !phrases.is_empty() {
            // The target is the whole performance's median phrase level, weighted by length.
            let mut order: Vec<usize> = (0..phrases.len()).collect();
            order.sort_by(|&a, &b| levels[a].total_cmp(&levels[b]).then(a.cmp(&b)));
            let total: usize = phrases.iter().map(|&(a, b)| b - a + 1).sum();
            let mut acc = 0;
            let mut target = levels[order[0]];
            for &i in &order {
                acc += phrases[i].1 - phrases[i].0 + 1;
                if acc * 2 >= total {
                    target = levels[i];
                    break;
                }
            }
            let dead = 2.5 - 2.0 * clamp(p.tonal.sensitivity, 0.0, 1.0);
            let glide = libm::round(GLIDE_MS * rate / 1000.0);
            for (i, &(a, b)) in phrases.iter().enumerate() {
                let diff = target - levels[i];
                let mag = (if diff < 0.0 { -diff } else { diff }) - dead;
                if mag <= 0.0 {
                    continue;
                }
                // Lowering is favoured: a raise goes half the way (p. 68, Raise/Lower bias).
                let corr = clamp(if diff < 0.0 { -mag } else { mag * 0.5 }, -MAX_RIDE_DB, MAX_RIDE_DB);
                if (if corr < 0.0 { -corr } else { corr }) < 0.25 {
                    continue;
                }
                let (start, end) = (at(a), end_of(b));
                // Held across the gaps (Hold-in-gaps on): the ride glides to the next phrase's.
                let lead = if i > 0 { end_of(phrases[i - 1].1) } else { (start - glide).max(0.0) };
                let tail = if i + 1 < phrases.len() { at(phrases[i + 1].0) } else { end + glide };
                out.push(Event { kind: Kind::Phrase, lead, start, end, tail, depth_db: corr });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use dsp_core::signal::Rng;
    use std::vec::Vec;

    /// A sung line: a tone with a few harmonics, in phrases at given levels, with silence between.
    fn voice(rate: f64, secs: f64, phrases: &[(f64, f64, f64)]) -> Vec<f32> {
        let n = (secs * rate) as usize;
        let mut v = std::vec![0f32; n];
        for &(a, b, level_db) in phrases {
            let g = libm::pow(10.0, level_db / 20.0);
            let (s, e) = ((a * rate) as usize, ((b * rate) as usize).min(n));
            for i in s..e {
                let t = i as f64 / rate;
                let env = clamp((i - s) as f64 / (0.02 * rate), 0.0, 1.0) * clamp((e - i) as f64 / (0.02 * rate), 0.0, 1.0);
                let x = libm::sin(2.0 * core::f64::consts::PI * 220.0 * t) + 0.5 * libm::sin(2.0 * core::f64::consts::PI * 440.0 * t) + 0.25 * libm::sin(2.0 * core::f64::consts::PI * 660.0 * t);
                v[i] += (0.3 * g * env * x) as f32;
            }
        }
        v
    }

    fn plant_click(v: &mut [f32], at: usize) {
        for j in 0..20.min(v.len() - at) {
            v[at + j] += if j % 2 == 0 { 0.9 } else { -0.9 };
        }
    }

    fn plant_pop(v: &mut [f32], rate: f64, at: usize) {
        // A plosive: a 60 Hz thump of 15 ms.
        let len = (0.015 * rate) as usize;
        for j in 0..len.min(v.len() - at) {
            let w = libm::sin(core::f64::consts::PI * j as f64 / len as f64);
            v[at + j] += (0.95 * w * libm::sin(2.0 * core::f64::consts::PI * 60.0 * j as f64 / rate)) as f32;
        }
    }

    fn plant_hiss(v: &mut [f32], rate: f64, from: f64, to: f64, amp: f64, seed: u64) {
        let mut rng = Rng::new(seed);
        let (s, e) = ((from * rate) as usize, (to * rate) as usize);
        let mut prev = 0.0;
        for i in s..e {
            let x = rng.next_f64() * 2.0 - 1.0;
            // A first difference tilts the noise up, as an "s" is.
            v[i] += (amp * (x - prev)) as f32;
            prev = x;
        }
    }

    #[test]
    fn planted_pops_and_clicks_are_found_within_a_few_ms() {
        for rate in [44_100.0, 48_000.0] {
            let mut v = voice(rate, 6.0, &[(0.2, 2.8, -6.0), (3.2, 5.8, -6.0)]);
            let clicks = [0.71, 1.93, 4.12];
            let pops = [1.30, 3.61, 5.05];
            for &c in &clicks {
                plant_click(&mut v, (c * rate) as usize);
            }
            for &pp in &pops {
                plant_pop(&mut v, rate, (pp * rate) as usize);
            }
            let ev = analyse(&v, None, rate, &Params::DEFAULT);
            // A click starts within 2 ms, a pop (whose thump swells) within 5 ms.
            let found = |kind: Kind, t: f64| ev.iter().any(|e| e.kind == kind && (e.start / rate - t).abs() <= if kind == Kind::Click { 0.002 } else { 0.005 } && e.depth_db < 0.0 && e.lead < e.start);
            for &c in &clicks {
                assert!(found(Kind::Click, c), "click at {c} s at {rate}: {:?}", ev.iter().filter(|e| e.kind != Kind::Phrase).collect::<Vec<_>>());
            }
            for &pp in &pops {
                assert!(found(Kind::Pop, pp), "pop at {pp} s at {rate}: {:?}", ev.iter().filter(|e| e.kind != Kind::Phrase).collect::<Vec<_>>());
            }
            let extra = ev.iter().filter(|e| matches!(e.kind, Kind::Pop | Kind::Click)).count();
            assert_eq!(extra, 6, "only the planted transients: {ev:?}");
        }
    }

    #[test]
    fn a_loud_phrase_is_lowered_and_a_quiet_one_raised_less() {
        let rate = 48_000.0;
        let v = voice(rate, 9.0, &[(0.2, 2.0, -6.0), (2.5, 4.3, 0.0), (4.8, 6.6, -6.0), (7.1, 8.8, -14.0)]);
        let ev: Vec<Event> = analyse(&v, None, rate, &Params::DEFAULT).into_iter().filter(|e| e.kind == Kind::Phrase).collect();
        let loud = ev.iter().find(|e| (e.start / rate - 2.5).abs() < 0.05).expect("the loud phrase is ridden");
        assert!(loud.depth_db < -3.0 && loud.depth_db > -6.0, "{loud:?}");
        let quiet = ev.iter().find(|e| (e.start / rate - 7.1).abs() < 0.05).expect("the quiet phrase is ridden");
        assert!(quiet.depth_db > 2.0 && quiet.depth_db < 4.0, "raised about half the way: {quiet:?}");
        // Held across the gaps: the loud phrase's ride starts where the phrase before it ends.
        assert!((loud.lead / rate - 2.0).abs() < 0.03, "{loud:?}");
        assert!(ev.iter().all(|e| (e.start / rate - 0.2).abs() > 0.05), "the phrases at the median are left alone");
    }

    #[test]
    fn sibilants_are_cut_and_breaths_less() {
        let rate = 48_000.0;
        let mut v = voice(rate, 4.0, &[(0.2, 1.0, -6.0), (1.2, 2.0, -6.0), (2.6, 3.8, -6.0)]);
        plant_hiss(&mut v, rate, 1.02, 1.17, 0.25, 7); // an "s" between two words
        plant_hiss(&mut v, rate, 2.2, 2.5, 0.02, 9); // a quiet breath before the last phrase
        let ev = analyse(&v, None, rate, &Params::DEFAULT);
        let s = ev.iter().find(|e| e.kind == Kind::Sibilant).expect("the s is found");
        assert!((s.start / rate - 1.02).abs() < 0.02 && s.depth_db < -1.0, "{s:?}");
        assert!(ev.iter().all(|e| e.kind != Kind::Click && e.kind != Kind::Pop), "{ev:?}");
    }

    #[test]
    fn the_same_input_gives_the_same_events_and_switches_turn_detectors_off() {
        let rate = 44_100.0;
        let mut v = voice(rate, 3.0, &[(0.2, 1.4, -6.0), (1.8, 2.8, 0.0)]);
        plant_click(&mut v, (0.9 * rate) as usize);
        let a = analyse(&v, None, rate, &Params::DEFAULT);
        let b = analyse(&v, None, rate, &Params::DEFAULT);
        assert_eq!(a, b);
        let off = Params { transients: Detector { on: false, sensitivity: 0.5 }, ..Params::DEFAULT };
        assert!(analyse(&v, None, rate, &off).iter().all(|e| e.kind != Kind::Click));
        // Stereo: the same signal in both sides finds the same events.
        assert_eq!(analyse(&v, Some(&v), rate, &Params::DEFAULT).len(), a.len());
    }

    #[test]
    fn the_leveler_reads_stereo_loudness_even_out_of_phase() {
        let rate = 48_000.0;
        let v = voice(rate, 9.0, &[(0.2, 2.0, -6.0), (2.5, 4.3, 0.0), (4.8, 6.6, -6.0), (7.1, 8.8, -6.0)]);
        let inv: Vec<f32> = v.iter().map(|x| -x).collect();
        let mono: Vec<Event> = analyse(&v, None, rate, &Params::DEFAULT).into_iter().filter(|e| e.kind == Kind::Phrase).collect();
        let wide: Vec<Event> = analyse(&v, Some(&inv), rate, &Params::DEFAULT).into_iter().filter(|e| e.kind == Kind::Phrase).collect();
        assert_eq!(mono.len(), 1);
        assert_eq!(wide.len(), 1, "an out-of-phase pair is not silence to the Leveler");
        assert!((mono[0].depth_db - wide[0].depth_db).abs() < 0.2, "{mono:?} {wide:?}");
    }

    #[test]
    fn tails_are_found_where_a_phrase_fades_and_sibilants_are_measured_against_the_singing_owners_list_2026_12_20() {
        let rate = 48_000.0;
        // A phrase of a tone, 1.5 s, whose last 0.5 s fades by 12 dB; then silence.
        let n = (rate * 3.0) as usize;
        let mut v = std::vec![0f32; n];
        for i in 0..(rate * 1.5) as usize {
            let t = i as f64 / rate;
            let g = if t < 1.0 { 0.3 } else { 0.3 * libm::pow(10.0, -12.0 * (t - 1.0) / 0.5 / 20.0) };
            v[i] = (g * (libm::sin(2.0 * core::f64::consts::PI * 220.0 * t) + 0.3 * libm::sin(2.0 * core::f64::consts::PI * 440.0 * t))) as f32;
        }
        let p = Params { transients: Detector { on: false, sensitivity: 0.5 }, nontonal: Detector { on: false, sensitivity: 0.5 }, tonal: Detector { on: false, sensitivity: 0.5 }, relative: true, tails: true };
        let ev = analyse(&v, None, rate, &p);
        let tails: Vec<&Event> = ev.iter().filter(|e| e.kind == Kind::Tail).collect();
        assert_eq!(tails.len(), 1, "{ev:?}");
        let t = tails[0];
        // It starts inside the fade (after 1.0 s) and ends with the phrase (1.5 s, one frame either side).
        assert!(t.lead > rate * 1.0 && t.lead < rate * 1.4, "{t:?}");
        assert!((t.end - rate * 1.5).abs() <= rate * 0.03, "{t:?}");
        assert!(t.depth_db > 2.0 && t.depth_db <= MAX_RIDE_DB, "{t:?}");
        // Without tails, none.
        assert!(analyse(&v, None, rate, &Params { tails: false, ..p }).iter().all(|e| e.kind != Kind::Tail));

        // A sung tone, then an "s" (noise above 5 kHz): in relative mode the "s" is reported with
        // its level against the singing, never dropped, and 10 dB quieter reads 10 dB lower.
        let sib_at = |gain: f64| {
            let mut w = std::vec![0f32; (rate * 2.0) as usize];
            let mut rng = Rng::new(7);
            let (mut h1, mut h2) = (State::default(), State::default());
            let hc = Coeffs::new(Bq { kind: Shape::HighPass, freq: 5000.0, q: core::f64::consts::FRAC_1_SQRT_2, gain_db: 0.0 }, rate);
            for (i, o) in w.iter_mut().enumerate() {
                let t = i as f64 / rate;
                let tone = if !(0.8..=1.1).contains(&t) { 0.3 * libm::sin(2.0 * core::f64::consts::PI * 220.0 * t) } else { 0.0 };
                let s = if (0.8..1.0).contains(&t) { h2.step(&hc, h1.step(&hc, rng.next_f64() * 2.0 - 1.0)) * gain } else { 0.0 };
                *o = (tone + s) as f32;
            }
            let rel = Params { nontonal: Detector { on: true, sensitivity: 0.5 }, tails: false, ..p };
            let sib: Vec<Event> = analyse(&w, None, rate, &rel).into_iter().filter(|e| e.kind == Kind::Sibilant).collect();
            assert_eq!(sib.len(), 1, "{sib:?}");
            sib[0].depth_db
        };
        let loud = sib_at(0.5);
        let soft = sib_at(0.5 * libm::pow(10.0, -0.5));
        assert!((loud - soft - 10.0).abs() < 1.0, "{loud} {soft}");
    }
}
