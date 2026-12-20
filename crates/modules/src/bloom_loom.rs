//! Bloom after the owner's "Loom B: sympathetic resonance" artifact (owner's notes, 2026-12-10:
//! "All FX should closely match their corresponding artifacts both in processing and interface";
//! docs/spec/modules/bloom.md). Undamped strings that bloom around what is played: every string
//! switched on (the 88 keys, A0 to C8, tuned to A4 = 440 Hz) holds a complex one-pole resonator
//! at each of its first `harmonics` partials up to 12 kHz (or 0.45 of the rate); partials within
//! 0.05 Hz of one another share one. The input is the mono sum. Every 2 ms (one block) the four
//! automatable controls are read: the Decay time (a 60 dB fall of `decay_time(v)` seconds, faster
//! for higher partials), the Q (`q_of(v)`: the strings' weights are a Gaussian of 24 / Q
//! semitones around the Bias note, never under 0.01) and the dampers. With the dampers down a
//! resonator takes no input and falls 80 dB in 10 ms; after five such blocks it is cleared.
//!
//! The arithmetic, its order and its constants are the artifact's, so the resonance is the
//! artifact's to the sample at 48 kHz (`apps/web/src/session/bloom-parity.test.ts`). Departures:
//! on a clip the strings ring on after its end for `tail` samples, where the artifact stops at the
//! end of its file; each block reads its lanes at its own first sample, where the artifact reads
//! them every 2 ms of its clock (at 44.1 kHz its 88-sample blocks are 1.995 ms, so its automation
//! lands 0.23 % early; at 48 kHz the two are the same); and a sample that is not a number is heard
//! as silence by the strings.

extern crate alloc;
use alloc::collections::BTreeMap;
use alloc::vec;
use alloc::vec::Vec;

/// The piano's strings, A0 to C8.
pub const STRINGS: usize = 88;
/// The longest input it takes, in samples: ten minutes at 48 kHz.
pub const MAX_SAMPLES: usize = 28_800_000;

/// The knobs, each 0 to 1 (the artifact's sliders over 100), and the dampers.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    /// Harmonics per string, 1 to 16.
    pub harmonics: u32,
    /// Bias note: 0 is A0, 1 is C8.
    pub bias: f64,
    /// Q: `q_of`.
    pub q: f64,
    /// Decay time: `decay_time`.
    pub decay: f64,
    /// Dampers down.
    pub dampers: bool,
}

/// The artifact's defaults: 6 harmonics, Bias note 45 (C4), Q 44, Decay time 62, dampers up.
pub const DEFAULTS: Params = Params { harmonics: 6, bias: 0.45, q: 0.44, decay: 0.62, dampers: false };

/// The Q a knob or lane value gives: 0.3 to 12.
pub fn q_of(v: f64) -> f64 {
    0.3 * libm::pow(40.0, v)
}

/// The decay time in seconds a knob or lane value gives: 0.1 to 8.
pub fn decay_time(v: f64) -> f64 {
    0.1 * libm::pow(80.0, v)
}

/// One automation lane: (time in milliseconds on the lanes' own axis, value 0 to 1), in time
/// order. The damper lane's values are 0 (up) or 1 (down).
pub type Lane<'a> = &'a [(f64, f64)];

#[derive(Clone, Copy, Debug)]
pub struct Lanes<'a> {
    pub dampers: Lane<'a>,
    pub bias: Lane<'a>,
    pub q: Lane<'a>,
    pub decay: Lane<'a>,
}

pub const NO_LANES: Lanes<'static> = Lanes { dampers: &[], bias: &[], q: &[], decay: &[] };

/// One resonator: its frequency and the strings it belongs to.
#[derive(Clone, Debug, PartialEq)]
pub struct Resonator {
    pub freq: f64,
    pub strings: Vec<u8>,
}

/// The resonators of the strings switched on, in the artifact's order (by string, then partial).
pub fn resonators(on: &[bool; STRINGS], harmonics: u32, rate: f64) -> Vec<Resonator> {
    let top = if 12_000.0 < rate * 0.45 { 12_000.0 } else { rate * 0.45 };
    let mut out: Vec<Resonator> = Vec::new();
    let mut ids: BTreeMap<i64, usize> = BTreeMap::new();
    for (k, &live) in on.iter().enumerate() {
        if !live {
            continue;
        }
        let f0 = 440.0 * libm::pow(2.0, (k as f64 - 48.0) / 12.0);
        for n in 1..=harmonics {
            let f = n as f64 * f0;
            if f > top {
                break;
            }
            let id = libm::round(f / 0.05) as i64;
            match ids.get(&id) {
                Some(&i) => out[i].strings.push(k as u8),
                None => {
                    ids.insert(id, out.len());
                    out.push(Resonator { freq: f, strings: vec![k as u8] });
                }
            }
        }
    }
    out
}

/// A lane read forward in time, as the artifact's `ev`: before its first point the damper lane
/// is up and the others hold that point; between points a line (the dampers step); with no points
/// the knob.
struct Reader<'a> {
    lane: Lane<'a>,
    knob: f64,
    damper: bool,
    at: usize,
}

impl Reader<'_> {
    fn value(&mut self, t: f64) -> f64 {
        let l = self.lane;
        if l.is_empty() {
            return self.knob;
        }
        let mut i = self.at;
        while i < l.len() - 1 && l[i + 1].0 <= t {
            i += 1;
        }
        self.at = i;
        let (at, av) = l[i];
        if t < at {
            return if self.damper { 0.0 } else { av };
        }
        if self.damper || i == l.len() - 1 {
            return av;
        }
        let (bt, bv) = l[i + 1];
        let d = bt - at;
        av + (bv - av) * (t - at) / (if d == 0.0 { 1.0 } else { d })
    }
}

/// A lane's value at a time, read as the render reads it.
pub fn lane_at(lane: Lane, knob: f64, damper: bool, t: f64) -> f64 {
    Reader { lane, knob, damper, at: 0 }.value(t)
}

/// Samples the strings ring on after the clip: the decay time where its lane ends (its last
/// point, or the knob with none).
pub fn tail(p: &Params, decay: Lane, rate: f64) -> usize {
    let v = match decay.last() {
        Some(&(_, v)) => v,
        None => p.decay,
    };
    libm::round(decay_time(v) * rate) as usize
}

/// One control block: 2 ms.
pub fn block(rate: f64) -> usize {
    (libm::round(rate * 0.002) as usize).max(1)
}

#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct Report {
    pub resonators: usize,
    pub strings: usize,
}

/// The resonance alone (mono), `total` samples long, of the mono input `mid` (silence after it).
/// `total` is at least `mid.len()`. `origin` is where the input's first sample sits on the lanes'
/// axis, a whole number of samples (below zero where a clip's fade reaches before its source):
/// each block reads its lanes at its own first sample from there.
pub fn render(mid: &[f32], rate: f64, p: &Params, on: &[bool; STRINGS], lanes: &Lanes, total: usize, origin: f64) -> (Vec<f32>, Report) {
    render_follow(mid, rate, p, on, lanes, total, origin, None)
}

/// "Follow chords" (owner's list, 2026-12-20): which strings are on changes over time. Each entry
/// is (time in milliseconds on the lanes' axis, the strings on from then), in time order; before
/// the first entry every string is off. A string turned off is damped as the dampers damp (no
/// input, 80 dB down in 10 ms, cleared after five blocks), so a string two chords share rings on
/// across the change while the others stop and the new ones begin to bloom.
pub type Follow<'a> = &'a [(f64, [bool; STRINGS])];

/// The strings on at time `t` (milliseconds) by a follow schedule.
pub fn follow_at(follow: Follow, t: f64) -> [bool; STRINGS] {
    let mut on = [false; STRINGS];
    for (at, set) in follow {
        if *at <= t {
            on = *set;
        } else {
            break;
        }
    }
    on
}

/// `render`, with the strings following a schedule (`follow`) in place of the fixed `on` when given.
#[allow(clippy::too_many_arguments)]
pub fn render_follow(mid: &[f32], rate: f64, p: &Params, on: &[bool; STRINGS], lanes: &Lanes, total: usize, origin: f64, follow: Option<Follow>) -> (Vec<f32>, Report) {
    // With a schedule, every string it ever turns on gets its resonators.
    let mut any = *on;
    if let Some(f) = follow {
        any = [false; STRINGS];
        for (_, set) in f {
            for (a, &b) in any.iter_mut().zip(set.iter()) {
                *a |= b;
            }
        }
    }
    let on = &any;
    let res = resonators(on, p.harmonics, rate);
    let report = Report { resonators: res.len(), strings: on.iter().filter(|&&x| x).count() };
    let mut wet = vec![0f32; total];
    let np = res.len();
    if np == 0 {
        return (wet, report);
    }
    let n = mid.len();
    let cb = block(rate);
    let nb = total.div_ceil(cb);
    let mut cs = vec![0f64; np];
    let mut sn = vec![0f64; np];
    let mut sp = vec![0f64; np];
    let mut yr = vec![0f64; np];
    let mut yi = vec![0f64; np];
    let mut nw = [0f64; STRINGS];
    let kd = libm::pow(10.0, -4.0 / libm::round(rate * 0.01));
    for (i, r) in res.iter().enumerate() {
        let th = 2.0 * core::f64::consts::PI * r.freq / rate;
        cs[i] = libm::cos(th);
        sn[i] = libm::sin(th);
        sp[i] = 1.0 + r.freq / 2500.0;
    }
    let mut damper = Reader { lane: lanes.dampers, knob: if p.dampers { 1.0 } else { 0.0 }, damper: true, at: 0 };
    let mut bias = Reader { lane: lanes.bias, knob: p.bias, damper: false, at: 0 };
    let mut qr = Reader { lane: lanes.q, knob: p.q, damper: false, at: 0 };
    let mut decay = Reader { lane: lanes.decay, knob: p.decay, damper: false, at: 0 };
    let mut down = 0usize;
    // Blocks each resonator has been off by the schedule (its strings all turned off).
    let mut off_for = vec![0usize; np];
    let mut fi = 0usize;
    let mut live = [follow.is_none(); STRINGS];
    for b in 0..nb {
        // The block's first sample in milliseconds: 2 × b exactly at 48, 32 and 96 kHz.
        let tm = (origin + (b * cb) as f64) * 1000.0 / rate;
        let t60 = decay_time(decay.value(tm));
        let q = q_of(qr.value(tm));
        let bk = bias.value(tm) * 87.0;
        let dmp = damper.value(tm) > 0.5;
        let sig = 24.0 / q;
        down = if dmp { down + 1 } else { 0 };
        for (k, w) in nw.iter_mut().enumerate() {
            let d = (k as f64 - bk) / sig;
            let g = libm::exp(-0.5 * d * d);
            *w = if g > 0.01 { g } else { 0.01 };
        }
        let i0 = b * cb;
        let i1 = (i0 + cb).min(total);
        let zero_all = dmp && down > 5;
        let ln_a = -6.9078 / (t60 * rate);
        if let Some(f) = follow {
            while fi < f.len() && f[fi].0 <= tm {
                live = f[fi].1;
                fi += 1;
            }
        }
        for (pi, r) in res.iter().enumerate() {
            // A resonator is off when every string it belongs to is turned off by the schedule:
            // then it is damped as the dampers damp, on its own.
            let off = follow.is_some() && !r.strings.iter().any(|&s| live[s as usize]);
            off_for[pi] = if off { off_for[pi] + 1 } else { 0 };
            let dmp = dmp || off;
            let zero = zero_all || off_for[pi] > 5;
            if zero {
                yr[pi] = 0.0;
                yi[pi] = 0.0;
                continue;
            }
            let mut w = 0f64;
            for &s in &r.strings {
                if nw[s as usize] > w {
                    w = nw[s as usize];
                }
            }
            let rn = libm::exp(ln_a * sp[pi]);
            let rr = if dmp { kd } else { rn };
            let ar = rr * cs[pi];
            let ai = rr * sn[pi];
            let g = (1.0 - rn) * w;
            let mut a = yr[pi];
            let mut c = yi[pi];
            if dmp {
                for o in &mut wet[i0..i1] {
                    let na = ar * a - ai * c;
                    c = ar * c + ai * a;
                    a = na;
                    *o = (*o as f64 + g * a) as f32;
                }
            } else {
                for (i, o) in wet[i0..i1].iter_mut().enumerate() {
                    let x = if i0 + i < n { mid[i0 + i] as f64 } else { 0.0 };
                    let na = ar * a - ai * c + x;
                    c = ar * c + ai * a;
                    a = na;
                    *o = (*o as f64 + g * a) as f32;
                }
            }
            yr[pi] = a;
            yi[pi] = c;
        }
    }
    (wet, report)
}

/// The mono sum Bloom listens to, as the artifact makes it: (left + right) / 2, kept as 32 bits.
/// A sample that is not a finite number counts as silence, so one bad sample never rings on.
pub fn mono_sum(l: &[f32], r: Option<&[f32]>) -> Vec<f32> {
    let fin = |x: f32| if x.is_finite() { x } else { 0.0 };
    match r {
        None => l.iter().map(|&a| fin(a)).collect(),
        Some(r) => l.iter().zip(r.iter()).map(|(&a, &b)| fin(((a as f64 + b as f64) * 0.5) as f32)).collect(),
    }
}

/// One output channel: the clip (`dry`, silence after it) and the resonance blended as the
/// artifact's export blends them: (1 − mix) × dry + mix × gain × resonance.
pub fn blend(dry: &[f32], wet: &[f32], mix: f64, gain_db: f64, out: &mut [f32]) {
    let g = libm::pow(10.0, gain_db / 20.0);
    for (i, o) in out.iter_mut().enumerate() {
        let d = if i < dry.len() { dry[i] as f64 } else { 0.0 };
        let w = if i < wet.len() { wet[i] as f64 } else { 0.0 };
        *o = ((1.0 - mix) * d + mix * g * w) as f32;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all() -> [bool; STRINGS] {
        [true; STRINGS]
    }

    /// A sine at `hz` for `secs`, then silence to `total` seconds.
    fn tone(rate: f64, hz: f64, secs: f64) -> Vec<f32> {
        let n = libm::round(secs * rate) as usize;
        (0..n).map(|i| (0.5 * libm::sin(2.0 * core::f64::consts::PI * hz * i as f64 / rate)) as f32).collect()
    }

    fn rms(x: &[f32]) -> f64 {
        if x.is_empty() {
            return 0.0;
        }
        libm::sqrt(x.iter().map(|&v| v as f64 * v as f64).sum::<f64>() / x.len() as f64)
    }

    #[test]
    fn follow_chords_keeps_common_strings_ringing_and_damps_the_rest_owners_list_2026_12_20() {
        // A major (A, C#, E) for the first second, then A minor (A, C, E). An A4 and a C#5 are
        // played into it at the start; nothing after. A4 (string 48) is common to both chords:
        // it rings on across the change. C#5 (string 52) is not in A minor: it is damped at once.
        let rate = 48_000.0;
        let n = (rate * 0.5) as usize;
        let x: Vec<f32> = (0..n).map(|i| {
            let t = i as f64 / rate;
            (0.25 * libm::sin(2.0 * core::f64::consts::PI * 440.0 * t) + 0.25 * libm::sin(2.0 * core::f64::consts::PI * 554.365_261_953_744_2 * t)) as f32
        }).collect();
        let pcs = |mask: &[usize]| {
            let mut on = [false; STRINGS];
            for (k, o) in on.iter_mut().enumerate() {
                *o = mask.contains(&((k + 9) % 12));
            }
            on
        };
        let a_major = pcs(&[9, 1, 4]);
        let a_minor = pcs(&[9, 0, 4]);
        let sched = [(0.0, a_major), (1000.0, a_minor)];
        let total = (rate * 2.0) as usize;
        let p = Params { harmonics: 1, ..DEFAULTS };
        let (wet, rep) = render_follow(&x, rate, &p, &[false; STRINGS], &NO_LANES, total, 0.0, Some(&sched));
        // Every A, C, C# and E string has its resonator.
        assert_eq!(rep.strings, 8 + 8 + 7 + 7); // every A, C, C# and E string, A0 to C8
        // How much of a frequency is in a stretch (one-bin DFT).
        let amp = |f: f64, a: f64, b: f64| {
            let (i0, i1) = ((a * rate) as usize, (b * rate) as usize);
            let (mut re, mut im) = (0.0, 0.0);
            for (i, &v) in wet[i0..i1].iter().enumerate() {
                let ph = 2.0 * core::f64::consts::PI * f * (i0 + i) as f64 / rate;
                let w = 0.5 - 0.5 * libm::cos(2.0 * core::f64::consts::PI * i as f64 / (i1 - i0) as f64);
                re += w * v as f64 * libm::cos(ph);
                im += w * v as f64 * libm::sin(ph);
            }
            libm::sqrt(re * re + im * im) / (i1 - i0) as f64
        };
        // Before the change both ring.
        assert!(amp(440.0, 0.9, 1.0) > 1e-3);
        assert!(amp(554.365, 0.9, 1.0) > 1e-3);
        // After it, A4 rings on as it would with A major held (within 5 %), C#5 is gone (what
        // is left in its bin is under 0.1 % of its ring with A major held).
        let (fixed, _) = render(&x, rate, &p, &a_major, &NO_LANES, total, 0.0);
        let amp_fixed = |f: f64, a: f64, b: f64| {
            let (i0, i1) = ((a * rate) as usize, (b * rate) as usize);
            let (mut re, mut im) = (0.0, 0.0);
            for (i, &v) in fixed[i0..i1].iter().enumerate() {
                let ph = 2.0 * core::f64::consts::PI * f * (i0 + i) as f64 / rate;
                let w = 0.5 - 0.5 * libm::cos(2.0 * core::f64::consts::PI * i as f64 / (i1 - i0) as f64);
                re += w * v as f64 * libm::cos(ph);
                im += w * v as f64 * libm::sin(ph);
            }
            libm::sqrt(re * re + im * im) / (i1 - i0) as f64
        };
        let ring = amp(440.0, 1.05, 1.15) / amp_fixed(440.0, 1.05, 1.15);
        assert!((ring - 1.0).abs() < 0.05, "A4 {ring}");
        let gone = amp(554.365, 1.05, 1.15) / amp_fixed(554.365, 1.05, 1.15);
        assert!(gone < 0.001, "C#5 {gone}");
        // A schedule that never changes is the fixed strings, sample for sample.
        let (same, _) = render_follow(&x, rate, &p, &[false; STRINGS], &NO_LANES, total, 0.0, Some(&[(0.0, a_major)]));
        assert_eq!(fixed, same);
        // An empty stretch of the chord lane: every string off, all dampers down.
        let (gap, _) = render_follow(&x, rate, &p, &[false; STRINGS], &NO_LANES, total, 0.0, Some(&[(0.0, a_major), (1000.0, [false; STRINGS])]));
        assert!(gap[(1.05 * rate) as usize..].iter().all(|&v| v.abs() < 1e-6));
    }

    #[test]
    fn the_strings_partials_share_resonators_and_stop_at_twelve_kilohertz() {
        let r = resonators(&all(), 6, 48_000.0);
        // A4 is string 48; its fundamental is 440 Hz and C8's sixth partial is past 12 kHz.
        assert!(r.iter().any(|x| x.freq == 440.0 && x.strings.contains(&48)));
        assert!(r.iter().all(|x| x.freq <= 12_000.0));
        // A3's second partial is A4's first: one resonator for both strings.
        let a4 = r.iter().find(|x| x.freq == 440.0).unwrap();
        assert!(a4.strings.contains(&36) && a4.strings.contains(&48));
        // One string on: its harmonics only.
        let mut one = [false; STRINGS];
        one[48] = true;
        let r1 = resonators(&one, 6, 48_000.0);
        assert_eq!(r1.iter().map(|x| x.freq).collect::<Vec<_>>(), vec![440.0, 880.0, 1320.0, 1760.0, 2200.0, 2640.0]);
        // At 22.05 kHz the top is 0.45 of the rate.
        assert!(resonators(&all(), 16, 22_050.0).iter().all(|x| x.freq <= 22_050.0 * 0.45));
    }

    #[test]
    fn a_note_sets_off_its_strings_and_rings_after_it_ends() {
        for rate in [44_100.0, 48_000.0] {
            let x = tone(rate, 440.0, 0.5);
            let total = x.len() + tail(&DEFAULTS, &[], rate);
            let mut on = [false; STRINGS];
            on[48] = true; // A4
            let (wet, rep) = render(&x, rate, &DEFAULTS, &on, &NO_LANES, total, 0.0);
            assert_eq!(rep, Report { resonators: 6, strings: 1 });
            assert_eq!(wet.len(), total);
            let n = x.len();
            // It rings while the note plays and on after it, falling.
            let during = rms(&wet[n / 2..n]);
            let after = rms(&wet[n..n + (0.2 * rate) as usize]);
            let late = rms(&wet[total - (0.1 * rate) as usize..]);
            assert!(during > 0.01, "{during}");
            assert!(after > 0.1 * during && after < during, "{after} {during}");
            assert!(late < 0.01 * during, "{late}");
            // A string far from the note barely answers.
            let mut far = [false; STRINGS];
            far[50] = true; // B4
            let (w2, _) = render(&x, rate, &DEFAULTS, &far, &NO_LANES, total, 0.0);
            assert!(rms(&w2[n / 2..n]) < 0.1 * during);
        }
    }

    #[test]
    fn dampers_down_stop_the_ring_within_ten_milliseconds_and_clear_it() {
        let rate = 48_000.0;
        let x = tone(rate, 440.0, 1.0);
        let n = x.len();
        // Dampers down from 600 ms on (the lane flips them).
        let lanes = Lanes { dampers: &[(600.0, 1.0)], ..NO_LANES };
        let (wet, _) = render(&x, rate, &DEFAULTS, &all(), &lanes, n, 0.0);
        let at = (0.6 * rate) as usize;
        assert!(rms(&wet[at - 4800..at]) > 0.01);
        // Falling 80 dB in 10 ms (64 dB by 8 ms), and nothing after five blocks.
        let before = rms(&wet[at - 4800..at]);
        assert!(rms(&wet[at + 384..at + 480]) < 1e-3 * before);
        assert!(wet[at + 6 * 96..].iter().all(|&v| v == 0.0));
        // Before its first point the damper lane is up, whatever the knob says.
        let down = Params { dampers: true, ..DEFAULTS };
        let (w2, _) = render(&x, rate, &down, &all(), &lanes, n, 0.0);
        assert_eq!(&w2[..at - 96], &wet[..at - 96]);
        // With no points the knob holds the dampers down: silence.
        let (w3, _) = render(&x, rate, &down, &all(), &NO_LANES, n, 0.0);
        assert!(w3.iter().all(|&v| v == 0.0));
    }

    #[test]
    fn the_lanes_move_the_bias_q_and_decay_every_two_milliseconds() {
        let rate = 44_100.0;
        assert_eq!(block(rate), 88);
        assert!((lane_at(&[(10.0, 0.2), (30.0, 0.6)], 0.9, false, 20.0) - 0.4).abs() < 1e-12);
        assert_eq!(lane_at(&[(10.0, 0.2), (30.0, 0.6)], 0.9, false, 5.0), 0.2);
        assert_eq!(lane_at(&[(10.0, 0.2), (30.0, 0.6)], 0.9, false, 50.0), 0.6);
        assert_eq!(lane_at(&[(10.0, 1.0)], 0.0, true, 5.0), 0.0);
        assert_eq!(lane_at(&[], 0.7, false, 5.0), 0.7);
        // Two points at one time: the later holds from there.
        assert_eq!(lane_at(&[(10.0, 0.2), (10.0, 0.8)], 0.0, false, 10.0), 0.8);
        // A bias lane that moves the zone away from the note quiets the ring.
        let x = tone(rate, 440.0, 1.0);
        let n = x.len();
        let near = Lanes { bias: &[(0.0, 48.0 / 87.0)], ..NO_LANES };
        let away = Lanes { bias: &[(0.0, 48.0 / 87.0), (400.0, 48.0 / 87.0), (500.0, 0.0)], ..NO_LANES };
        let q = Params { q: 1.0, ..DEFAULTS };
        let (a, _) = render(&x, rate, &q, &all(), &near, n, 0.0);
        let (b, _) = render(&x, rate, &q, &all(), &away, n, 0.0);
        assert_eq!(&a[..(0.4 * rate) as usize], &b[..(0.4 * rate) as usize]);
        assert!(rms(&b[(0.8 * rate) as usize..]) < 0.5 * rms(&a[(0.8 * rate) as usize..]));
        // A longer decay rings longer after the note.
        let short = tone(rate, 440.0, 0.3);
        let m = short.len();
        let t = m + (1.0 * rate) as usize;
        let (s, _) = render(&short, rate, &Params { decay: 0.2, ..DEFAULTS }, &all(), &NO_LANES, t, 0.0);
        let (l, _) = render(&short, rate, &Params { decay: 0.9, ..DEFAULTS }, &all(), &NO_LANES, t, 0.0);
        assert!(rms(&l[m + 22_050..]) > 4.0 * rms(&s[m + 22_050..]));
    }

    #[test]
    fn each_block_reads_its_lanes_at_its_own_sample_from_the_lanes_origin() {
        // At 44.1 kHz a block is 88 samples (1.995 ms). Dampers down at 2 s (sample 88 200) act
        // from the first block that starts there (sample 88 264), not 4.5 ms before it as the
        // artifact's 2 ms clock would have them.
        let rate = 44_100.0;
        let x = tone(rate, 440.0, 3.0);
        let n = x.len();
        let lanes = Lanes { dampers: &[(2_000.0, 1.0)], ..NO_LANES };
        let (wet, _) = render(&x, rate, &DEFAULTS, &all(), &lanes, n, 0.0);
        let (free, _) = render(&x, rate, &DEFAULTS, &all(), &NO_LANES, n, 0.0);
        assert_eq!(&wet[..88_264], &free[..88_264]);
        assert_ne!(wet[88_264], free[88_264]);
        assert!(wet[88_264 + 5 * 88..].iter().all(|&v| v == 0.0));
        // The lanes' origin: the same point read from 100 ms further along the lanes' axis.
        let rate = 48_000.0;
        let y = tone(rate, 440.0, 1.0);
        let m = y.len();
        let (a, _) = render(&y, rate, &DEFAULTS, &all(), &Lanes { dampers: &[(500.0, 1.0)], ..NO_LANES }, m, 0.0);
        let (b, _) = render(&y, rate, &DEFAULTS, &all(), &Lanes { dampers: &[(600.0, 1.0)], ..NO_LANES }, m, 4_800.0);
        assert_eq!(a, b);
    }

    #[test]
    fn a_sample_that_is_not_a_number_is_silence_to_the_strings() {
        let rate = 48_000.0;
        let mut x = tone(rate, 440.0, 0.5);
        let mut z = x.clone();
        x[1_000] = f32::NAN;
        x[2_000] = f32::INFINITY;
        z[1_000] = 0.0;
        z[2_000] = 0.0;
        let total = x.len() + 4_800;
        let (a, _) = render(&mono_sum(&x, None), rate, &DEFAULTS, &all(), &NO_LANES, total, 0.0);
        let (b, _) = render(&z, rate, &DEFAULTS, &all(), &NO_LANES, total, 0.0);
        assert!(a.iter().all(|v| v.is_finite()));
        assert_eq!(a, b);
        assert_eq!(mono_sum(&[1.0, f32::NAN], Some(&[1.0, 0.5])), vec![1.0, 0.0]);
    }

    #[test]
    fn it_renders_the_same_twice_and_blends_as_the_artifacts_export() {
        let rate = 48_000.0;
        let x = tone(rate, 261.63, 0.4);
        let (a, _) = render(&x, rate, &DEFAULTS, &all(), &NO_LANES, x.len() + 4800, 0.0);
        let (b, _) = render(&x, rate, &DEFAULTS, &all(), &NO_LANES, x.len() + 4800, 0.0);
        assert_eq!(a, b);
        // No strings: no resonance.
        let (z, rep) = render(&x, rate, &DEFAULTS, &[false; STRINGS], &NO_LANES, x.len(), 0.0);
        assert_eq!(rep.resonators, 0);
        assert!(z.iter().all(|&v| v == 0.0));
        // Blend at 0 is the clip with silence after; at 1 the resonance times the gain.
        let mut out = vec![0f32; a.len()];
        blend(&x, &a, 0.0, 9.0, &mut out);
        assert_eq!(&out[..x.len()], &x[..]);
        assert!(out[x.len()..].iter().all(|&v| v == 0.0));
        blend(&x, &a, 1.0, 0.0, &mut out);
        assert_eq!(out, a);
        // The mono sum is the artifact's: (l + r) / 2 in doubles, kept as 32 bits.
        let l = [0.25f32, 1.0, -0.5];
        let r = [0.75f32, 1.0e-9, 0.5];
        assert_eq!(mono_sum(&l, Some(&r)), vec![0.5, ((1.0f64 + 1.0e-9f32 as f64) * 0.5) as f32, 0.0]);
    }

    #[test]
    fn the_tail_is_the_decay_time_where_the_lane_ends() {
        let rate = 48_000.0;
        assert_eq!(tail(&DEFAULTS, &[], rate), libm::round(decay_time(0.62) * rate) as usize);
        assert_eq!(tail(&DEFAULTS, &[(100.0, 0.0), (900.0, 1.0)], rate), 384_000);
        assert!((decay_time(0.0) - 0.1).abs() < 1e-12 && (decay_time(1.0) - 8.0).abs() < 1e-12);
        assert!((q_of(0.0) - 0.3).abs() < 1e-12 && (q_of(1.0) - 12.0).abs() < 1e-12);
    }
}
