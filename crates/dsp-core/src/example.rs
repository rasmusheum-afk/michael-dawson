//! The example song's sounds (owner's list for version 8: "an example built from generated
//! sounds, recipes only, no audio"). Each voice is made in code from the beat length, the rate
//! and a seed, so the same recipe gives the same bits on every machine (engine rule 4).
//!
//! Eight bars of 4/4, one chord a bar: A minor, F, C, G, twice. Sample `i` depends only on `i`,
//! the beat length in samples, the rate and the seed.

use crate::signal::Rng;

/// The voices, in the order the example's channels are made.
pub const KICK: u32 = 0;
pub const BASS: u32 = 1;
pub const KEYS: u32 = 2;
pub const HATS: u32 = 3;
pub const VOICES: u32 = 4;

/// Bars in the example and beats in each.
pub const BARS: usize = 8;
pub const BEATS_PER_BAR: usize = 4;

/// The chord of each bar as MIDI notes: root (for the bass), then the triad for the keys.
const CHORDS: [[f64; 4]; 4] = [
    [33.0, 57.0, 60.0, 64.0], // A minor
    [29.0, 53.0, 57.0, 60.0], // F
    [36.0, 55.0, 60.0, 64.0], // C
    [31.0, 55.0, 59.0, 62.0], // G
];

fn hz(midi: f64) -> f64 {
    440.0 * libm::pow(2.0, (midi - 69.0) / 12.0)
}

/// The length in samples of every voice: eight bars and one beat of tail.
pub fn length(beat: usize) -> usize {
    (BARS * BEATS_PER_BAR + 1) * beat
}

/// Write one voice into `out` (whose length should be `length(beat)`). False when the voice or
/// the beat is not one this module makes, or `out` is shorter than `length(beat)`; `out` is
/// then left silent.
pub fn render(voice: u32, out: &mut [f32], rate: f64, beat: usize, seed: u64) -> bool {
    for s in out.iter_mut() {
        *s = 0.0;
    }
    if voice >= VOICES || beat < 2 || !(rate >= 8_000.0) || out.len() < length(beat) {
        return false;
    }
    let tau = 2.0 * core::f64::consts::PI;
    let bar = beat * BEATS_PER_BAR;
    let total = BARS * bar;
    match voice {
        KICK => {
            // On beats 1 and 3, a falling sine with a short click.
            let mut at = 0;
            while at < total {
                let n = (beat).min(out.len() - at);
                let mut phase = 0.0;
                for k in 0..n {
                    let t = k as f64 / rate;
                    let f = 45.0 + 75.0 * libm::exp(-t * 30.0);
                    phase += tau * f / rate;
                    let env = libm::exp(-t * 9.0);
                    out[at + k] += (0.8 * env * libm::sin(phase)) as f32;
                }
                at += 2 * beat;
            }
        }
        BASS => {
            // Eighth notes on the bar's root, three harmonics, each note fading out.
            let eighth = beat / 2;
            for b in 0..BARS {
                let f = hz(CHORDS[b % 4][0]);
                for e in 0..(BEATS_PER_BAR * 2) {
                    let at = b * bar + e * eighth;
                    let n = (eighth).min(out.len() - at);
                    for k in 0..n {
                        let t = k as f64 / rate;
                        let ph = tau * f * t;
                        let env = libm::exp(-t * 6.0) * (1.0 - k as f64 / n as f64).min(1.0);
                        let attack = (k as f64 / (0.004 * rate)).min(1.0);
                        let v = libm::sin(ph) + 0.4 * libm::sin(2.0 * ph) + 0.15 * libm::sin(3.0 * ph);
                        out[at + k] += (0.32 * attack * env * v) as f32;
                    }
                }
            }
        }
        KEYS => {
            // The triad held for the whole bar, with a soft attack and release.
            let rel = beat.min(out.len().saturating_sub(total)).max(1);
            for b in 0..BARS {
                let at = b * bar;
                let n = (bar + rel).min(out.len() - at);
                for (j, m) in CHORDS[b % 4][1..].iter().enumerate() {
                    let f = hz(*m);
                    let detune = 1.0 + 0.0015 * (j as f64 - 1.0);
                    for k in 0..n {
                        let t = k as f64 / rate;
                        let attack = (t / 0.03).min(1.0);
                        let release = if k < bar { 1.0 } else { 1.0 - (k - bar) as f64 / rel as f64 };
                        let env = attack * release * (0.6 + 0.4 * libm::exp(-t * 2.0));
                        let v = libm::sin(tau * f * t) + 0.2 * libm::sin(tau * 2.0 * f * detune * t);
                        out[at + k] += (0.11 * env * v) as f32;
                    }
                }
            }
        }
        _ => {
            // Hats: seeded noise, its low end taken away by a difference, on every off-beat
            // eighth, louder on the "and" of beats 2 and 4.
            let mut rng = Rng::new(seed);
            let eighth = beat / 2;
            let n = ((0.06 * rate) as usize).min(eighth);
            let mut e = 1;
            while e * eighth < total {
                let at = e * eighth;
                let accent = if e % 4 == 3 { 1.0 } else { 0.6 };
                let mut last = 0.0;
                for k in 0..n.min(out.len() - at) {
                    let t = k as f64 / rate;
                    let x = rng.next_f64();
                    let v = x - last;
                    last = x;
                    out[at + k] += (0.12 * accent * libm::exp(-t * 70.0) * v) as f32;
                }
                e += 2;
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    extern crate std;
    use std::vec;

    #[test]
    fn every_voice_is_deterministic_and_in_range() {
        let beat = 28_800;
        for v in 0..VOICES {
            let mut a = vec![0.0f32; length(beat)];
            let mut b = vec![0.0f32; length(beat)];
            assert!(render(v, &mut a, 48_000.0, beat, 7));
            assert!(render(v, &mut b, 48_000.0, beat, 7));
            assert_eq!(a, b);
            let peak = a.iter().fold(0.0f32, |m, x| m.max(x.abs()));
            assert!(peak > 0.05 && peak < 1.0, "voice {v} peak {peak}");
        }
    }

    #[test]
    fn a_voice_it_does_not_make_is_silent() {
        let mut a = vec![1.0f32; length(10)];
        assert!(!render(9, &mut a, 48_000.0, 10, 1));
        let mut short = vec![1.0f32; 100];
        assert!(!render(KICK, &mut short, 48_000.0, 10, 1));
        assert!(a.iter().all(|x| *x == 0.0));
    }
}
