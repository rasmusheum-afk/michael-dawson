//! Magic crossfade between two takes of a lead: Michael Dawson's (`dsp_core::mxf`), read on takes
//! that lie on the song already.
use dsp_core::mxf::{self, Audio, Partial, Steps};

pub struct Ask {
    /// The area and the line in it, in samples of both files.
    pub from: usize,
    pub to: usize,
    pub line: usize,
    /// Gains the takes are heard at, in dB.
    pub gains: (f64, f64),
    /// How far the later take may slide, in samples.
    pub cap: i64,
    pub steps: Steps,
    /// How far the earlier take was slid already by the join before this one.
    pub read: i64,
    /// This many samples of each take alone before and after the area, so that it can be laid over
    /// the takes with a short crossfade between equal sounds.
    pub margin: usize,
}
pub enum Joined {
    /// The two chords have no note in common: what each one is on.
    Apart(Vec<Partial>, Vec<Partial>),
    /// No steady low note to follow in both.
    Unsteady,
    /// A note starts wherever the two could be locked together.
    Busy,
    Done { x: Vec<f32>, r: mxf::Rendered, cents: f64, reference: f64 },
}

pub fn join(a: &[f32], b: &[f32], rate: f64, q: &Ask) -> Joined {
    let (x, y) = (Audio { l: a, r: None }, Audio { l: b, r: None });
    let line = q.line as i64;
    let m = mxf::match_chords(mxf::chord(&x, line + q.read, rate), mxf::chord(&y, line, rate));
    if !m.shared {
        return Joined::Apart(m.a, m.b);
    }
    if !(m.reference > 0.0) {
        return Joined::Unsteady;
    }
    let (m0, len) = (q.margin, q.to - q.from);
    let mut out = vec![0f32; len + 2 * m0];
    let times = |db: f64| libm::pow(10.0, db / 20.0);
    let gains = (times(q.gains.0), times(q.gains.1));
    let r = mxf::render(&x, q.from as i64 + q.read, &y, q.to as i64, m.cents, q.cap, q.steps, q.line - q.from, m.reference, rate, gains, &mut [&mut out[m0..m0 + len]]);
    if !r.locked {
        return Joined::Busy;
    }
    let at = |s: &[f32], i: i64, g: f64| if i >= 0 && (i as usize) < s.len() { (s[i as usize] as f64 * g) as f32 } else { 0.0 };
    for i in 0..m0 as i64 {
        out[i as usize] = at(a, q.from as i64 - m0 as i64 + i + q.read, gains.0);
        out[m0 + len + i as usize] = at(b, q.to as i64 + i + r.shift, gains.1);
    }
    Joined::Done { x: out, r, cents: m.cents, reference: m.reference }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::part::Kind;
    use crate::synth::*;

    const ON: Steps = Steps { pitch: true, phase: true, blend: true };
    fn held(key: f64, flat: f64, seed: u64) -> Vec<f32> {
        play(&part(Kind::Mono, vec![note(0.2, 3.6, key)]), &Take { secs: 4.0, flat, seed, noise_db: -80.0, ..Take::default() })
    }
    fn ask() -> Ask {
        Ask { from: 79_200, to: 112_800, line: 96_000, gains: (0.0, 0.0), cap: 240, steps: ON, read: 0, margin: 48 }
    }

    #[test]
    fn two_takes_of_a_held_note_become_one() {
        let (a, b) = (held(57.0, 0.0, 3), held(57.0, 14.0, 9));
        let Joined::Done { x, r, cents, .. } = join(&a, &b, 48_000.0, &ask()) else { panic!("refused") };
        assert!((cents - 14.0).abs() < 3.0, "{cents}");
        assert!(r.residual_cents.abs() < 1.5 && r.coherence > 0.8 && r.shift.abs() <= 240, "{r:?}");
        // It begins as the first take and ends as the second one, slid by what is told.
        let far = |p: &[f32], q: &[f32]| p.iter().zip(q).map(|(u, v)| (u - v).abs()).fold(0.0f32, f32::max);
        assert!(far(&x[..248], &a[79_152..79_400]) < 0.02);
        let to = (112_800 + r.shift) as usize;
        assert!(far(&x[33_448..], &b[to - 200..to + 48]) < 0.02);
        assert!(x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max) < 0.2, "no step at the seams");
        // No dip where they meet.
        let level = |s: &[f32]| (s.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / s.len() as f64).sqrt();
        let (mid, side) = (level(&x[14_000..19_600]), level(&x[..4_800]));
        assert!(mid > 0.75 * side, "{mid} {side}");
    }

    #[test]
    fn different_notes_are_not_joined() {
        assert!(matches!(join(&held(57.0, 0.0, 3), &held(63.0, 0.0, 9), 48_000.0, &ask()), Joined::Apart(..)));
    }
}
