//! A MIDI part as the engine reads it: what kind of line it is, and its notes in session samples.
use modules::pitch_guide::{Glide, Note};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Mono,
    Poly,
    Chords,
    Percussion,
}

/// What a percussion hit sounds like: where its energy sits.
pub const KICK: u8 = 0;
pub const SNARE: u8 = 1;
pub const TOM: u8 = 2;
pub const HAT: u8 = 3;
pub const CYMBAL: u8 = 4;

#[derive(Clone, Copy, Debug)]
pub struct PNote {
    pub start: f64,
    pub len: f64,
    /// MIDI cents: key × 100, plus the fine pitch.
    pub cents: f64,
    pub vel: f64,
    pub class: u8,
    pub glide: Option<Glide>,
}

#[derive(Clone, Debug)]
pub struct Part {
    pub kind: Kind,
    /// In time order.
    pub notes: Vec<PNote>,
}

/// Values a note takes in `Part::read`'s list.
pub const NOTE_VALUES: usize = 12;

/// The band a class is listened for in, Hz.
pub fn band_of(class: u8) -> (f64, f64) {
    match class {
        KICK => (30.0, 150.0),
        SNARE => (200.0, 4_000.0),
        TOM => (70.0, 500.0),
        HAT => (5_000.0, 16_000.0),
        _ => (1_500.0, 16_000.0),
    }
}

impl Part {
    /// The kind, then for each note: start, length, cents, velocity, class, has glide, the glide's
    /// offset, length, x1, y1, x2, y2.
    pub fn read(v: &[f64]) -> Option<Part> {
        let kind = match *v.first()? as i64 {
            0 => Kind::Mono,
            1 => Kind::Poly,
            2 => Kind::Chords,
            3 => Kind::Percussion,
            _ => return None,
        };
        if v.iter().any(|x| !x.is_finite()) || (v.len() - 1) % NOTE_VALUES != 0 {
            return None;
        }
        let mut notes: Vec<PNote> = v[1..]
            .chunks_exact(NOTE_VALUES)
            .filter(|q| q[1] > 0.0)
            .map(|q| PNote {
                start: q[0],
                len: q[1],
                cents: q[2],
                vel: q[3],
                class: q[4] as u8,
                glide: (q[5] != 0.0).then_some(Glide { off: q[6], len: q[7], x1: q[8], y1: q[9], x2: q[10], y2: q[11] }),
            })
            .collect();
        notes.sort_by(|a, b| a.start.total_cmp(&b.start).then(a.cents.total_cmp(&b.cents)));
        Some(Part { kind, notes })
    }

    /// The part as somebody played it: every note where it was heard, `late` samples after its place,
    /// and one that was not heard as late as its neighbours, or as `groove` says where there are none.
    /// What follows the notes then asks for the right one at every moment. A note that led into the
    /// next still does.
    pub fn played(&self, late: &[f64], groove: &[(f64, f64)], rate: f64) -> Part {
        let ms = rate / 1000.0;
        let own: Vec<(f64, f64)> = self.notes.iter().zip(late).filter(|(_, l)| l.is_finite()).map(|(n, l)| (n.start, *l)).collect();
        // Far from all its neighbours, another note's start was read.
        let sure: Vec<(f64, f64)> = own
            .iter()
            .enumerate()
            .filter(|(i, p)| {
                let mut near: Vec<f64> = own[i.saturating_sub(2)..(i + 3).min(own.len())].iter().map(|q| q.1).collect();
                libm::fabs(p.1 - crate::quantile(&mut near, 0.5, 0.0)) <= 40.0 * ms
            })
            .map(|(_, p)| *p)
            .collect();
        let curve = if sure.is_empty() { groove } else { &sure[..] };
        let least = 10.0 * ms;
        let mut at: Vec<f64> = self.notes.iter().map(|n| n.start + crate::chain::groove_at(curve, n.start)).collect();
        for i in 1..at.len() {
            // In their order still; notes struck together stay together.
            let room = if self.notes[i].start - self.notes[i - 1].start < least { 0.0 } else { least };
            at[i] = at[i].max(at[i - 1] + room);
        }
        let mut notes = self.notes.clone();
        for i in 0..notes.len() {
            let n = self.notes[i];
            let end = n.start + n.len;
            let next = (i + 1..notes.len()).take_while(|j| self.notes[*j].start < end + 20.0 * ms).find(|j| self.notes[*j].start > end - 20.0 * ms);
            let mut to = match next {
                Some(j) => at[j] + end - self.notes[j].start,
                None => at[i] + n.len,
            };
            if self.kind == Kind::Mono && i + 1 < at.len() && self.notes[i + 1].start >= end {
                to = to.min(at[i + 1]);
            }
            notes[i].start = at[i];
            notes[i].len = (to - at[i]).max(least);
        }
        Part { kind: self.kind, notes }
    }

    /// The notes as the Pitch guide reads them, `shift` samples later and `octaves` up.
    pub fn melody(&self, shift: f64, octaves: i32) -> Vec<Note> {
        self.notes.iter().map(|n| Note { start: n.start + shift, len: n.len, cents: n.cents + 1200.0 * octaves as f64, glide: n.glide, trim: 0.0 }).collect()
    }

    pub fn end(&self) -> f64 {
        self.notes.iter().fold(0.0, |m, n| m.max(n.start + n.len))
    }

    pub fn lowest_hz(&self) -> f64 {
        let c = self.notes.iter().fold(f64::INFINITY, |m, n| m.min(n.cents));
        if c.is_finite() { hz(c) } else { 20.0 }
    }

    /// Runs of notes with a rest of at least `rest` samples before each: the first and one past the
    /// last note of each.
    pub fn phrases(&self, rest: f64) -> Vec<(usize, usize)> {
        let mut out = Vec::new();
        let (mut a, mut end) = (0, f64::NEG_INFINITY);
        for (i, n) in self.notes.iter().enumerate() {
            if i > a && n.start - end >= rest {
                out.push((a, i));
                a = i;
            }
            end = end.max(n.start + n.len);
        }
        if a < self.notes.len() {
            out.push((a, self.notes.len()));
        }
        out
    }
}

pub fn hz(cents: f64) -> f64 {
    440.0 * libm::exp2((cents - 6900.0) / 1200.0)
}
