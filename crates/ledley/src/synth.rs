//! Recordings made up for the tests, each from a part and a seed: a voice, a plucked and a bowed
//! polyphonic instrument, a bass and drums, with a player's timing and pitch, a room's noise and
//! a place in the file.
use crate::part::*;
use dsp_core::signal::Rng;
use std::f64::consts::PI;

pub const RATE: f64 = 48_000.0;

pub struct Take {
    /// Seconds of the song before the recording starts.
    pub from: f64,
    pub secs: f64,
    /// Standard deviation of the timing (s) and pitch (cents), and a steady pitch error.
    pub loose: f64,
    pub sour: f64,
    pub flat: f64,
    pub noise_db: f64,
    pub seed: u64,
    /// Harmonics fall by this power.
    pub dull: f64,
    pub octave: i32,
}

impl Default for Take {
    fn default() -> Take {
        Take { from: 0.0, secs: 0.0, loose: 0.0, sour: 0.0, flat: 0.0, noise_db: -70.0, seed: 1, dull: 1.2, octave: 0 }
    }
}

pub fn note(s: f64, len: f64, key: f64) -> PNote {
    PNote { start: s * RATE, len: len * RATE, cents: key * 100.0, vel: 0.8, class: 0, glide: None }
}
pub fn hit(s: f64, class: u8) -> PNote {
    PNote { class, ..note(s, 0.1, 36.0) }
}
pub fn part(kind: Kind, notes: Vec<PNote>) -> Part {
    let mut notes = notes;
    notes.sort_by(|a, b| a.start.total_cmp(&b.start).then(a.cents.total_cmp(&b.cents)));
    Part { kind, notes }
}

pub fn gauss(r: &mut Rng) -> f64 {
    (0..12).map(|_| 0.5 * r.next_f64()).sum::<f64>()
}

pub fn play(p: &Part, t: &Take) -> Vec<f32> {
    let secs = if t.secs > 0.0 { t.secs } else { p.end() / RATE + 1.0 - t.from };
    let n = (secs * RATE) as usize;
    let mut r = Rng::new(t.seed);
    let mut x = vec![0f64; n];
    let warm: Vec<f64> = (0..12).map(|_| 1.0 + 0.3 * gauss(&mut r)).collect();
    for q in &p.notes {
        let at = q.start / RATE - t.from + t.loose * gauss(&mut r);
        let cents = t.flat + t.sour * gauss(&mut r);
        let a = (at * RATE) as i64;
        if p.kind == Kind::Percussion {
            let (f, len, tone) = match q.class {
                KICK => (55.0, 0.25, 1.0),
                SNARE => (190.0, 0.18, 0.4),
                TOM => (110.0, 0.3, 0.9),
                HAT => (0.0, 0.05, 0.0),
                _ => (0.0, 0.9, 0.0),
            };
            let (mut lp, mut hp) = (0.0, 0.0);
            for i in 0..(len * 4.0 * RATE) as i64 {
                let j = a + i;
                let w = r.next_f64();
                lp += 0.35 * (w - lp);
                hp += 0.5 * (w - hp);
                if j < 0 || j as usize >= n {
                    continue;
                }
                let s = i as f64 / RATE;
                let env = (s / 0.001).min(1.0) * libm::exp(-s / (len / 2.0));
                let noise = if tone > 0.0 { lp } else { w - hp };
                x[j as usize] += 0.35 * env * (tone * libm::sin(2.0 * PI * f * s * (1.0 + 0.5 * libm::exp(-s / 0.02))) + (1.0 - tone) * noise);
            }
            continue;
        }
        let f0 = hz(q.cents + cents + 1200.0 * t.octave as f64);
        let len = q.len / RATE;
        let plucked = p.kind != Kind::Mono;
        for i in 0..((len + 0.05) * RATE) as i64 {
            let j = a + i;
            if j < 0 || j as usize >= n {
                continue;
            }
            let s = i as f64 / RATE;
            let env = (s / if plucked { 0.004 } else { 0.03 }).min(1.0) * ((len + 0.05 - s) / 0.05).clamp(0.0, 1.0) * if plucked { libm::exp(-s / 0.8) } else { 1.0 };
            let ph = 2.0 * PI * f0 * s + if plucked { 0.0 } else { f0 * 0.0085 / 5.5 * libm::sin(2.0 * PI * 5.5 * s) };
            let mut v = 0.0;
            for (h, w) in warm.iter().enumerate() {
                let k = (h + 1) as f64;
                if f0 * k < 20_000.0 {
                    v += w / libm::pow(k, t.dull) * libm::sin(k * ph);
                }
            }
            x[j as usize] += 0.12 * env * v;
        }
    }
    let g = libm::pow(10.0, t.noise_db / 20.0);
    x.iter().map(|v| (v + g * r.next_f64()) as f32).collect()
}

/// A short song at 100 bpm: a tune, chords in arpeggio, a bass and drums, over four chords.
pub fn song(key: f64, turn: usize) -> Vec<Part> {
    let beat = [0.6, 0.53, 0.66][turn % 3];
    let roots = [[0.0, 9.0, 5.0, 7.0], [0.0, 5.0, 2.0, 7.0], [9.0, 7.0, 5.0, 4.0]][turn % 3];
    let minor = |r: f64| r == 9.0 || r == 2.0 || r == 4.0;
    let scale = [0.0, 2.0, 4.0, 5.0, 7.0, 9.0, 11.0, 12.0];
    let mut rng = Rng::new(100 + turn as u64);
    let (mut tune, mut keys, mut bass, mut drums) = (vec![], vec![], vec![], vec![]);
    let bars = 16;
    for b in 0..bars {
        let t = b as f64 * 4.0 * beat;
        let r = roots[b % 4];
        let third = if minor(r) { 3.0 } else { 4.0 };
        // The tune rests every fourth bar's second half.
        let mut s = 0.0;
        while s < 4.0 {
            let d: f64 = [0.5, 1.0, 1.5][((rng.next_f64() + 1.0) * 1.5) as usize % 3];
            if !(b % 4 == 3 && s >= 2.0) {
                let k = scale[(((rng.next_f64() + 1.0) * 4.0) as usize).min(7)];
                tune.push(note(t + s * beat, (d.min(4.0 - s) - 0.08) * beat, key + 12.0 + k));
            }
            s += d;
        }
        for h in 0..4 {
            let at = t + h as f64 * beat;
            for (i, k) in [r, r + third, r + 7.0, r + 12.0].iter().enumerate() {
                if (i + h) % 4 != 3 || turn == 1 {
                    keys.push(note(at, 0.85 * beat, key + k + 0.0));
                }
            }
            bass.push(note(at, 0.8 * beat, key - 24.0 + r + if h == 3 { 7.0 } else { 0.0 }));
            drums.push(hit(at, if h % 2 == 0 { KICK } else { SNARE }));
            drums.push(hit(at, HAT));
            drums.push(hit(at + beat / 2.0, HAT));
            if h == 2 && turn != 1 {
                drums.push(hit(at + beat / 2.0, KICK));
            }
        }
        if b % 8 == 0 {
            drums.push(hit(t, CYMBAL));
        }
    }
    vec![part(Kind::Mono, tune), part(Kind::Chords, keys), part(Kind::Mono, bass), part(Kind::Percussion, drums)]
}
