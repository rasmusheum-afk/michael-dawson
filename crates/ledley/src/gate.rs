//! What is only between the notes is taken out of a recording before it is summed: the gate opens
//! just before each MIDI note and falls shut, slowly, where the part rests. And `carve`, which cuts
//! out of a summed file what a lead has taken over.
use crate::part::{Kind, Part};

/// How the gate moves, in milliseconds: how long it opens before a note, how long it takes to fall
/// shut after one, and the shortest rest it falls shut in.
#[derive(Clone, Copy, Debug)]
pub struct Gate {
    pub opens: f64,
    pub shuts: f64,
    pub rest: f64,
}

/// An S from 0 to 1: a logistic curve, stretched to reach both ends.
fn s_curve(u: f64) -> f64 {
    const K: f64 = 10.0;
    let f = |v: f64| 1.0 / (1.0 + libm::exp(-K * (v - 0.5)));
    let (lo, hi) = (f(0.0), f(1.0));
    (f(u.clamp(0.0, 1.0)) - lo) / (hi - lo)
}

/// The stretches of the song the gate stands open for: from each note's start, or from where this
/// recording begins it if that is earlier, to its end; a hit until it has rung out.
fn open(x: &[f32], rate: f64, part: &Part, octave: i32, rest: f64) -> Vec<(f64, f64)> {
    let ms = rate / 1000.0;
    let reads = crate::detail::starts(x, rate, part, octave);
    let mut out: Vec<(f64, f64)> = Vec::new();
    for (n, r) in part.notes.iter().zip(&reads) {
        let early = if r.late.is_finite() && r.late > -60.0 * ms { r.late.min(0.0) } else { 0.0 };
        let end = n.start + if part.kind == Kind::Percussion { n.len.max((r.ring + 20.0) * ms).max(60.0 * ms) } else { n.len };
        match out.last_mut() {
            // Whichever note of a chord came first opens the gate.
            Some(l) if n.start + early - l.1 < rest * ms => *l = (l.0.min(n.start + early), l.1.max(end)),
            _ => out.push((n.start + early, end)),
        }
    }
    for s in &mut out {
        s.0 = sooner(x, s.0, ms);
    }
    out
}

/// Where the sound that is there at `from` began, up to 60 ms sooner: a note of a chord can hide
/// another's early start from the reading of single notes.
fn sooner(x: &[f32], from: f64, ms: f64) -> f64 {
    let rms = |a: f64, b: f64| {
        let (a, b) = (a.clamp(0.0, x.len() as f64) as usize, b.clamp(0.0, x.len() as f64) as usize);
        if a >= b { 0.0 } else { libm::sqrt(x[a..b].iter().map(|v| *v as f64 * *v as f64).sum::<f64>() / (b - a) as f64) }
    };
    let step = 5.0 * ms;
    let before = (0..16).map(|i| rms(from - 160.0 * ms + i as f64 * step, from - 155.0 * ms + i as f64 * step)).fold(0.0, f64::max);
    let least = (2.5 * before).max(0.12 * rms(from, from + 60.0 * ms));
    let mut at = from;
    while from - at < 60.0 * ms && at > 0.0 && rms(at - step, at) > least {
        at -= step;
    }
    at
}

/// Gate a file lying on the song. A part without notes leaves it as it is.
pub fn gate(x: &mut [f32], rate: f64, part: &Part, octave: i32, g: Gate) {
    if part.notes.is_empty() {
        return;
    }
    let ms = rate / 1000.0;
    let (up, down) = ((g.opens * ms).max(1.0), (g.shuts * ms).max(1.0));
    let spans = open(x, rate, part, octave, g.rest);
    let mut k = 0;
    for (i, v) in x.iter_mut().enumerate() {
        let t = i as f64;
        while k < spans.len() && spans[k].1 < t {
            k += 1;
        }
        // Falling after the one before, or rising into the next, whichever is more open.
        let after = if k > 0 { 1.0 - s_curve((t - spans[k - 1].1) / down) } else { 0.0 };
        let into = match spans.get(k) {
            Some(s) if t >= s.0 => 1.0,
            Some(s) => s_curve((t - (s.0 - up)) / up),
            None => 0.0,
        };
        let gain = f64::max(after, into);
        if gain < 1.0 {
            *v = (*v as f64 * gain) as f32;
        }
    }
}

/// Silence between two samples, with a straight ramp of `ramp` samples centred on each: what a
/// lead's own ramps of that length leave exactly room for.
pub fn carve(x: &mut [f32], from: f64, to: f64, ramp: f64) {
    let r = ramp.max(2.0);
    let whole = x.len() as f64;
    let (a, b) = ((from - r / 2.0).max(0.0) as usize, ((to + r / 2.0).max(0.0) as usize).min(x.len()));
    for (i, v) in x.iter_mut().enumerate().take(b).skip(a) {
        let t = i as f64 + 0.5;
        let out = if from <= 0.0 { 1.0 } else { ((t - (from - r / 2.0)) / r).clamp(0.0, 1.0) };
        let back = if to >= whole { 0.0 } else { ((t - (to - r / 2.0)) / r).clamp(0.0, 1.0) };
        *v = (*v as f64 * (1.0 - out + back).clamp(0.0, 1.0)) as f32;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::synth::*;

    const G: Gate = Gate { opens: 20.0, shuts: 500.0, rest: 300.0 };
    fn rms(x: &[f32], a: f64, b: f64) -> f64 {
        let s = &x[(a * RATE) as usize..(b * RATE) as usize];
        libm::sqrt(s.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / s.len() as f64)
    }

    #[test]
    fn it_opens_twenty_ms_before_a_note_and_falls_slowly_into_a_rest() {
        let p = part(Kind::Mono, vec![note(1.0, 0.5, 60.0), note(1.6, 0.4, 62.0), note(4.0, 0.5, 60.0)]);
        // A steady hum: what is left of it is the gate itself.
        let mut x = vec![0.5f32; (6.0 * RATE) as usize];
        gate(&mut x, RATE, &p, 0, G);
        let at = |s: f64| x[(s * RATE) as usize] as f64 / 0.5;
        assert_eq!(at(0.97), 0.0);
        assert!((at(0.99) - 0.5).abs() < 0.01 && at(0.985) < 0.1 && at(0.995) > 0.9, "S-shaped");
        assert_eq!(at(1.0005), 1.0);
        // The breath between two notes of a phrase stays.
        assert_eq!(at(1.55), 1.0);
        assert!((at(2.25) - 0.5).abs() < 0.01 && at(2.05) > 0.95 && at(2.6) == 0.0);
        assert!(at(3.9799) < 1e-6 && at(4.001) == 1.0);
        assert!(x.windows(2).all(|w| (w[1] - w[0]).abs() < 0.003), "no steps");
    }

    #[test]
    fn a_player_who_comes_in_early_keeps_the_attack_and_the_noise_in_rests_goes() {
        let p = part(Kind::Mono, (0..8).map(|i| note(1.0 + 2.0 * i as f64, 0.7, 60.0 + i as f64)).collect());
        let early = part(Kind::Mono, p.notes.iter().map(|n| crate::part::PNote { start: n.start - 0.045 * RATE, ..*n }).collect());
        let x = play(&early, &Take { secs: 17.0, noise_db: -40.0, ..Take::default() });
        let mut y = x.clone();
        gate(&mut y, RATE, &p, 0, G);
        for i in 0..8 {
            let t = 1.0 + 2.0 * i as f64;
            assert!(rms(&y, t - 0.035, t) > 0.8 * rms(&x, t - 0.035, t), "note {i}");
            assert!(rms(&y, t + 1.3, t + 1.8) < 1e-6 && rms(&x, t + 1.3, t + 1.8) > 1e-3);
        }
    }

    #[test]
    fn a_chord_opens_with_its_earliest_note() {
        for who in 0..3 {
            let chord = |early: f64| part(Kind::Chords, [48.0, 55.0, 64.0].iter().enumerate().map(|(i, k)| note(4.0 - if i == who { early } else { 0.0 }, 1.0, *k)).collect());
            let x = play(&chord(0.045), &Take { secs: 7.0, noise_db: -70.0, ..Take::default() });
            let mut y = x.clone();
            gate(&mut y, RATE, &chord(0.0), 0, G);
            assert!(rms(&y, 3.965, 3.985) > 0.8 * rms(&x, 3.965, 3.985), "note {who}: {} of {}", rms(&y, 3.965, 3.985), rms(&x, 3.965, 3.985));
        }
    }

    #[test]
    fn a_hit_rings_out() {
        let p = part(Kind::Percussion, vec![hit(1.0, crate::part::CYMBAL), hit(4.0, crate::part::KICK)]);
        let x = play(&p, &Take { secs: 6.0, noise_db: -80.0, ..Take::default() });
        let mut y = x.clone();
        gate(&mut y, RATE, &p, 0, G);
        assert_eq!(&y[(1.0 * RATE) as usize..(1.6 * RATE) as usize], &x[(1.0 * RATE) as usize..(1.6 * RATE) as usize]);
    }

    #[test]
    fn what_is_cut_out_and_what_takes_its_place_add_up() {
        let x = vec![0.5f32; 48_000];
        let mut y = x.clone();
        carve(&mut y, 10_000.0, 31_000.0, 480.0);
        assert!(y[10_300..30_700].iter().all(|v| *v == 0.0) && y[..9_700] == x[..9_700] && y[31_300..] == x[31_300..]);
        crate::chain::splice(&mut y, &x, &crate::chain::Piece { from: 10_000, to: 31_000, gain: 0.0, fade_in: 480.0, fade_out: 480.0, read: 0 });
        assert!(y.iter().all(|v| (v - 0.5).abs() < 1e-6));
        let mut z = x.clone();
        carve(&mut z, 0.0, 48_000.0, 480.0);
        assert!(z.iter().all(|v| *v == 0.0));
    }
}
