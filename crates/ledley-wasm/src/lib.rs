//! King Ledley's WebAssembly boundary: plain exports, no bindings generator, as Michael Dawson's.
//! Numbers a call gives back are kept here and read through `ld_out`; audio is written in place.
//! One worker holds one instance, so nothing is shared.

use ledley::chain::{self, First, Second};
use ledley::detail::Read;
use ledley::matching::{Found, Heard, Reference};
use ledley::part::{Kind, Part};
use dsp_core::mxf::Steps;
use ledley::join::{Ask, Joined};
use ledley::{detail, feat, gate, join, limit, quality, resample, voice};
use std::cell::RefCell;

#[derive(Default)]
struct Held {
    out: Vec<f64>,
    refs: Vec<Reference>,
    heard: Option<Heard>,
    /// The lead a category is shaped toward, and its curve.
    lead: Option<(Vec<f32>, chain::Curve)>,
}

thread_local! {
    static HELD: RefCell<Held> = RefCell::new(Held::default());
}

fn give(v: Vec<f64>) -> usize {
    HELD.with(|h| {
        let n = v.len();
        h.borrow_mut().out = v;
        n
    })
}

/// Where the last call's numbers are.
#[no_mangle]
pub extern "C" fn ld_out() -> *const f64 {
    HELD.with(|h| h.borrow().out.as_ptr())
}

macro_rules! memory {
    ($alloc:ident, $free:ident, $t:ty) => {
        /// Zeroed room for `n` values; JavaScript owns it until it is freed.
        #[no_mangle]
        pub extern "C" fn $alloc(n: usize) -> *mut $t {
            let mut v = vec![<$t>::default(); n].into_boxed_slice();
            let p = v.as_mut_ptr();
            std::mem::forget(v);
            p
        }
        /// # Safety
        /// `p` and `n` come from one call of the matching alloc, freed once.
        #[no_mangle]
        pub unsafe extern "C" fn $free(p: *mut $t, n: usize) {
            drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, n)));
        }
    };
}
memory!(ld_alloc, ld_free, f32);
memory!(ld_alloc_f64, ld_free_f64, f64);
memory!(ld_alloc_u8, ld_free_u8, u8);

/// # Safety
/// `p` points to `n` values that nothing else writes meanwhile.
unsafe fn list<'a, T>(p: *const T, n: usize) -> &'a [T] {
    if p.is_null() || n == 0 { &[] } else { std::slice::from_raw_parts(p, n) }
}

/// Samples a recording of `n` has at the session's rate.
#[no_mangle]
pub extern "C" fn ld_resampled(n: usize, from: f64, to: f64) -> usize {
    resample::length(n, from, to)
}

/// # Safety
/// `x` holds `n` samples and `out` holds `ld_resampled(n, from, to)`.
#[no_mangle]
pub unsafe extern "C" fn ld_resample(x: *const f32, n: usize, from: f64, to: f64, out: *mut f32) {
    let m = resample::length(n, from, to);
    if m > 0 {
        resample::resample_to(list(x, n), from, to, std::slice::from_raw_parts_mut(out, m));
    }
}

/// Forget every part, then add them one by one. `ld_part` returns 1, or 0 for one it cannot read.
#[no_mangle]
pub extern "C" fn ld_parts_clear() {
    HELD.with(|h| {
        let mut h = h.borrow_mut();
        h.refs.clear();
        h.heard = None;
    });
}

/// # Safety
/// `v` holds `n` values as `Part::read` takes them.
#[no_mangle]
pub unsafe extern "C" fn ld_part(v: *const f64, n: usize, rate: f64) -> u32 {
    let Some(p) = Part::read(list(v, n)) else { return 0 };
    HELD.with(|h| h.borrow_mut().refs.push(Reference::new(p, rate)));
    1
}

/// Listen to a recording: what `ld_find` then compares with the parts. Returns how tonal it is.
///
/// # Safety
/// `x` holds `n` samples at the session's rate.
#[no_mangle]
pub unsafe extern "C" fn ld_hear(x: *const f32, n: usize, rate: f64) -> f64 {
    let f = feat::of_audio(list(x, n), rate);
    let t = f.tonal;
    HELD.with(|h| h.borrow_mut().heard = Some(Heard::new(f)));
    t
}

/// The recording heard against part `k`: fit, offset, octave, likeness, share of its notes heard,
/// share explained, rival. 0 values when they have nothing in common.
#[no_mangle]
pub extern "C" fn ld_find(k: usize, rate: f64) -> usize {
    let v = HELD.with(|h| {
        let h = &mut *h.borrow_mut();
        let (Some(r), Some(x)) = (h.refs.get_mut(k), h.heard.as_mut()) else { return Vec::new() };
        let Some(p) = r.best(x, rate) else { return Vec::new() };
        let f = p.found;
        vec![p.fit, f.offset, f.octave as f64, f.likeness, p.heard, p.explained, f.rival]
    });
    give(v)
}

/// Every place on part `k` the recording fits about as well as its best, best first: offset and fit
/// for each. After `ld_find(k)`, with the best place it gave.
#[no_mangle]
pub extern "C" fn ld_places(k: usize, rate: f64, offset: f64, octave: i32) -> usize {
    let v = HELD.with(|h| {
        let h = h.borrow();
        let (Some(r), Some(x)) = (h.refs.get(k), h.heard.as_ref()) else { return Vec::new() };
        r.places(x, &Found { offset, likeness: 1.0, octave, rival: 0.0 }, rate).iter().flat_map(|p| [p.found.offset, p.fit]).collect()
    });
    give(v)
}

/// Values `ld_read` gives before its notes, and for each note.
pub const HEAD: usize = 15;
pub const PER_NOTE: usize = 6;

/// A recording placed on part `k`, read note by note: offset, level, floor (NaN where the part
/// never rests), clean, comb, peak, LUFS, and what is wrong with it: mid, air, top, veiled, wall,
/// under, crest, breaks (`Quality`); then for each note inside (1 or 0), heard, late (samples),
/// cents, level, ring.
///
/// # Safety
/// `x` holds `n` samples at the session's rate.
#[no_mangle]
pub unsafe extern "C" fn ld_read(x: *const f32, n: usize, rate: f64, k: usize, offset: f64, octave: i32) -> usize {
    let x = list(x, n);
    let v = HELD.with(|h| {
        let h = h.borrow();
        let Some(r) = h.refs.get(k) else { return Vec::new() };
        let (off, notes) = detail::read(x, rate, &r.part, &Found { offset, likeness: 1.0, octave, rival: 0.0 });
        let mut v = head(x, rate, off, quality::read(x, rate, Some((&r.part, off, octave))));
        for q in &notes {
            v.extend([q.inside as u8 as f64, q.heard as u8 as f64, q.late, q.cents, q.level, q.ring]);
        }
        v
    });
    give(v)
}

/// The same first values for a recording that belongs to no part.
///
/// # Safety
/// `x` holds `n` samples at the session's rate.
#[no_mangle]
pub unsafe extern "C" fn ld_quality(x: *const f32, n: usize, rate: f64) -> usize {
    let x = list(x, n);
    give(head(x, rate, 0.0, quality::read(x, rate, None)))
}

fn head(x: &[f32], rate: f64, off: f64, q: quality::Quality) -> Vec<f64> {
    vec![off, q.level, q.floor, q.clean as u8 as f64, q.comb, q.peak, limit::lufs(x, None, rate), q.mid, q.air, q.top, q.veiled as u8 as f64, q.wall, q.under, q.crest, q.breaks]
}

/// How flat the tops of one channel's waves are, 0 to 1, as its file has them.
///
/// # Safety
/// `x` holds `n` samples.
#[no_mangle]
pub unsafe extern "C" fn ld_clipped(x: *const f32, n: usize) -> f64 {
    quality::clipped(list(x, n))
}

/// How sure NISQA's network and DNSMOS's are that a machine sings (`voice::machine`); 0 values when
/// there is nothing to hear.
///
/// # Safety
/// `x` holds `n` samples.
#[no_mangle]
pub unsafe extern "C" fn ld_voice(x: *const f32, n: usize, rate: f64) -> usize {
    give(voice::machine(list(x, n), rate).map_or_else(Vec::new, |(a, b)| vec![a, b]))
}

fn some(v: f64) -> Option<f64> {
    v.is_finite().then_some(v)
}

/// Steps one to six. `s`: low cut (Hz; below zero, by the part), noise reduction (dB), pitch mode (0 Auto-Dip, 1 Auto-Wow,
/// 2 Pivot), its intensity and speed, quantize strength and reach (ms), the rider's Leveler, Depth
/// and Threshold, where the file's highs end (Hz) and how far they are let down to it (dB); NaN
/// leaves a step out. `reads` are `ld_read`'s values per note and `groove` pairs
/// of song sample and lateness. `out` is `len` samples, the song's length. Gives noise change,
/// pitch before and after, its shift and dip, phrases moved, furthest (ms), ride's dip, limiting;
/// 0 values when the part or a setting cannot be read (nothing is written).
///
/// # Safety
/// `x`, `reads`, `groove`, `s` (12) and `out` hold as many values as said, apart from each other.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn ld_first(x: *const f32, n: usize, rate: f64, part: *const f64, np: usize, offset: f64, octave: i32, reads: *const f64, nr: usize, groove: *const f64, ng: usize, s: *const f64, out: *mut f32, len: usize) -> usize {
    let s = list(s, 12);
    let Some(p) = Part::read(list(part, np)) else { return give(Vec::new()) };
    let r: Vec<Read> = list(reads, nr).chunks_exact(PER_NOTE).map(|q| Read { inside: q[0] != 0.0, heard: q[1] != 0.0, late: q[2], cents: q[3], level: q[4], ring: q[5] }).collect();
    if r.len() != p.notes.len() {
        return give(Vec::new());
    }
    let g: Vec<(f64, f64)> = list(groove, ng).chunks_exact(2).map(|q| (q[0], q[1])).collect();
    let set = First {
        low_cut: some(s[0]).map(|hz| {
            if hz >= 0.0 {
                hz
            } else if p.kind == Kind::Percussion {
                20.0
            } else {
                // A semitone under the lowest note, or under where it is played when that is lower.
                p.lowest_hz() * ledley::exp2(octave.min(0) as f64 - 1.0 / 12.0)
            }
        }),
        top: some(s[10]).map(|w| (w, s[11].clamp(0.0, 60.0))),
        noise: some(s[1]),
        pitch: some(s[2]).map(|m| (modules_mode(m), s[3].clamp(0.0, 1.0), s[4].clamp(0.0, 1.0))),
        quantize: some(s[5]).map(|q| (q.clamp(0.0, 1.0), s[6].clamp(0.0, 500.0))),
        ride: some(s[7]).map(|q| (q.clamp(0.0, 1.0), s[8], s[9])),
    };
    let (y, d) = chain::first(list(x, n), rate, len, &p, offset, octave, &r, &g, &set);
    std::slice::from_raw_parts_mut(out, len).copy_from_slice(&y);
    give(vec![d.noise, d.pitch.before, d.pitch.after, d.pitch.shift, d.pitch.dip, d.moved, d.furthest, d.dip, d.limited])
}

fn modules_mode(m: f64) -> ledley::Mode {
    if m == 1.0 { ledley::Mode::Wow } else if m == 2.0 { ledley::Mode::Pivot } else { ledley::Mode::Dip }
}

/// Keep a category's master lead, `n` samples from the song's start.
///
/// # Safety
/// `x` holds `n` samples.
#[no_mangle]
pub unsafe extern "C" fn ld_lead(x: *const f32, n: usize, rate: f64) {
    let v = list(x, n).to_vec();
    let c = chain::curve(&v, rate);
    HELD.with(|h| h.borrow_mut().lead = Some((v, c)));
}

/// Steps seven and eight in place, toward the lead kept. `s`: bells, deepest cut (dB), glide (ms),
/// largest nudge (ms); NaN for the first or last leaves its step out. Gives the spread before and
/// after (dB), the furthest nudge (ms), then centre, Q and mean cut for each bell.
///
/// # Safety
/// `x` holds `n` samples, `part` `np` values and `s` 4.
#[no_mangle]
pub unsafe extern "C" fn ld_second(x: *mut f32, n: usize, rate: f64, part: *const f64, np: usize, s: *const f64) -> usize {
    let s = list(s, 4);
    let Some(p) = Part::read(list(part, np)) else { return give(Vec::new()) };
    let v = HELD.with(|h| {
        let h = h.borrow();
        let Some((lead, c)) = &h.lead else { return Vec::new() };
        let set = Second { shape: some(s[0]).map(|m| (m as usize, s[1].clamp(0.0, 24.0), s[2])), phase: some(s[3]).map(|m| m.clamp(0.0, 25.0)) };
        let (y, q, moved) = chain::second(list(x, n), rate, &p, lead, c, &set);
        std::slice::from_raw_parts_mut(x, n).copy_from_slice(&y);
        let mut v = vec![q.before, q.after, moved];
        for b in q.bells {
            v.extend([b.0, b.1, b.2]);
        }
        v
    });
    give(v)
}

/// Add one stretch of a file to a lead being put together: `gain` in dB, and the crossfades at its
/// ends in samples; `read` is how much further into the file it is read.
///
/// # Safety
/// `out` and `x` hold `n` samples each.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn ld_splice(out: *mut f32, x: *const f32, n: usize, from: usize, to: usize, gain: f64, fade_in: f64, fade_out: f64, read: f64) {
    chain::splice(std::slice::from_raw_parts_mut(out, n), list(x, n), &chain::Piece { from, to, gain, fade_in, fade_out, read: read as i64 });
}

/// Gate a file lying on the song by its part, in place: how long it opens before a note, how long it
/// falls after one and the shortest rest it falls in, in ms. Returns 1, or 0 for a part it cannot
/// read.
///
/// # Safety
/// `x` holds `n` samples and `part` `np` values.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn ld_gate(x: *mut f32, n: usize, rate: f64, part: *const f64, np: usize, octave: i32, opens: f64, shuts: f64, rest: f64) -> u32 {
    let Some(p) = Part::read(list(part, np)) else { return 0 };
    gate::gate(std::slice::from_raw_parts_mut(x, n), rate, &p, octave, gate::Gate { opens, shuts, rest });
    1
}

/// Silence between two samples, with a ramp of `ramp` samples centred on each.
///
/// # Safety
/// `x` holds `n` samples.
#[no_mangle]
pub unsafe extern "C" fn ld_carve(x: *mut f32, n: usize, from: f64, to: f64, ramp: f64) {
    gate::carve(std::slice::from_raw_parts_mut(x, n), from, to, ramp);
}

/// A Magic crossfade of two takes lying on the same samples, into `out`: `to - from` samples, with
/// `margin` more of each take alone on its side.
/// `steps`: 1 pitch, 2 phase, 4 blend. `read` is how far the first take was slid before. Gives a
/// code (0 joined, 1 no note in common, 2 nothing steady to follow, 3 a note starts everywhere),
/// then, joined: slide, coherence, cents, cents left, phase left (degrees), hit the cap, reference
/// (Hz), lock region from and to; with no note in common: how many partials the first chord has,
/// then each side's frequencies.
///
/// # Safety
/// The gains are in dB. `a` and `b` hold `n` samples; `out` holds `to - from + 2 * margin`, with `from <= line <= to <= n`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn ld_join(a: *const f32, b: *const f32, n: usize, rate: f64, from: usize, to: usize, line: usize, gain_a: f64, gain_b: f64, cap: f64, steps: u32, read: f64, margin: usize, out: *mut f32) -> usize {
    if from >= to || line < from || line > to || to > n {
        return give(vec![2.0]);
    }
    let q = Ask { from, to, line, gains: (gain_a, gain_b), cap: cap as i64, steps: Steps { pitch: steps & 1 != 0, phase: steps & 2 != 0, blend: steps & 4 != 0 }, read: read as i64, margin };
    give(match join::join(list(a, n), list(b, n), rate, &q) {
        Joined::Apart(p, q) => [1.0, p.len() as f64].into_iter().chain(p.iter().chain(&q).map(|v| v.f)).collect(),
        Joined::Unsteady => vec![2.0],
        Joined::Busy => vec![3.0],
        Joined::Done { x, r, cents, reference } => {
            std::slice::from_raw_parts_mut(out, x.len()).copy_from_slice(&x);
            vec![0.0, r.shift as f64, r.coherence, cents, r.residual_cents, r.phase_deg, r.hit_cap as u8 as f64, reference, r.l0 as f64, r.l1 as f64]
        }
    })
}

/// The K-weighted power of every 100 ms, from which any stretch's loudness is read.
///
/// # Safety
/// `x` holds `n` samples.
#[no_mangle]
pub unsafe extern "C" fn ld_powers(x: *const f32, n: usize, rate: f64) -> usize {
    give(chain::k_powers(list(x, n), rate))
}

/// The gain, in dB, that brings a take between two samples to the loudness all stretches share.
///
/// # Safety
/// `p` holds `n` values from `ld_powers`.
#[no_mangle]
pub unsafe extern "C" fn ld_match(p: *const f64, n: usize, from: f64, to: f64, rate: f64) -> f64 {
    chain::match_gain(list(p, n), from, to, rate)
}

/// Add `x × gain` into `out`.
///
/// # Safety
/// `out` and `x` hold `n` samples each.
#[no_mangle]
pub unsafe extern "C" fn ld_add(out: *mut f32, x: *const f32, n: usize, gain: f64) {
    for (o, v) in std::slice::from_raw_parts_mut(out, n).iter_mut().zip(list(x, n)) {
        *o = (*o as f64 + *v as f64 * gain) as f32;
    }
}

/// The gains of the left and right side for a number from −1 to 1 raised to `power`, equal in power;
/// a file in the middle is as loud as in mono.
#[no_mangle]
pub extern "C" fn ld_pan(u: f64, power: f64) -> usize {
    give(limit::pan(limit::far(u, power)))
}

/// Hold a finished comp under `ceiling` dBFS: a stretch turned far up would be cut off when kept.
///
/// # Safety
/// `x` holds `n` samples.
#[no_mangle]
pub unsafe extern "C" fn ld_limit(x: *mut f32, n: usize, rate: f64, ceiling: f64) {
    limit::soft_limit(std::slice::from_raw_parts_mut(x, n), None, rate, ceiling);
}

/// The high-pass before a sum, in place.
///
/// # Safety
/// `x` holds `n` samples.
#[no_mangle]
pub unsafe extern "C" fn ld_low_cut(x: *mut f32, n: usize, rate: f64, hz: f64) {
    chain::low_cut(std::slice::from_raw_parts_mut(x, n), rate, hz);
}

/// Bring a sum to its loudness target under its ceiling, in place (`r` null for mono). Gives LUFS,
/// true peak and the most the limiter took off.
///
/// # Safety
/// `l` (and `r` unless null) hold `n` samples.
#[no_mangle]
pub unsafe extern "C" fn ld_finish(l: *mut f32, r: *mut f32, n: usize, rate: f64, target: f64, ceiling: f64) -> usize {
    let right = if r.is_null() { None } else { Some(std::slice::from_raw_parts_mut(r, n)) };
    let f = limit::finish(std::slice::from_raw_parts_mut(l, n), right, rate, target, ceiling);
    give(vec![f.lufs, f.peak, f.limited])
}

/// 16 or 24 bit samples, dithered (the project's one writer). Returns 1, or 0 if a size is wrong.
///
/// # Safety
/// `l` (and `r` unless null) hold `n` samples; `out` holds the bytes.
#[no_mangle]
pub unsafe extern "C" fn ld_pcm(l: *const f32, r: *const f32, n: usize, bits: u32, seed: u32, out: *mut u8, bytes: usize) -> u32 {
    let right = if r.is_null() { None } else { Some(list(r, n)) };
    dsp_core::pcm::write_pcm(list(l, n), right, bits, seed as u64, std::slice::from_raw_parts_mut(out, bytes)) as u32
}
