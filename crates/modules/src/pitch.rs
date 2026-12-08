//! Pitch (docs/spec/modules/pitch.md; draft pp. 52–56): every note gets a target from the
//! highest-priority source that applies (manual, then chords, then 12TET), and only the average
//! pitch moves toward it; vibrato rides on top, shifted but not shrunk. Unvoiced stretches are
//! never shifted: away from a shifted note the clip's samples are copied as they are.
//!
//! Analysis (whole clip, on the mono sum): YIN on a copy decimated to about 16 kHz every 5 ms,
//! refined at the full rate with a parabola; a frame is voiced when its aperiodicity is under
//! 0.2 and it is no more than 40 dB under the clip's loudest frame (and above −60 dBFS). The
//! average pitch is a 160 ms centred mean of the raw pitch inside each voiced run. Notes are
//! the average pitch cut where it leaves the running note by more than 40 cents; a note shorter
//! than 50 ms is a transition and is left alone.
//!
//! Rendering: TD-PSOLA with grains two periods long (Hann) from period-spaced marks, so the
//! voice keeps its formants (Keep, p. 56). A shifted run fades in and out over 10 ms against
//! the original. The numbers above are ours and are logged in docs/spec/gaps.md.

extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;

pub const MAX_SECONDS: f64 = 600.0;
const FMIN: f64 = 70.0;
const FMAX: f64 = 1_000.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Frame {
    /// Raw pitch in MIDI cents (6900 = A4 = 440 Hz); 0 when unvoiced.
    pub raw: f64,
    /// Average pitch (vibrato removed), MIDI cents; 0 when unvoiced.
    pub avg: f64,
    pub voiced: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Source {
    Tet,
    Chord,
    Manual,
    /// Left uncorrected (M, p. 54).
    Left,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Note {
    /// Sample where the note starts and ends (exclusive), from the clip's start.
    pub start: usize,
    pub end: usize,
    /// The note's average pitch, MIDI cents.
    pub pitch: f64,
    /// Its target, MIDI cents.
    pub target: f64,
    pub source: Source,
}

/// A stretch of the clip where the chord lane allows these pitch classes (bit 0 = C).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ChordSpan {
    pub from: usize,
    pub to: usize,
    pub mask: u16,
}

/// A manual target for the note that holds sample `at`: cents, or None to leave it alone.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Manual {
    pub at: usize,
    pub cents: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    /// 0 to 1: how far the average pitch moves to the target.
    pub strength: f64,
    /// 0 to 1: how much of the note's own drift around its pitch is kept.
    pub natural: f64,
    /// Chord targets are used where the lane has a chord (Chords source); false: 12TET only.
    pub chords: bool,
}

pub fn hop(rate: f64) -> usize {
    (libm::round(0.005 * rate) as usize).max(1)
}

fn cents(f: f64) -> f64 {
    6900.0 + 1200.0 * libm::log2(f / 440.0)
}

/// YIN's cumulative-mean-normalised difference at the full rate for one lag.
fn diff(x: &[f32], at: usize, w: usize, tau: usize) -> f64 {
    let mut d = 0.0;
    for j in 0..w {
        let a = x[at + j] as f64 - x[at + j + tau] as f64;
        d += a * a;
    }
    d
}

/// Analyse a mono signal: frames every `hop(rate)` samples.
pub fn analyse(x: &[f32], rate: f64) -> Vec<Frame> {
    let n = x.len();
    let h = hop(rate);
    let frames = n / h;
    let dec = (libm::round(rate / 16_000.0) as usize).max(1);
    let drate = rate / dec as f64;
    let y: Vec<f32> = (0..n / dec).map(|i| {
        let mut s = 0f32;
        for k in 0..dec {
            s += x[i * dec + k];
        }
        s / dec as f32
    }).collect();
    let tmin = (libm::floor(drate / FMAX) as usize).max(2);
    let tmax = libm::ceil(drate / FMIN) as usize;
    let wd = libm::round(0.025 * drate) as usize;
    let wf = libm::round(0.025 * rate) as usize;
    let mut dprime = vec![0f64; tmax + 2];
    // Frame energies for the voicing gate.
    let mut rms = vec![0f64; frames];
    let mut loudest = 0f64;
    for (f, r) in rms.iter_mut().enumerate() {
        let c = f * h;
        let a = c.saturating_sub(wf / 2);
        let b = (c + wf / 2).min(n);
        let mut e = 0.0;
        for v in &x[a..b] {
            e += (*v as f64) * (*v as f64);
        }
        *r = if b > a { e / (b - a) as f64 } else { 0.0 };
        if *r > loudest {
            loudest = *r;
        }
    }
    let mut out = Vec::with_capacity(frames);
    for f in 0..frames {
        let unvoiced = Frame { raw: 0.0, avg: 0.0, voiced: false };
        let c = f * h / dec;
        let start = c.saturating_sub(wd / 2);
        if start + wd + tmax + 1 >= y.len() || rms[f] < loudest * 1e-4 || rms[f] < 1e-6 {
            out.push(unvoiced);
            continue;
        }
        // d'(tau) on the decimated copy.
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
            for tau in tmin..=tmax {
                if dprime[tau] < m {
                    m = dprime[tau];
                    best = tau;
                }
            }
        }
        if dprime[best] > 0.2 {
            out.push(unvoiced);
            continue;
        }
        // Refine at the full rate around best × dec, then a parabola through the minimum.
        let fs = (f * h).saturating_sub(wf / 2);
        let centre = best * dec;
        let lo = centre.saturating_sub(dec).max(2);
        let hi = centre + dec;
        if fs + wf + hi + 2 >= n {
            out.push(unvoiced);
            continue;
        }
        let mut bt = lo;
        let mut bd = f64::MAX;
        for tau in lo..=hi {
            let d = diff(x, fs, wf, tau);
            if d < bd {
                bd = d;
                bt = tau;
            }
        }
        let (a, b, cc) = (diff(x, fs, wf, bt - 1), bd, diff(x, fs, wf, bt + 1));
        let den = a - 2.0 * b + cc;
        let shift = if den > 0.0 { 0.5 * (a - cc) / den } else { 0.0 };
        let period = bt as f64 + if shift.abs() < 1.0 { shift } else { 0.0 };
        let raw = cents(rate / period);
        out.push(Frame { raw, avg: raw, voiced: true });
    }
    // The average pitch: a centred mean over 160 ms inside each voiced run.
    let half = (libm::round(0.080 * rate) as usize / h).max(1);
    let raw: Vec<f64> = out.iter().map(|f| f.raw).collect();
    let voiced: Vec<bool> = out.iter().map(|f| f.voiced).collect();
    let mut i = 0;
    while i < frames {
        if !voiced[i] {
            i += 1;
            continue;
        }
        let mut j = i;
        while j < frames && voiced[j] {
            j += 1;
        }
        for k in i..j {
            let a = if k >= i + half { k - half } else { i };
            let b = (k + half + 1).min(j);
            let mut s = 0.0;
            for v in &raw[a..b] {
                s += *v;
            }
            out[k].avg = s / (b - a) as f64;
        }
        i = j;
    }
    out
}

/// Cut the average pitch into notes and give each its target.
pub fn notes(frames: &[Frame], rate: f64, p: &Params, chords: &[ChordSpan], manual: &[Manual]) -> Vec<Note> {
    let h = hop(rate);
    let min = (libm::round(0.050 * rate) as usize / h).max(1);
    let mut out = Vec::new();
    let mut i = 0;
    let n = frames.len();
    while i < n {
        if !frames[i].voiced {
            i += 1;
            continue;
        }
        let mut j = i + 1;
        let mut sum = frames[i].avg;
        while j < n && frames[j].voiced && (frames[j].avg - sum / (j - i) as f64).abs() <= 40.0 {
            sum += frames[j].avg;
            j += 1;
        }
        if j - i >= min {
            let pitch = sum / (j - i) as f64;
            out.push(Note { start: i * h, end: j * h, pitch, target: pitch, source: Source::Tet });
        }
        i = j;
    }
    for note in out.iter_mut() {
        let tet = libm::round(note.pitch / 100.0) * 100.0;
        note.target = tet;
        note.source = Source::Tet;
        if p.chords {
            if let Some(c) = chords.iter().find(|c| note.start >= c.from && note.start < c.to && c.mask != 0) {
                // The nearest allowed pitch class, in any octave.
                let mut best = tet;
                let mut bd = f64::MAX;
                let base = libm::floor(note.pitch / 1200.0) * 1200.0;
                for oct in [-1200.0, 0.0, 1200.0] {
                    for pc in 0..12 {
                        if c.mask & (1 << pc) == 0 {
                            continue;
                        }
                        let t = base + oct + pc as f64 * 100.0;
                        let d = (t - note.pitch).abs();
                        if d < bd {
                            bd = d;
                            best = t;
                        }
                    }
                }
                note.target = best;
                note.source = Source::Chord;
            }
        }
        if let Some(m) = manual.iter().find(|m| m.at >= note.start && m.at < note.end) {
            match m.cents {
                Some(c) => {
                    note.target = c;
                    note.source = Source::Manual;
                }
                None => {
                    note.target = note.pitch;
                    note.source = Source::Left;
                }
            }
        }
    }
    out
}

/// The shift in cents at each frame: toward the note's target, keeping `natural` of the
/// average's own drift; ramped over 15 ms at the note's edges; zero outside notes.
pub fn shifts(frames: &[Frame], notes: &[Note], rate: f64, p: &Params) -> Vec<f64> {
    let h = hop(rate);
    let ramp = (libm::round(0.015 * rate) as usize / h).max(1);
    let mut s = vec![0f64; frames.len()];
    for nt in notes {
        if nt.source == Source::Left {
            continue;
        }
        let (a, b) = (nt.start / h, (nt.end / h).min(frames.len()));
        for (k, slot) in s.iter_mut().enumerate().take(b).skip(a) {
            let f = frames[k];
            let want = nt.target + p.natural * (f.avg - nt.pitch);
            let edge = ((k - a + 1).min(b - k)) as f64 / ramp as f64;
            *slot = p.strength * (want - f.avg) * if edge < 1.0 { edge } else { 1.0 };
        }
    }
    s
}

/// Pitch-shift every channel by the per-frame shift (cents), with TD-PSOLA linked across
/// channels (one set of marks from the mono analysis). Unshifted stretches are copied.
pub fn render(chans: &mut [&mut [f32]], frames: &[Frame], shift: &[f64], rate: f64) {
    let n = chans.iter().map(|c| c.len()).min().unwrap_or(0);
    let h = hop(rate);
    let fade = (libm::round(0.010 * rate) as usize).max(1);
    // Runs of voiced frames that hold any shift.
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut i = 0;
    while i < frames.len() {
        if !frames[i].voiced {
            i += 1;
            continue;
        }
        let mut j = i;
        let mut any = false;
        while j < frames.len() && frames[j].voiced {
            if shift[j] != 0.0 {
                any = true;
            }
            j += 1;
        }
        if any {
            runs.push((i * h, (j * h).min(n)));
        }
        i = j;
    }
    let period_at = |t: usize| -> f64 {
        let k = (t / h).min(frames.len().saturating_sub(1));
        let f = frames[k];
        if f.voiced { rate / (440.0 * libm::pow(2.0, (f.raw - 6900.0) / 1200.0)) } else { rate / 200.0 }
    };
    let ratio_at = |t: usize| -> f64 {
        // The shift between frames, linearly.
        let x = t as f64 / h as f64;
        let k = libm::floor(x) as usize;
        let k2 = (k + 1).min(shift.len().saturating_sub(1));
        let k = k.min(shift.len().saturating_sub(1));
        let u = x - libm::floor(x);
        let c = shift[k] * (1.0 - u) + shift[k2] * u;
        libm::pow(2.0, c / 1200.0)
    };
    for &(a, b) in &runs {
        // Analysis marks one period apart through the run (and a period either side).
        let mut marks: Vec<usize> = Vec::new();
        let mut t = a as f64;
        while (t as usize) < b {
            marks.push(t as usize);
            t += period_at(t as usize);
        }
        if marks.len() < 2 {
            continue;
        }
        let len = b - a;
        for ch in chans.iter_mut() {
            let src: Vec<f32> = ch[a..b].to_vec();
            let mut acc = vec![0f64; len];
            let mut wsum = vec![0f64; len];
            let mut ts = a as f64;
            let mut k = 0usize;
            while (ts as usize) < b {
                let tsu = ts as usize;
                while k + 1 < marks.len() && (marks[k + 1] as f64 - ts).abs() <= (marks[k] as f64 - ts).abs() {
                    k += 1;
                }
                let m = marks[k];
                let p = libm::round(period_at(m)) as usize;
                if p < 2 {
                    ts += 1.0;
                    continue;
                }
                for j in 0..2 * p {
                    let si = m as isize - p as isize + j as isize;
                    let oi = tsu as isize - p as isize + j as isize;
                    if si < a as isize || si >= b as isize || oi < a as isize || oi >= b as isize {
                        continue;
                    }
                    let w = 0.5 - 0.5 * libm::cos(core::f64::consts::PI * (j as f64 + 0.5) / p as f64);
                    acc[oi as usize - a] += w * src[si as usize - a] as f64;
                    wsum[oi as usize - a] += w;
                }
                ts += period_at(tsu) / ratio_at(tsu);
            }
            for q in 0..len {
                let orig = src[q] as f64;
                let shifted = if wsum[q] > 0.25 { acc[q] / wsum[q] } else { orig };
                // Fade against the original at the run's edges.
                let e = (q + 1).min(len - q);
                let c = if e < fade { e as f64 / fade as f64 } else { 1.0 };
                ch[a + q] = (orig * (1.0 - c) + shifted * c) as f32;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;

    const RATE: f64 = 48_000.0;

    fn tone(f: f64, secs: f64, rate: f64) -> Vec<f32> {
        let n = (secs * rate) as usize;
        (0..n).map(|i| {
            let mut s = 0.0;
            for k in 1..=10 {
                s += libm::sin(2.0 * core::f64::consts::PI * f * k as f64 * i as f64 / rate) / k as f64;
            }
            (0.2 * s) as f32
        }).collect()
    }

    /// Seeded white noise: an unvoiced stretch.
    fn noise(secs: f64, rate: f64, seed: u32) -> Vec<f32> {
        let mut s = seed;
        (0..(secs * rate) as usize).map(|_| {
            s = s.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            ((s >> 8) as f32 / (1u32 << 24) as f32 - 0.5) * 0.1
        }).collect()
    }

    const P: Params = Params { strength: 1.0, natural: 0.0, chords: false };

    #[test]
    fn strength_zero_is_a_bit_exact_null() {
        for rate in [44_100.0, 48_000.0] {
            let mut x = tone(220.0 * libm::pow(2.0, 30.0 / 1200.0), 0.8, rate);
            x.extend(noise(0.2, rate, 3));
            let orig = x.clone();
            let p = Params { strength: 0.0, natural: 0.0, chords: false };
            let fr = analyse(&x, rate);
            let ns = notes(&fr, rate, &p, &[], &[]);
            let sh = shifts(&fr, &ns, rate, &p);
            let mut ch: [&mut [f32]; 1] = [&mut x[..]];
            render(&mut ch, &fr, &sh, rate);
            assert_eq!(x, orig);
        }
    }

    #[test]
    fn a_planted_14_cent_drift_is_corrected_and_unvoiced_stretches_never_move() {
        for rate in [44_100.0, 48_000.0] {
            let sharp = 220.0 * libm::pow(2.0, 14.0 / 1200.0);
            let flat = 329.627_556_9 * libm::pow(2.0, -20.0 / 1200.0);
            let mut x = tone(sharp, 1.0, rate);
            let gap = x.len();
            x.extend(noise(0.4, rate, 7));
            let after = x.len();
            x.extend(tone(flat, 0.8, rate));
            let fr = analyse(&x, rate);
            let ns = notes(&fr, rate, &P, &[], &[]);
            assert_eq!(ns.len(), 2, "notes {ns:?}");
            assert!((ns[0].pitch - 5714.0).abs() < 1.0, "first note at {}", ns[0].pitch);
            assert_eq!(ns[0].target, 5700.0);
            assert_eq!(ns[1].target, 6400.0);
            let sh = shifts(&fr, &ns, rate, &P);
            let orig = x.clone();
            {
                let mut ch: [&mut [f32]; 1] = [&mut x[..]];
                render(&mut ch, &fr, &sh, rate);
            }
            // Re-analysed, both notes sit on their targets within 3 cents.
            let fr2 = analyse(&x, rate);
            let ns2 = notes(&fr2, rate, &P, &[], &[]);
            assert_eq!(ns2.len(), 2);
            assert!((ns2[0].pitch - 5700.0).abs() < 3.0, "corrected to {}", ns2[0].pitch);
            assert!((ns2[1].pitch - 6400.0).abs() < 3.0, "corrected to {}", ns2[1].pitch);
            // The unvoiced stretch is the same bits, away from the fades at its edges.
            let m = (0.05 * rate) as usize;
            assert_eq!(&x[gap + m..after - m], &orig[gap + m..after - m]);
        }
    }

    #[test]
    fn vibrato_rides_on_top_and_natural_feel_keeps_drift() {
        // A note at +30 cents with a 6 Hz, ±40 cent vibrato: the average moves, the vibrato stays.
        let rate = RATE;
        let n = (1.2 * rate) as usize;
        let mut ph = 0.0;
        let x: Vec<f32> = (0..n).map(|i| {
            let c = 30.0 + 40.0 * libm::sin(2.0 * core::f64::consts::PI * 6.0 * i as f64 / rate);
            ph += 2.0 * core::f64::consts::PI * 220.0 * libm::pow(2.0, c / 1200.0) / rate;
            let mut s = 0.0;
            for k in 1..=8 {
                s += libm::sin(ph * k as f64) / k as f64;
            }
            (0.2 * s) as f32
        }).collect();
        let fr = analyse(&x, rate);
        let ns = notes(&fr, rate, &P, &[], &[]);
        assert_eq!(ns.len(), 1, "notes {ns:?}");
        assert!((ns[0].pitch - 5730.0).abs() < 4.0, "note at {}", ns[0].pitch);
        let sh = shifts(&fr, &ns, rate, &P);
        let mut y = x.clone();
        {
            let mut ch: [&mut [f32]; 1] = [&mut y[..]];
            render(&mut ch, &fr, &sh, rate);
        }
        let fr2 = analyse(&y, rate);
        let mid = fr2.len() / 4..3 * fr2.len() / 4;
        let raws: Vec<f64> = fr2[mid.clone()].iter().filter(|f| f.voiced).map(|f| f.raw).collect();
        let mean = raws.iter().sum::<f64>() / raws.len() as f64;
        let (lo, hi) = raws.iter().fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(*v), b.max(*v)));
        assert!((mean - 5700.0).abs() < 5.0, "average {mean}");
        assert!(hi - lo > 60.0, "vibrato kept: {} cents peak to peak", hi - lo);
        // Strength 0 leaves the pitch alone; a manual "leave" does too.
        assert!(shifts(&fr, &ns, rate, &Params { strength: 0.0, ..P }).iter().all(|v| *v == 0.0));
        let left = notes(&fr, rate, &P, &[], &[Manual { at: ns[0].start + 10, cents: None }]);
        assert_eq!(left[0].source, Source::Left);
        assert!(shifts(&fr, &left, rate, &P).iter().all(|v| *v == 0.0));
    }

    #[test]
    fn chords_and_manual_targets_take_priority_and_renders_repeat() {
        let rate = RATE;
        // 230 Hz sits between A#3 (5800) and B3 (5900)… at 5777: 12TET says A#3.
        let x = tone(230.0, 0.6, rate);
        let fr = analyse(&x, rate);
        let tet = notes(&fr, rate, &P, &[], &[]);
        assert_eq!(tet[0].target, 5800.0);
        // A chord lane allowing only A (bit 9) and C# (bit 1): the nearest is A3 (5700).
        let chord = [ChordSpan { from: 0, to: x.len(), mask: (1 << 9) | (1 << 1) }];
        let ch = notes(&fr, rate, &Params { chords: true, ..P }, &chord, &[]);
        assert_eq!((ch[0].target, ch[0].source), (5700.0, Source::Chord));
        let man = notes(&fr, rate, &Params { chords: true, ..P }, &chord, &[Manual { at: tet[0].start, cents: Some(5750.0) }]);
        assert_eq!((man[0].target, man[0].source), (5750.0, Source::Manual));
        let sh = shifts(&fr, &man, rate, &P);
        let (mut a, mut b) = (x.clone(), x.clone());
        render(&mut [&mut a[..]], &fr, &sh, rate);
        render(&mut [&mut b[..]], &fr, &sh, rate);
        assert_eq!(a, b);
    }
}
