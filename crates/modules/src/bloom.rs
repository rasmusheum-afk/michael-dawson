//! Bloom (docs/spec/modules/bloom.md; draft pp. 56–61): the ring of undamped piano strings.
//! Every string the chords allow (all 88 when there are none) holds a resonator at each of its
//! first `partials` harmonics; partials that coincide share one resonator. A resonator is a
//! complex one-pole tuned to its frequency that falls 60 dB in the ring length (shorter for
//! higher partials). The input is the mono sum. While the pedal is down a resonator rings,
//! weighted by how near its string is to the zone (a Gaussian in semitones, σ = 12 / Q, with a
//! floor set by Weight); when the pedal comes up it falls 80 dB in 10 ms and is cleared (p. 56).
//! The controls are read every 2 ms (one block). Ported from the Bloom demo's engine
//! (reference/demos/bloom-demo.html), in samples and with libm.

extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;

/// The piano's keys, A0 to C8.
pub const KEY_LO: usize = 21;
pub const KEY_HI: usize = 108;
/// The longest input Bloom takes, in samples: ten minutes at 48 kHz (its buffers share the
/// engine's memory).
pub const MAX_SAMPLES: usize = 28_800_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Strings {
    /// The current chord's tones (default).
    Chord,
    /// Plus its extensions (9, 11, 13).
    Extended,
    /// All 88.
    All,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Zone {
    /// Follows the traced pitch, smoothed over 80 ms.
    Melody,
    /// Follows the chord's root in the octave from C3.
    Root,
    /// Stays where it is put.
    Fixed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pedal {
    /// Down at each chord (with Lead), up between them (with Lift); down throughout with no chords.
    Follow,
    Always,
    Off,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Repedal {
    Every,
    /// Only when the chord tones overlap under 70 %.
    Change,
    Never,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    /// 1 to 16.
    pub partials: u32,
    /// 0 to 1: at 1 strings outside the zone sit 40 dB down, at 0 every string counts equally.
    pub weight: f64,
    /// 0.5 to 24: σ = 12 / Q semitones.
    pub q: f64,
    /// 0.1 to 8 s: the fundamental's fall of 60 dB.
    pub decay_s: f64,
    /// A4 tuning in hertz.
    pub a4: f64,
    pub strings: Strings,
    /// Weight each resonator by its partial's own pitch instead of its string's key.
    pub by_partial: bool,
    pub zone: Zone,
    /// The zone's centre in Fixed (a MIDI key, 21 to 108), or its offset in semitones from what
    /// it follows (−60 to 60).
    pub zone_key: f64,
    pub zone_offset: f64,
    pub pedal: Pedal,
    pub lead_ms: f64,
    pub lift_ms: f64,
    pub repedal: Repedal,
    /// Raise the partials to 8 when any chord is a dominant seventh.
    pub reach: bool,
}

pub const DEFAULTS: Params = Params {
    partials: 6,
    weight: 1.0,
    q: 1.5,
    decay_s: 1.5,
    a4: 440.0,
    strings: Strings::Chord,
    by_partial: false,
    zone: Zone::Melody,
    zone_key: 60.0,
    zone_offset: 0.0,
    pedal: Pedal::Follow,
    lead_ms: 20.0,
    lift_ms: 80.0,
    repedal: Repedal::Change,
    reach: true,
};

/// A chord over samples [from, to) of the input: its root, tones and extensions as 12-bit masks.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Chord {
    pub from: usize,
    pub to: usize,
    pub root: u8,
    pub tones: u16,
    pub extensions: u16,
}

impl Chord {
    fn dominant(&self) -> bool {
        let r = self.root as u32;
        let has = |iv: u32| self.tones & (1 << ((r + iv) % 12)) != 0;
        has(4) && has(10)
    }
}

/// One resonator: its frequency, the strings (keys) it belongs to, and its lowest partial number.
#[derive(Clone, Debug, PartialEq)]
pub struct Resonator {
    pub freq: f64,
    pub keys: Vec<u8>,
    pub partial: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct Report {
    pub resonators: usize,
    pub strings: usize,
    pub partials: u32,
    /// The share of the input with the pedal down, 0 to 1.
    pub pedal_down: f64,
    /// Ring level against the dry input, dB (mean square over the whole render).
    pub ring_db: f64,
}

/// Samples the ring adds after the input: the fundamental's fall of 60 dB.
pub fn tail(decay_s: f64, rate: f64) -> usize {
    libm::round(decay_s * rate) as usize
}

/// One control block: 2 ms.
pub fn block(rate: f64) -> usize {
    (libm::round(0.002 * rate) as usize).max(1)
}

fn popcount(x: u16) -> u32 {
    x.count_ones()
}

/// The pedal's down spans, in samples of a render `n` long (p. 59).
pub fn pedal_spans(p: &Params, chords: &[Chord], n: usize, rate: f64) -> Vec<(usize, usize)> {
    match p.pedal {
        Pedal::Off => return Vec::new(),
        Pedal::Always => return vec![(0, n)],
        Pedal::Follow => {}
    }
    if chords.is_empty() {
        return vec![(0, n)];
    }
    let lead = libm::round(p.lead_ms * 0.001 * rate) as usize;
    let lift = libm::round(p.lift_ms * 0.001 * rate) as usize;
    let touch = libm::round(0.001 * rate) as usize;
    let mut out: Vec<(usize, usize)> = Vec::new();
    let mut cur: Option<(usize, usize)> = None;
    for (i, c) in chords.iter().enumerate() {
        let prev = if i > 0 { Some(&chords[i - 1]) } else { None };
        let adjacent = prev.is_some_and(|q| c.from < q.to + touch);
        let again = match p.repedal {
            Repedal::Every => true,
            Repedal::Never => false,
            Repedal::Change => {
                let a = prev.map_or(0, |q| q.tones);
                let inter = popcount(a & c.tones) as f64;
                let uni = popcount(a | c.tones) as f64;
                uni == 0.0 || inter / uni < 0.7
            }
        };
        match cur {
            Some((a, _)) if adjacent && !again => cur = Some((a, c.to)),
            Some((a, _)) if adjacent => {
                let q = prev.unwrap();
                let min_end = a + touch * 20;
                let end = q.to.saturating_sub(lead + lift).max(min_end);
                out.push((a, end));
                cur = Some((c.from.saturating_sub(lead), c.to));
            }
            Some(s) => {
                out.push(s);
                cur = Some((c.from.saturating_sub(lead), c.to));
            }
            None => cur = Some((c.from.saturating_sub(lead), c.to)),
        }
    }
    if let Some(s) = cur {
        out.push(s);
    }
    for s in out.iter_mut() {
        s.1 = s.1.min(n);
    }
    out.retain(|s| s.1 > s.0);
    out
}

/// The strings in play and their resonators.
pub fn resonators(p: &Params, chords: &[Chord], rate: f64) -> (Vec<Resonator>, usize, u32) {
    let mut union = [false; 128];
    if chords.is_empty() || p.strings == Strings::All {
        for u in union.iter_mut().take(KEY_HI + 1).skip(KEY_LO) {
            *u = true;
        }
    } else {
        for c in chords {
            let set = if p.strings == Strings::Extended { c.tones | c.extensions } else { c.tones };
            for (k, u) in union.iter_mut().enumerate().take(KEY_HI + 1).skip(KEY_LO) {
                if set & (1 << (k % 12)) != 0 {
                    *u = true;
                }
            }
        }
    }
    let parts = if p.reach && chords.iter().any(|c| c.dominant()) { p.partials.max(8) } else { p.partials };
    let mut out: Vec<Resonator> = Vec::new();
    let mut ids: Vec<i64> = Vec::new();
    for key in KEY_LO..=KEY_HI {
        if !union[key] {
            continue;
        }
        let f1 = p.a4 * libm::pow(2.0, (key as f64 - 69.0) / 12.0);
        for k in 1..=parts {
            let f = f1 * k as f64;
            if f > 0.45 * rate {
                break;
            }
            // Partials within a thousandth of a hertz share one resonator.
            let id = libm::round(f * 1000.0) as i64;
            match ids.iter().position(|&x| x == id) {
                Some(i) => {
                    out[i].keys.push(key as u8);
                    if k < out[i].partial {
                        out[i].partial = k;
                    }
                }
                None => {
                    ids.push(id);
                    out.push(Resonator { freq: f, keys: vec![key as u8], partial: k });
                }
            }
        }
    }
    let strings = union.iter().filter(|&&u| u).count();
    (out, strings, parts)
}

/// The ring alone (wet), `x.len() + tail` long, for a mono input. `melody` is the traced pitch per
/// `hop` samples in MIDI keys (0 where unvoiced), read only when the zone follows the melody.
pub fn render(x: &[f32], rate: f64, p: &Params, chords: &[Chord], melody: &[f64], hop: usize) -> (Vec<f32>, Report) {
    let n = x.len();
    let total = n + tail(p.decay_s, rate);
    let bl = block(rate);
    let nb = total.div_ceil(bl);
    // Per block: chord, pedal and zone.
    let mut cidx: Vec<i32> = vec![-1; nb];
    let mut ci = 0usize;
    for (b, slot) in cidx.iter_mut().enumerate() {
        let t = b * bl + bl / 2;
        while ci < chords.len() && chords[ci].to <= t {
            ci += 1;
        }
        if ci < chords.len() && chords[ci].from <= t {
            *slot = ci as i32;
        }
    }
    // Held or with no chords, the pedal stays down through the ring after the input.
    let spans = pedal_spans(p, chords, total, rate);
    let mut down = vec![false; nb];
    let mut down_samples = 0usize;
    for &(a, e) in &spans {
        down_samples += e.min(n).saturating_sub(a.min(n));
        for d in down.iter_mut().take(e.div_ceil(bl).min(nb)).skip(a / bl) {
            *d = true;
        }
    }
    let al = 1.0 - libm::exp(-(bl as f64 / rate) / 0.08);
    let mut centre = vec![0f64; nb];
    let follows = match p.zone {
        Zone::Melody => melody.iter().any(|&v| v > 0.0),
        Zone::Root => !chords.is_empty(),
        Zone::Fixed => false,
    };
    if !follows {
        centre.fill(p.zone_key);
    } else if p.zone == Zone::Melody {
        let mut cur = melody.iter().copied().find(|&v| v > 0.0).unwrap_or(p.zone_key);
        for (b, c) in centre.iter_mut().enumerate() {
            let i = ((b * bl + bl / 2) / hop.max(1)).min(melody.len() - 1);
            let v = melody[i];
            if v > 0.0 {
                cur += (v - cur) * al;
            }
            *c = cur;
        }
    } else {
        // From the zone's own key toward G3 until the first chord, as the demo does.
        let mut cur = p.zone_key;
        let mut r = 55.0;
        for (b, c) in centre.iter_mut().enumerate() {
            if cidx[b] >= 0 {
                r = 48.0 + chords[cidx[b] as usize].root as f64;
            }
            cur += (r - cur) * al;
            *c = cur;
        }
    }
    let off = if follows { p.zone_offset } else { 0.0 };
    for c in centre.iter_mut() {
        *c = (*c + off).clamp(KEY_LO as f64, KEY_HI as f64);
    }
    let sig = 12.0 / p.q;
    let fl = libm::pow(10.0, -2.0 * p.weight);
    let zc = libm::sqrt(-2.0 * libm::log(fl));
    let gauss = |z: f64| if z > zc { fl } else { libm::exp(-0.5 * z * z).max(fl) };

    let (res, strings, parts) = resonators(p, chords, rate);
    let all = chords.is_empty() || p.strings == Strings::All;
    let masks: Vec<u16> = chords.iter().map(|c| if p.strings == Strings::Extended { c.tones | c.extensions } else { c.tones }).collect();
    let damp = libm::pow(1e-4, 1.0 / (0.01 * rate));
    let damp_blocks = libm::round(0.01 * rate / bl as f64).max(1.0) as usize;
    let tw = 2.0 * core::f64::consts::PI / rate;
    let mut wet = vec![0f32; total];
    for r in &res {
        let th = tw * r.freq;
        let tk = (p.decay_s / (1.0 + 0.1 * (r.partial as f64 - 1.0))).max(0.05);
        let rr = libm::pow(10.0, -3.0 / (tk * rate));
        let (rc, rs) = (rr * libm::cos(th), rr * libm::sin(th));
        let g = 2.0 * (1.0 - rr);
        let pm = 69.0 + 12.0 * libm::log2(r.freq / p.a4);
        let (mut yr, mut yi) = (0f64, 0f64);
        let mut up = usize::MAX / 2;
        let mut last = 0f64;
        for b in 0..nb {
            let mut w = 0f64;
            let mut act = down[b];
            if act {
                let c = cidx[b];
                if !all && c < 0 {
                    act = false;
                } else {
                    let live = |k: u8| all || masks[c as usize] & (1 << (k % 12)) != 0;
                    if p.by_partial {
                        if r.keys.iter().any(|&k| live(k)) {
                            w = gauss(libm::fabs(pm - centre[b]) / sig);
                        } else {
                            act = false;
                        }
                    } else {
                        for &k in &r.keys {
                            if live(k) {
                                let v = gauss(libm::fabs(k as f64 - centre[b]) / sig);
                                if v > w {
                                    w = v;
                                }
                            }
                        }
                        if w == 0.0 {
                            act = false;
                        }
                    }
                }
            }
            let a = b * bl;
            let e = (a + bl).min(total);
            if act {
                up = 0;
                let gw = g * w;
                last = gw;
                for s in a..e {
                    let xin = if s < n { x[s] as f64 } else { 0.0 };
                    let nr = rc * yr - rs * yi + xin;
                    yi = rs * yr + rc * yi;
                    yr = nr;
                    wet[s] += (gw * yr) as f32;
                }
            } else {
                up = up.saturating_add(1);
                if up <= damp_blocks && (yr != 0.0 || yi != 0.0) {
                    for w in wet.iter_mut().take(e).skip(a) {
                        let nr = (rc * yr - rs * yi) * damp;
                        yi = (rs * yr + rc * yi) * damp;
                        yr = nr;
                        *w += (last * yr) as f32;
                    }
                } else {
                    yr = 0.0;
                    yi = 0.0;
                }
            }
        }
    }
    let mut sw = 0f64;
    let mut sd = 0f64;
    for (i, &v) in wet.iter().enumerate() {
        let v = v as f64;
        sw += v * v;
        if i < n {
            let d = x[i] as f64;
            sd += d * d;
        }
    }
    let ring_db = if sd > 0.0 && sw > 0.0 { 10.0 * libm::log10(sw / sd) } else { -120.0 };
    let report = Report { resonators: res.len(), strings, partials: parts, pedal_down: if n > 0 { down_samples as f64 / n as f64 } else { 0.0 }, ring_db };
    (wet, report)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(f: f64, secs: f64, rate: f64) -> Vec<f32> {
        (0..(secs * rate) as usize).map(|i| (0.3 * libm::sin(2.0 * core::f64::consts::PI * f * i as f64 / rate)) as f32).collect()
    }

    /// The amplitude of `f` in `y[a..b]` (a single-bin DFT).
    fn amp(y: &[f32], f: f64, rate: f64, a: usize, b: usize) -> f64 {
        let (mut re, mut im) = (0f64, 0f64);
        for (i, &v) in y.iter().enumerate().take(b).skip(a) {
            let ph = 2.0 * core::f64::consts::PI * f * i as f64 / rate;
            re += v as f64 * libm::cos(ph);
            im += v as f64 * libm::sin(ph);
        }
        2.0 * libm::sqrt(re * re + im * im) / (b - a) as f64
    }

    fn c_major(n: usize) -> Chord {
        Chord { from: 0, to: n, root: 0, tones: (1 << 0) | (1 << 4) | (1 << 7), extensions: 0 }
    }

    #[test]
    fn a_just_major_third_over_c_rings_the_c_strings_fifth_partial() {
        for rate in [44_100.0, 48_000.0] {
            let p = Params { zone: Zone::Fixed, zone_key: 40.0, pedal: Pedal::Always, ..DEFAULTS };
            let n = rate as usize;
            // The chord holds on past the note, so its strings ring out.
            let chords = [c_major(3 * n)];
            let (res, strings, parts) = resonators(&p, &chords, rate);
            assert_eq!(parts, 6);
            // C, E and G across the piano: 22 strings.
            assert_eq!(strings, 22);
            // C2's fifth partial is 327.03 Hz, two octaves and a just third above C2 (p. 56).
            let c2 = res.iter().find(|r| r.keys.contains(&36) && r.partial == 5).expect("C2 × 5");
            assert!((c2.freq - 327.03).abs() < 0.01, "C2 × 5 at {}", c2.freq);
            // A sung just third (327.03 Hz) rings far more with five partials or more than with four.
            let x = sine(327.03, 1.0, rate);
            let (six, _) = render(&x, rate, &p, &chords, &[], 1);
            let (four, _) = render(&x, rate, &Params { partials: 4, ..p }, &chords, &[], 1);
            let tail = |y: &[f32]| amp(y, 327.03, rate, n + (0.05 * rate) as usize, n + (0.3 * rate) as usize);
            let gain = 20.0 * libm::log10(tail(&six) / tail(&four));
            assert!(gain > 10.0, "five partials add {gain} dB at 327.03 Hz");
        }
    }

    #[test]
    fn the_pedal_up_clears_the_strings_within_10_ms() {
        let rate = 48_000.0;
        let n = rate as usize;
        let x = sine(261.63, 0.5, rate);
        let mut xs = x.clone();
        xs.resize(n, 0.0);
        let p = Params { pedal: Pedal::Follow, zone: Zone::Fixed, ..DEFAULTS };
        // One chord over the first half; the pedal lifts at its end.
        let chords = [Chord { from: 0, to: n / 2, ..c_major(n) }];
        let (wet, rep) = render(&xs, rate, &p, &chords, &[], 1);
        assert!(rep.pedal_down > 0.45 && rep.pedal_down < 0.55);
        let peak = |a: usize, b: usize| wet[a..b].iter().fold(0f32, |m, v| m.max(v.abs()));
        let ringing = peak(n / 2 - 2400, n / 2);
        assert!(ringing > 1e-3);
        // 12 ms after the lift (10 ms plus a control block), nothing is left.
        let after = peak(n / 2 + 600, n);
        assert_eq!(after, 0.0, "rang on after the pedal came up: {after}");
        // Pedal Off: nothing rings at all.
        let (off, _) = render(&xs, rate, &Params { pedal: Pedal::Off, ..p }, &chords, &[], 1);
        assert!(off.iter().all(|&v| v == 0.0));
    }

    #[test]
    fn auto_pedal_lifts_between_changing_chords_and_holds_through_similar_ones() {
        let rate = 48_000.0;
        let bar = 96_000;
        let c = c_major(bar);
        let am = Chord { from: bar, to: 2 * bar, root: 9, tones: (1 << 9) | (1 << 0) | (1 << 4), extensions: 0 };
        let g = Chord { from: 2 * bar, to: 3 * bar, root: 7, tones: (1 << 7) | (1 << 11) | (1 << 2), extensions: 0 };
        let sp = pedal_spans(&DEFAULTS, &[c, am, g], 3 * bar, rate);
        // C to Am shares two of four tones (50 %): a lift; Am to G shares none: a lift.
        assert_eq!(sp.len(), 3);
        assert_eq!(sp[0], (0, bar - 960 - 3840));
        assert_eq!(sp[1].0, bar - 960);
        let never = pedal_spans(&Params { repedal: Repedal::Never, ..DEFAULTS }, &[c, am, g], 3 * bar, rate);
        assert_eq!(never, vec![(0, 3 * bar)]);
        assert_eq!(pedal_spans(&DEFAULTS, &[], 100, rate), vec![(0, 100)]);
    }

    #[test]
    fn renders_the_same_bits_twice_and_follows_the_melody() {
        let rate = 44_100.0;
        let x = sine(220.0, 0.6, rate);
        let melody = vec![57.0; x.len() / 220 + 1];
        let a = render(&x, rate, &DEFAULTS, &[], &melody, 220);
        let b = render(&x, rate, &DEFAULTS, &[], &melody, 220);
        assert_eq!(a, b);
        assert_eq!(a.0.len(), x.len() + tail(1.5, rate));
        // With no chords all 88 strings ring; the zone on A3 rings louder than one far above it.
        assert_eq!(a.1.strings, 88);
        let low = render(&x, rate, &Params { zone: Zone::Fixed, zone_key: 90.0, q: 6.0, ..DEFAULTS }, &[], &[], 1);
        let here = render(&x, rate, &Params { q: 6.0, ..DEFAULTS }, &[], &melody, 220);
        assert!(here.1.ring_db > low.1.ring_db + 6.0, "zone on the melody {} dB, far below {} dB", here.1.ring_db, low.1.ring_db);
    }
}
