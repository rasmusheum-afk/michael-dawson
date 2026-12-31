//! The chain every recording runs through, in the owner's order: cut below the lowest note, let the
//! highs down where they end at a wall, take the noise out, correct the pitch, move each phrase into time, ride the level, shape the
//! spectrum toward the category's master lead, line up its phase with it. Each step gets and
//! gives a file as long as the song, and the file is brought to one loudness between steps.
use crate::detail::Read;
use crate::fft::Spectra;
use crate::limit::level;
use crate::part::{Kind, Part};
use dsp_core::biquad::{Coeffs, Kind as Filter, Params as Band, Shape, State};
use modules::{fitted, noise, pitch_guide};

/// The recording laid out on the song: sample 0 is the song's start.
pub fn place(x: &[f32], offset: f64, len: usize, rate: f64) -> Vec<f32> {
    let mut out = vec![0f32; len];
    let at = libm::round(offset) as i64;
    for (i, v) in x.iter().enumerate() {
        let j = at + i as i64;
        if j >= 0 && (j as usize) < len {
            out[j as usize] = *v;
        }
    }
    let (a, b) = (at.clamp(0, len as i64) as usize, (at + x.len() as i64).clamp(0, len as i64) as usize);
    if a < b {
        edges(&mut out[a..b], rate, true, true);
    }
    out
}

/// A recording cut off in the middle of a sound clicks where it ends and where it begins: 1 ms in,
/// short enough for a hit cut tight, and 5 ms out.
fn edges(x: &mut [f32], rate: f64, first: bool, last: bool) {
    let n = x.len();
    let (i, o) = ((libm::round(0.001 * rate) as usize).min(n / 2), (libm::round(0.005 * rate) as usize).min(n / 2));
    if first {
        for k in 0..i {
            x[k] = (x[k] as f64 * k as f64 / i as f64) as f32;
        }
    }
    if last {
        for k in 0..o {
            x[n - 1 - k] = (x[n - 1 - k] as f64 * k as f64 / o as f64) as f32;
        }
    }
}

/// 24 dB an octave below `hz` (a fourth-order Butterworth).
pub fn low_cut(x: &mut [f32], rate: f64, hz: f64) {
    for q in [0.541_196_100_146_197, 1.306_562_964_876_376] {
        let c = Coeffs::new(Band { kind: Filter::HighPass, freq: hz.clamp(5.0, 0.4 * rate), q, gain_db: 0.0 }, rate);
        State::default().process(&c, x);
    }
}

/// A slope before the wall where a file's highs end: three high shelves that only cut, one after the
/// other. Half an octave under `wall` they take 1 to 5 dB, at it about two thirds of `depth`, and all
/// of it above, so that what is summed has no edge there.
pub fn roll_off(x: &mut [f32], rate: f64, wall: f64, depth: f64) {
    for c in slope(rate, wall, depth) {
        State::default().process(&c, x);
    }
}
fn slope(rate: f64, wall: f64, depth: f64) -> [Coeffs; 3] {
    [0.86, 0.94, 1.0].map(|k| Coeffs::new(Band { kind: Filter::HighShelf, freq: (k * wall).clamp(200.0, 0.47 * rate), q: 0.75, gain_db: -depth / 3.0 }, rate))
}

/// Stretches of the song where only the noise floor is likely to be heard: the part rests, and the
/// file is near its quietest. Up to six, the quietest first; none in digital silence.
pub fn noise_only(x: &[f32], rate: f64, part: &Part, offset: f64, len: usize) -> Vec<(usize, usize)> {
    let hop = libm::round(0.05 * rate) as usize;
    let (a, b) = (offset.max(0.0) as usize, ((offset + len as f64).max(0.0) as usize).min(x.len()));
    let frames: Vec<f64> = (0..x.len() / hop)
        .map(|f| {
            let s = &x[f * hop..(f + 1) * hop];
            let dead = f * hop < a || (f + 1) * hop > b || s.iter().filter(|v| **v == 0.0).count() > hop / 2;
            if dead { f64::NAN } else { crate::db(s.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>() / hop as f64) }
        })
        .collect();
    let mut resting = vec![true; frames.len()];
    for n in &part.notes {
        let i = ((n.start - 0.08 * rate) / hop as f64).max(0.0) as usize;
        let j = ((n.start + n.len + 0.25 * rate) / hop as f64) as usize + 1;
        for v in resting.iter_mut().take(j).skip(i) {
            *v = false;
        }
    }
    let mut lv: Vec<f64> = frames.iter().copied().filter(|v| v.is_finite()).collect();
    let quiet = crate::quantile(&mut lv, 0.03, -200.0) + 8.0;
    let loud = crate::quantile(&mut lv, 0.9, -200.0);
    let limit = quiet.min(loud - 15.0);
    let mut runs: Vec<(usize, usize, f64)> = Vec::new();
    let mut f = 0;
    while f < frames.len() {
        let mut g = f;
        let mut s = 0.0;
        while g < frames.len() && resting[g] && frames[g] <= limit {
            s += frames[g];
            g += 1;
        }
        // At least a quarter of a second, or it says nothing about low noise.
        if g - f >= 5 {
            runs.push((f * hop, g * hop, s / (g - f) as f64));
        }
        f = g.max(f + 1);
    }
    runs.sort_by(|a, b| a.2.total_cmp(&b.2));
    runs.truncate(6);
    runs.iter().map(|r| (r.0, r.1)).collect()
}

/// The Noise editor over the whole file. Returns the change inside the noise samples in dB, or
/// None where there was no noise to learn from.
pub fn denoise(x: &mut Vec<f32>, rate: f64, part: &Part, offset: f64, len: usize, reduction: f64) -> Option<f64> {
    let areas: Vec<noise::Area> = noise_only(x, rate, part, offset, len).iter().map(|&(a, b)| noise::Area { noise: true, from: a as f64, to: b as f64, low: 20.0, high: 0.5 * rate }).collect();
    if areas.is_empty() || reduction <= 0.0 {
        return None;
    }
    let mut out = vec![0f32; x.len()];
    let p = noise::Params { reduction_db: reduction, ..noise::Params::DEFAULT };
    let s = noise::render(x, None, rate, &areas, &p, &mut out, None, None)?;
    if !s.modelled {
        return None;
    }
    *x = out;
    Some(s.noise_db)
}

#[derive(Clone, Copy, Debug, Default)]
pub struct PitchDone {
    /// Mean distance from the notes before and after, cents.
    pub before: f64,
    pub after: f64,
    /// The largest shift in time, samples, and the deepest dip, dB.
    pub shift: f64,
    pub dip: f64,
}

/// Pitch: Michael Dawson's Pitch guide on a single line; on chords and polyphony, where no one
/// pitch can be followed, each note that is off is dipped by how far.
pub fn pitch(x: &mut [f32], rate: f64, part: &Part, octave: i32, reads: &[Read], mode: pitch_guide::Mode, intensity: f64, speed: f64) -> Option<PitchDone> {
    let mean = |v: &[f64]| {
        let v: Vec<f64> = v.iter().filter(|c| c.is_finite()).map(|c| libm::fabs(*c)).collect();
        if v.is_empty() { 0.0 } else { v.iter().sum::<f64>() / v.len() as f64 }
    };
    let p = pitch_guide::Params { mode, intensity, speed, ..pitch_guide::Params::default() };
    if part.kind == Kind::Mono {
        // The guide takes seven minutes at once: only where the recording is, and a longer one in
        // sections that meet in the part's rests, where nothing sounds that could break.
        let first = x.iter().position(|v| *v != 0.0)?;
        let last = x.iter().rposition(|v| *v != 0.0)? + 1;
        let (mut before, mut after) = (Vec::new(), Vec::new());
        let mut d = PitchDone::default();
        for (a, b) in sections(part, rate, first, last) {
            let one = Part { kind: part.kind, notes: part.notes.iter().filter(|n| n.start + n.len > a as f64 && n.start < b as f64).copied().collect() };
            if one.notes.is_empty() {
                continue;
            }
            let r = pitch_guide::render(&mut [&mut x[a..b]], rate, &one.melody(-(a as f64), octave), &p);
            before.extend(r.before);
            after.extend(r.after);
            d.shift = d.shift.max(r.max_shift);
            d.dip = d.dip.max(r.deepest);
        }
        return Some(PitchDone { before: mean(&before), after: mean(&after), ..d });
    }
    let off: Vec<f64> = reads.iter().map(|r| r.cents).collect();
    let step = libm::round(0.006 * rate) as usize;
    let mut dip = vec![0f64; x.len() / step + 2];
    let mut deepest = 0.0f64;
    for (n, c) in part.notes.iter().zip(&off) {
        if !c.is_finite() {
            continue;
        }
        let t = ((libm::fabs(*c) - p.ignore_cents) / (p.full_cents - p.ignore_cents)).clamp(0.0, 1.0);
        // A whole chord goes down with one sour note, so by a quarter of what a single line would.
        let d = 12.0 * intensity * t * t * (3.0 - 2.0 * t);
        deepest = deepest.max(d);
        for v in dip.iter_mut().take(((n.start + n.len) / step as f64) as usize + 1).skip((n.start / step as f64) as usize) {
            *v = v.max(d);
        }
    }
    ramp(&mut dip, 6);
    envelope(x, step, &dip, -1.0);
    let m = mean(&off);
    Some(PitchDone { before: m, after: m, shift: 0.0, dip: deepest })
}

/// `first..last` in pieces the Pitch guide takes, each cut in the middle of the widest rest of its
/// last three minutes; a part without a rest there is cut before a note.
fn sections(part: &Part, rate: f64, first: usize, last: usize) -> Vec<(usize, usize)> {
    let most = ((pitch_guide::MAX_SECONDS - 10.0) * rate) as usize;
    let mut out = Vec::new();
    let mut a = first;
    while last - a > most {
        let (lo, hi) = ((a + most) as f64 - 180.0 * rate, (a + most) as f64);
        let (mut end, mut wide, mut cut) = (0.0f64, f64::MIN, a + most);
        for n in &part.notes {
            let mid = 0.5 * (end.max(lo) + n.start.min(hi));
            if n.start > lo && end < hi && n.start - end >= wide {
                wide = n.start - end;
                cut = if wide > 0.0 { mid } else { n.start } as usize;
            }
            end = end.max(n.start + n.len);
        }
        if end < hi {
            cut = a + most;
        }
        let cut = cut.clamp(a + most / 4, a + most);
        out.push((a, cut));
        a = cut;
    }
    out.push((a, last));
    out
}

/// A running mean over `2 × half + 1` values, so that a curve has no corners.
fn ramp(v: &mut [f64], half: usize) {
    let was = v.to_vec();
    for i in 0..v.len() {
        let (a, b) = (i.saturating_sub(half), (i + half + 1).min(v.len()));
        v[i] = was[a..b].iter().sum::<f64>() / (b - a) as f64;
    }
}

fn envelope(x: &mut [f32], step: usize, db: &[f64], sign: f64) {
    for (i, v) in x.iter_mut().enumerate() {
        let (k, f) = (i / step, (i % step) as f64 / step as f64);
        let d = db[k.min(db.len() - 1)] * (1.0 - f) + db[(k + 1).min(db.len() - 1)] * f;
        if d > 1e-6 {
            *v = (*v as f64 * libm::pow(10.0, sign * d / 20.0)) as f32;
        }
    }
}

/// One stretch of the file and how far it moves: later when positive, whole samples.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Move {
    pub from: usize,
    pub by: i64,
}

/// Cut the file at each move's start and put each stretch in its new place. Where two then lie over
/// each other they cross over 5 ms; where a hole opens the earlier one has faded out.
pub fn shift(x: &[f32], moves: &[Move], rate: f64) -> Vec<f32> {
    if moves.iter().all(|m| m.by == 0) {
        return x.to_vec();
    }
    let n = x.len() as i64;
    let fade = libm::round(0.005 * rate) as i64;
    let mut out = vec![0f32; x.len()];
    for (k, m) in moves.iter().enumerate() {
        let (a, b) = (if k == 0 { 0 } else { m.from as i64 }, moves.get(k + 1).map_or(n, |q| q.from as i64));
        let same = |other: Option<&Move>| other.is_some_and(|o| o.by == m.by);
        // Neighbours that move alike stay joined, sample for sample.
        let (before, after) = (k > 0 && !same(k.checked_sub(1).and_then(|i| moves.get(i))), k + 1 < moves.len() && !same(moves.get(k + 1)));
        // The earlier stretch gives way where the later one now starts.
        let end = if after { b.min(moves[k + 1].from as i64 + moves[k + 1].by - m.by) } else { b };
        let (lo, hi) = (if before { a - fade } else { a }, end);
        for i in lo.max(0)..hi.min(n) {
            let j = i + m.by;
            if j < 0 || j >= n {
                continue;
            }
            let mut g = 1.0;
            if before && i < a {
                g = (i - lo) as f64 / fade as f64;
            }
            if after && i >= hi - fade {
                g *= (hi - i) as f64 / fade as f64;
            }
            out[j as usize] += (x[i as usize] as f64 * g) as f32;
        }
    }
    // Where the first stretch moved later or the last one earlier, the file now begins or ends
    // inside the song.
    let (by0, by1) = (moves[0].by, moves[moves.len() - 1].by);
    if by0 != 0 && by0 < n {
        edges(&mut out[by0.max(0) as usize..], rate, true, false);
    }
    if by1 < 0 && -by1 < n {
        edges(&mut out[..(n + by1) as usize], rate, false, true);
    }
    out
}

/// The quietest place to cut between two samples.
fn quietest(x: &[f32], a: f64, b: f64, rate: f64) -> usize {
    let w = libm::round(0.005 * rate) as usize;
    let (a, b) = (a.max(0.0) as usize, (b.max(0.0) as usize).min(x.len()));
    let (mut best, mut at) = (f64::MAX, b);
    let mut i = a;
    while i + w <= b {
        let e = x[i..i + w].iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>();
        // Ties go to the later place, nearest the next start.
        if e <= best {
            best = e;
            at = i + w / 2;
        }
        i += w;
    }
    at
}

/// How late the rhythm reference plays at a song sample: straight lines between its own hits.
pub fn groove_at(groove: &[(f64, f64)], t: f64) -> f64 {
    let i = groove.partition_point(|g| g.0 <= t);
    match (i.checked_sub(1).map(|k| groove[k]), groove.get(i)) {
        (None, None) => 0.0,
        (Some(a), None) => a.1,
        (None, Some(b)) => b.1,
        (Some(a), Some(b)) => a.1 + (b.1 - a.1) * (t - a.0) / (b.0 - a.0).max(1.0),
    }
}

/// Where each phrase (each hit, for percussion) should move so that it plays with the reference.
/// `most` is the furthest one moves, in ms.
pub fn quantize(x: &[f32], rate: f64, part: &Part, reads: &[Read], groove: &[(f64, f64)], strength: f64, most: f64) -> Vec<Move> {
    let ms = rate / 1000.0;
    let mut moves = vec![Move { from: 0, by: 0 }];
    let by = |late: f64| -(late * strength).clamp(-most * ms, most * ms);
    let quantized = |v: f64| if libm::fabs(v) < ms { 0 } else { libm::round(v) as i64 };
    if part.kind == Kind::Percussion {
        // Hits less than 45 ms apart move together.
        let mut hits: Vec<(f64, f64, f64)> = Vec::new();
        let mut order: Vec<usize> = (0..reads.len()).filter(|i| reads[*i].heard && reads[*i].late.is_finite()).collect();
        order.sort_by(|a, b| part.notes[*a].start.total_cmp(&part.notes[*b].start));
        for i in order {
            let (s, l) = (part.notes[i].start, reads[i].late);
            match hits.last_mut() {
                Some(h) if s - h.0 < 45.0 * ms => {
                    h.1 = h.1.min(s + l);
                    h.2 = 0.5 * (h.2 + l - groove_at(groove, s));
                }
                _ => hits.push((s, s + l, l - groove_at(groove, s))),
            }
        }
        for h in hits {
            let from = (h.1 - 4.0 * ms).max(0.0) as usize;
            if from > moves[moves.len() - 1].from + (20.0 * ms) as usize {
                moves.push(Move { from: from.min(x.len()), by: quantized(by(h.2)) });
            } else if moves.len() == 1 {
                moves[0].by = quantized(by(h.2));
            }
        }
        return moves;
    }
    let mut end = 0.0f64;
    for (a, b) in part.phrases(120.0 * ms) {
        let mut late: Vec<f64> = (a..b).filter(|i| reads[*i].heard && reads[*i].late.is_finite()).map(|i| reads[i].late - groove_at(groove, part.notes[i].start)).collect();
        let first = part.notes[a].start;
        if !late.is_empty() {
            let v = quantized(by(crate::quantile(&mut late, 0.5, 0.0)));
            let own = reads[a].late;
            let start = first + if own.is_finite() { own.min(0.0) } else { 0.0 } - 10.0 * ms;
            let cut = if moves.len() == 1 && end == 0.0 { 0 } else { quietest(x, end.min(start - 20.0 * ms), start, rate) };
            if cut == 0 {
                moves[0].by = v;
            } else if cut > moves[moves.len() - 1].from {
                moves.push(Move { from: cut, by: v });
            }
        }
        end = part.notes[a..b].iter().fold(end, |m, n| m.max(n.start + n.len));
    }
    moves
}

/// The Smart-rider (Michael Dawson's fitted one): the Leveler, then its dips. Returns the
/// deepest dip in dB.
pub fn ride(x: &mut [f32], rate: f64, strength: f64, depth: f64, threshold: f64) -> f64 {
    let Some(mut f) = fitted::Fit::new(x, None, rate, strength) else { return f64::NAN };
    while f.step() {}
    let shape: Vec<f32> = f
        .depth()
        .iter()
        .map(|d| {
            let v = *d as f64 * depth;
            if v >= threshold && v > 0.0 { v as f32 } else { 0.0 }
        })
        .collect();
    let grid = fitted::gain_grid(&shape, f.samples);
    let net = fitted::net_gain(&grid, &fitted::leveler(&f.loud, f.average, rate, strength), rate, &[]);
    let mut slot = fitted::Slot::new(1);
    slot.set(Some(std::rc::Rc::new(fitted::Table::new(rate, 0.0, &net))));
    slot.process(0, x, None);
    shape.iter().fold(0.0f64, |m, v| m.max(*v as f64))
}

// ---- Shaping toward the master lead ----

/// Upper edges of the critical bands (Bark), Hz.
pub const BARK: [f64; 25] = [20.0, 100.0, 200.0, 300.0, 400.0, 510.0, 630.0, 770.0, 920.0, 1080.0, 1270.0, 1480.0, 1720.0, 2000.0, 2320.0, 2700.0, 3150.0, 3700.0, 4400.0, 5300.0, 6400.0, 7700.0, 9500.0, 12000.0, 15500.0];
pub const BARKS: usize = 24;

/// A file's level in every Bark every 10 ms, dB, read through a 10 ms window, and each frame's sum.
pub struct Curve {
    pub level: Vec<[f32; BARKS]>,
    pub sum: Vec<f32>,
    /// The mean over the frames that sound, each brought to the same sum.
    pub mean: [f64; BARKS],
    pub loud: f64,
}

pub fn curve(x: &[f32], rate: f64) -> Curve {
    let hop = libm::round(0.01 * rate) as usize;
    let mut sp = Spectra::new(hop);
    let bin = rate / sp.size() as f64;
    let top = sp.size() / 2;
    let frames = x.len() / hop;
    let mut level = Vec::with_capacity(frames);
    let mut sum = Vec::with_capacity(frames);
    for f in 0..frames {
        let p = sp.at(x, (f * hop + hop / 2) as i64);
        let mut row = [0f32; BARKS];
        let mut all = 0.0;
        for b in 0..BARKS {
            // Each bin is spread evenly over its width, so narrow Barks share a bin.
            let (lo, hi) = (BARK[b] / bin, (BARK[b + 1] / bin).min(top as f64));
            let mut e = 0.0;
            let mut k = libm::floor(lo + 0.5) as usize;
            while (k as f64) - 0.5 < hi && k <= top {
                let w = ((k as f64 + 0.5).min(hi) - (k as f64 - 0.5).max(lo)).max(0.0);
                e += p[k] * w;
                k += 1;
            }
            all += e;
            row[b] = crate::db(e) as f32;
        }
        level.push(row);
        sum.push(crate::db(all) as f32);
    }
    let loud = crate::quantile(&mut sum.iter().map(|v| *v as f64).collect::<Vec<_>>(), 0.95, -200.0);
    let mut mean = [0.0; BARKS];
    let mut n = 0.0;
    for (r, s) in level.iter().zip(&sum) {
        if *s as f64 > loud - 30.0 && loud > -120.0 {
            n += 1.0;
            for b in 0..BARKS {
                mean[b] += (r[b] - s) as f64;
            }
        }
    }
    if n > 0.0 {
        mean.iter_mut().for_each(|m| *m /= n);
    }
    Curve { level, sum, mean, loud }
}

impl Curve {
    fn sounds(&self, f: usize) -> bool {
        self.loud > -120.0 && self.sum[f] as f64 > self.loud - 30.0
    }
}

/// How far a file's spread over the Barks lies from the lead's, frame by frame: the standard
/// deviation in dB over all Barks within 30 dB of the frame's sum, where both sound.
pub fn apart(a: &Curve, lead: &Curve) -> f64 {
    let (mut s, mut n) = (0.0, 0.0);
    for f in 0..a.level.len().min(lead.level.len()) {
        if !a.sounds(f) || !lead.sounds(f) {
            continue;
        }
        // The shape alone: a difference in level is not counted.
        let (mut m, mut q, mut k) = (0.0, 0.0, 0.0);
        for b in 0..BARKS {
            let (x, y) = ((a.level[f][b] - a.sum[f]) as f64, (lead.level[f][b] - lead.sum[f]) as f64);
            if x > -30.0 || y > -30.0 {
                let d = x.max(-45.0) - y.max(-45.0);
                m += d;
                q += d * d;
                k += 1.0;
            }
        }
        if k > 1.0 {
            s += q - m * m / k;
            n += k;
        }
    }
    if n > 0.0 { libm::sqrt(s / n) } else { 0.0 }
}

#[derive(Clone, Debug, Default)]
pub struct Shaped {
    pub before: f64,
    pub after: f64,
    /// Centre (Hz), Q and mean cut (dB) of each bell.
    pub bells: Vec<(f64, f64, f64)>,
}

/// A bell's share of its gain at `f`, from its analogue shape.
fn reach(f: f64, centre: f64, q: f64) -> f64 {
    let u = q * (f / centre - centre / f);
    1.0 / (1.0 + u * u)
}

/// Bells that only cut, 3 to `most` of them, follow the difference between the file and the master
/// lead over time. Their gains glide over `glide` ms and never pass `depth` dB, so nothing jumps.
pub fn toward(x: &mut [f32], rate: f64, lead: &Curve, most: usize, depth: f64, glide: f64) -> Shaped {
    let own = curve(x, rate);
    let before = apart(&own, lead);
    let frames = own.level.len();
    let mut out = Shaped { before, after: before, bells: Vec::new() };
    if lead.loud < -120.0 || own.loud < -120.0 || frames == 0 {
        return out;
    }
    // What stands out over the lead in every Bark, smoothed over time where the file sounds.
    let k = 1.0 - libm::exp(-10.0 / glide.max(20.0));
    let mut over = vec![[0f64; BARKS]; frames];
    let mut now = [0f64; BARKS];
    for b in 0..BARKS {
        now[b] = own.mean[b] - lead.mean[b];
    }
    let run = |now: &mut [f64; BARKS], f: usize| {
        if own.sounds(f) {
            let with = f < lead.level.len() && lead.sounds(f);
            for b in 0..BARKS {
                let want = if with { (lead.level[f][b] - lead.sum[f]) as f64 } else { lead.mean[b] };
                let have = (own.level[f][b] - own.sum[f]) as f64;
                let d = if have < -45.0 { 0.0 } else { (have - want.max(-50.0)).clamp(-24.0, 24.0) };
                now[b] += k * (d - now[b]);
            }
        }
    };
    // Forward, then back over the result: no lag either way.
    for f in 0..frames {
        run(&mut now, f);
        over[f] = now;
    }
    for f in (0..frames.saturating_sub(1)).rev() {
        for b in 0..BARKS {
            over[f][b] = over[f + 1][b] + k * (over[f][b] - over[f + 1][b]);
        }
    }
    // Bells only cut, so what the file lacks is reached by lowering the rest: the zero is set where
    // the file falls furthest short in the Barks that matter, a quarter of the way up, and never
    // more than half the depth away.
    let mut short: Vec<f64> = (0..BARKS).filter(|b| lead.mean[*b] > -34.0).map(|b| (own.mean[b] - lead.mean[b]).clamp(-24.0, 24.0)).collect();
    let zero = crate::quantile(&mut short, 0.25, 0.0).clamp(-0.6 * depth, 0.0);
    for row in over.iter_mut() {
        for (b, v) in row.iter_mut().enumerate() {
            *v = if lead.mean[b] > -36.0 || own.mean[b] > -36.0 { *v - zero } else { 0.0 };
        }
    }
    let centre = |b: usize| libm::sqrt(BARK[b].max(40.0) * BARK[b + 1]);
    // Where the bells go: each time the Bark that stands out most once the ones before are counted.
    let mut left = [0f64; BARKS];
    let mut n = 0.0;
    for f in (0..frames).filter(|f| own.sounds(*f)) {
        n += 1.0;
        for b in 0..BARKS {
            left[b] += over[f][b].max(0.0);
        }
    }
    left.iter_mut().for_each(|v| *v /= f64::max(n, 1.0));
    let mut spots: Vec<(f64, f64, usize)> = Vec::new();
    while spots.len() < most.clamp(3, 10) {
        let b = (0..BARKS).filter(|b| centre(*b) < 0.42 * rate && !spots.iter().any(|s| s.2 == *b)).fold(None, |m: Option<usize>, b| if m.map_or(true, |m| left[b] > left[m]) { Some(b) } else { m });
        let Some(b) = b else { break };
        if left[b] < 1.0 && spots.len() >= 3 {
            break;
        }
        let c = centre(b);
        // Wide where the neighbours stand out too, else medium.
        let near = 0.5 * (left[b.saturating_sub(1)] + left[(b + 1).min(BARKS - 1)]);
        let q = if near > 0.6 * left[b] { 0.9 } else { 1.8 };
        let g = left[b];
        for (i, v) in left.iter_mut().enumerate() {
            *v -= g * reach(centre(i), c, q);
        }
        spots.push((c, q, b));
    }
    // The gains frame by frame: solved one after the other so that bells that overlap do not cut twice.
    let mut gains = vec![vec![0f64; frames]; spots.len()];
    for f in 0..frames {
        for _ in 0..3 {
            for i in 0..spots.len() {
                let others: f64 = (0..spots.len()).filter(|j| *j != i).map(|j| gains[j][f] * reach(spots[i].0, spots[j].0, spots[j].1)).sum();
                gains[i][f] = (over[f][spots[i].2] - others).clamp(0.0, depth);
            }
        }
    }
    let hop = libm::round(0.01 * rate) as usize;
    let block = 32;
    for (i, (c, q, _)) in spots.iter().enumerate() {
        ramp(&mut gains[i], 3);
        let shape = Shape::new(Filter::Peaking, *c, *q, rate);
        let mut st = State::default();
        let len = x.len();
        let mut at = 0;
        while at < len {
            let u = at as f64 / hop as f64 - 0.5;
            let a = (u.max(0.0) as usize).min(frames - 1);
            let g = gains[i][a] + (gains[i][(a + 1).min(frames - 1)] - gains[i][a]) * (u - a as f64).clamp(0.0, 1.0);
            st.process(&shape.coeffs(-g), &mut x[at..(at + block).min(len)]);
            at += block;
        }
        let mean = (0..frames).filter(|f| own.sounds(*f)).map(|f| gains[i][f]).sum::<f64>() / f64::max(n, 1.0);
        out.bells.push((*c, *q, mean));
    }
    out.after = apart(&curve(x, rate), lead);
    out
}

/// How far each phrase moves, at most `most` ms, so that its waves line up with the lead's: the lag
/// at which the two, between 80 and 2500 Hz, agree best.
pub fn phase(x: &[f32], lead: &[f32], rate: f64, part: &Part, most: f64) -> (Vec<Move>, f64) {
    let ms = rate / 1000.0;
    let band = |s: &[f32]| {
        let mut y = s.to_vec();
        for (kind, f) in [(Filter::HighPass, 80.0), (Filter::LowPass, 2_500.0)] {
            State::default().process(&Coeffs::new(Band { kind, freq: f, q: 0.707, gain_db: 0.0 }, rate), &mut y);
        }
        y
    };
    let (a, b) = (band(x), band(lead));
    let reach = libm::floor(most * ms) as i64;
    // Every other sample is enough to find the peak; it is then checked sample by sample.
    let agree = |from: usize, to: usize, lag: i64, by: usize| {
        let (mut c, mut i) = (0.0, from);
        while i < to {
            let j = i as i64 + lag;
            if j >= 0 && (j as usize) < b.len() {
                c += a[i] as f64 * b[j as usize] as f64;
            }
            i += by;
        }
        c * by as f64
    };
    let mut moves = vec![Move { from: 0, by: 0 }];
    let (mut end, mut gained, mut n) = (0.0f64, 0.0, 0.0);
    let rest = if part.kind == Kind::Percussion { 60.0 } else { 120.0 };
    for (i, j) in part.phrases(rest * ms) {
        let first = part.notes[i].start;
        let last = part.notes[i..j].iter().fold(first, |m, n| m.max(n.start + n.len));
        let (from, to) = ((first - 10.0 * ms).max(0.0) as usize, (last.max(first + 80.0 * ms) as usize).min(x.len()));
        if from >= to {
            continue;
        }
        let e = |s: &[f32]| s[from..to.min(s.len())].iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>();
        let norm = libm::sqrt(e(&a) * e(&b));
        let mut v = 0;
        if norm > 1e-9 {
            // Long phrases are read at up to 6 s of their samples.
            let by = ((to - from) / (6.0 * rate) as usize + 1) * 2 + 1;
            let score = |lag: i64, by: usize| agree(from, to, lag, by) * (1.0 - 0.05 * libm::fabs(lag as f64) / reach.max(1) as f64);
            let (mut best, mut top) = (0i64, score(0, by));
            let still = top;
            let mut lag = -reach;
            while lag <= reach {
                let s = score(lag, by);
                if s > top {
                    top = s;
                    best = lag;
                }
                lag += 2;
            }
            for lag in best - 1..=best + 1 {
                if lag.abs() <= reach {
                    let s = score(lag, by);
                    if s > top {
                        top = s;
                        best = lag;
                    }
                }
            }
            if top > still + 0.01 * norm {
                v = best;
                gained += (top - still) / norm;
            }
            n += 1.0;
        }
        let cut = if end == 0.0 { 0 } else { quietest(x, end.min(first - 30.0 * ms), first - 8.0 * ms, rate) };
        if cut == 0 {
            moves[0].by = v;
        } else if cut > moves[moves.len() - 1].from {
            moves.push(Move { from: cut, by: v });
        }
        end = last;
    }
    (moves, if n > 0.0 { gained / n } else { 0.0 })
}

// ---- The two halves of the chain ----

/// What a recording is treated with. `None` leaves a step out.
#[derive(Clone, Debug)]
pub struct First {
    pub low_cut: Option<f64>,
    /// Where this file's highs end at a wall (Hz), and how far they are let down to it (dB).
    pub top: Option<(f64, f64)>,
    pub noise: Option<f64>,
    pub pitch: Option<(pitch_guide::Mode, f64, f64)>,
    /// Strength and the most a phrase moves, ms.
    pub quantize: Option<(f64, f64)>,
    /// The Leveler, Depth and Threshold.
    pub ride: Option<(f64, f64, f64)>,
}

#[derive(Clone, Copy, Debug)]
pub struct Second {
    /// The most bells, the deepest cut (dB) and the glide (ms).
    pub shape: Option<(usize, f64, f64)>,
    /// The furthest a phrase moves, ms.
    pub phase: Option<f64>,
}

/// What each step did, for Chain's readouts; NaN where a step did not run.
#[derive(Clone, Copy, Debug)]
pub struct FirstDone {
    pub noise: f64,
    pub pitch: PitchDone,
    /// Phrases moved, and the furthest, ms.
    pub moved: f64,
    pub furthest: f64,
    pub dip: f64,
    pub limited: f64,
}

/// Steps one to six, on a recording placed at `offset`: what a lead is comped from, too.
pub fn first(x: &[f32], rate: f64, len: usize, part: &Part, offset: f64, octave: i32, reads: &[Read], groove: &[(f64, f64)], s: &First) -> (Vec<f32>, FirstDone) {
    let mut y = place(x, offset, len, rate);
    // Until the file is moved it keeps its own time, so the notes are taken from where it plays them.
    let late: Vec<f64> = reads.iter().map(|r| if r.heard { r.late } else { f64::NAN }).collect();
    let own = part.played(&late, groove, rate);
    let mut d = FirstDone { noise: f64::NAN, pitch: PitchDone { before: f64::NAN, after: f64::NAN, shift: f64::NAN, dip: f64::NAN }, moved: f64::NAN, furthest: f64::NAN, dip: f64::NAN, limited: 0.0 };
    let mut even = |y: &mut Vec<f32>| {
        let (_, m) = level(y, rate);
        d.limited = f64::max(d.limited, m);
    };
    if let Some(hz) = s.low_cut {
        low_cut(&mut y, rate, hz);
    }
    if let Some((wall, depth)) = s.top {
        roll_off(&mut y, rate, wall, depth);
    }
    even(&mut y);
    if let Some(r) = s.noise {
        d.noise = denoise(&mut y, rate, &own, offset, x.len(), r).unwrap_or(f64::NAN);
        even(&mut y);
    }
    if let (Some((mode, intensity, speed)), true) = (s.pitch, part.kind != Kind::Percussion) {
        if let Some(p) = pitch(&mut y, rate, &own, octave, reads, mode, intensity, speed) {
            d.pitch = p;
        }
        even(&mut y);
    }
    if let Some((strength, most)) = s.quantize {
        // Pitch may have moved a phrase, so the starts are read again as they are now. It moves them
        // little: what is not found, or found far from where it was, is still where it was.
        let near = |n: f64, was: f64| if libm::fabs(n - was) < 0.02 * rate { n } else { was };
        let now: Vec<Read> = if d.pitch.shift > 0.0 { reads.iter().zip(crate::detail::starts(&y, rate, part, octave)).map(|(r, n)| Read { late: near(n.late, r.late), ..*r }).collect() } else { reads.to_vec() };
        let m = quantize(&y, rate, part, &now, groove, strength, most);
        y = shift(&y, &m, rate);
        d.moved = m.iter().filter(|m| m.by != 0).count() as f64;
        d.furthest = m.iter().fold(0.0f64, |a, m| a.max(m.by.abs() as f64)) / rate * 1000.0;
        even(&mut y);
    }
    if let (Some((a, b, c)), Kind::Mono) = (s.ride, part.kind) {
        d.dip = ride(&mut y, rate, a, b, c);
        even(&mut y);
    }
    (y, d)
}

/// Steps seven and eight, toward the category's master lead.
pub fn second(x: &[f32], rate: f64, part: &Part, lead: &[f32], heard: &Curve, s: &Second) -> (Vec<f32>, Shaped, f64) {
    let mut y = x.to_vec();
    let mut shaped = Shaped { before: f64::NAN, after: f64::NAN, bells: Vec::new() };
    if let Some((most, depth, glide)) = s.shape {
        shaped = toward(&mut y, rate, heard, most, depth, glide);
        level(&mut y, rate);
    }
    let mut furthest = f64::NAN;
    if let Some(most) = s.phase {
        let (m, _) = phase(&y, lead, rate, part, most);
        y = shift(&y, &m, rate);
        furthest = m.iter().fold(0.0f64, |a, m| a.max(m.by.abs() as f64)) / rate * 1000.0;
        level(&mut y, rate);
    }
    (y, shaped, furthest)
}

/// K-weighted mean squares of every whole 100 ms of a file: what the loudness of any stretch of it
/// is read from.
pub fn k_powers(x: &[f32], rate: f64) -> Vec<f64> {
    let c = dsp_core::loudness::k_filters(rate);
    let mut k = dsp_core::loudness::KState::default();
    let hop = libm::round(0.1 * rate) as usize;
    x.chunks(hop).map(|b| b.iter().map(|v| { let y = k.step(&c, *v as f64); y * y }).sum::<f64>() / hop as f64).collect()
}

/// Takes are brought at most this far toward the loudness all stretches share, in dB.
pub const MATCH_MOST: f64 = 9.0;

/// The gain, in dB, that brings a take between two samples to the working loudness, so that every
/// take there is as loud as every other and as what comes before and after. Loudness is short-term:
/// 400 ms every 100 ms, without the rests (10 LU under the mean, −70 LUFS). `zoneGain` in
/// packages/ledley says the same for listening.
pub fn match_gain(powers: &[f64], from: f64, to: f64, rate: f64) -> f64 {
    let hop = libm::round(0.1 * rate);
    let mut a = libm::ceil(from / hop).max(0.0) as usize;
    let mut b = libm::floor(to / hop).max(0.0) as usize;
    if b <= a {
        // Too short for a whole block: the one its middle lies in overlaps it most.
        a = libm::floor((from + to) / 2.0 / hop).max(0.0) as usize;
        b = a + 1;
    }
    let (a, b) = (a.min(powers.len()), b.min(powers.len()));
    let p = &powers[a..b];
    if p.is_empty() {
        return 0.0;
    }
    let w = p.len().min(4);
    let blocks: Vec<f64> = p.windows(w).map(|v| v.iter().sum::<f64>() / w as f64).collect();
    let over = |least: f64| {
        let (mut s, mut n) = (0.0, 0.0);
        for b in blocks.iter().filter(|b| **b > least) {
            s += b;
            n += 1.0;
        }
        if n > 0.0 { s / n } else { 0.0 }
    };
    let m = over(0.1 * over(1.1724e-7));
    if m > 1.1724e-7 { (crate::limit::WORKING_LUFS - dsp_core::loudness::lufs(m)).clamp(-MATCH_MOST, MATCH_MOST) } else { 0.0 }
}

/// How a stretch of a lead is laid: samples from `from` to `to`, `gain` in dB, and the crossfades at
/// its two ends, each centred on the line it lies on.
pub struct Piece {
    pub from: usize,
    pub to: usize,
    pub gain: f64,
    pub fade_in: f64,
    pub fade_out: f64,
    /// How much further into the file it is read: a take a Magic crossfade slid into phase.
    pub read: i64,
}

/// One stretch of a lead put together from several files. Two takes of one passage are lined up and
/// alike, so they cross over evenly in level (a straight fade). The files are as long as the song.
pub fn splice(out: &mut [f32], file: &[f32], p: &Piece) {
    let n = out.len().min(file.len()) as i64;
    let (a, b) = (p.from as i64, p.to as i64);
    let half = |len: f64| (libm::round(len / 2.0) as i64).max(1);
    let (hi_a, hi_b) = (half(p.fade_in), half(p.fade_out));
    let (lo, hi) = (if a <= 0 { 0 } else { a - hi_a }, if b >= n { n } else { b + hi_b });
    let g = libm::pow(10.0, p.gain / 20.0);
    for i in lo.max(0)..hi.min(n) {
        let up = if a <= 0 { 1.0 } else { ((i - lo) as f64 + 0.5) / (2 * hi_a) as f64 };
        let down = if b >= n { 1.0 } else { ((hi - i) as f64 - 0.5) / (2 * hi_b) as f64 };
        let j = i + p.read;
        if j >= 0 && (j as usize) < file.len() {
            out[i as usize] += (file[j as usize] as f64 * g * up.min(1.0) * down.min(1.0)) as f32;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::detail::read;
    use crate::matching::Found;
    use crate::synth::*;
    use pitch_guide::Mode;

    const ALL: First = First { low_cut: Some(80.0), top: None, noise: Some(18.0), pitch: Some((Mode::Wow, 0.7, 0.7)), quantize: Some((1.0, 120.0)), ride: Some((0.68, 1.0, 1.0)) };

    fn found(p: &Part, x: &[f32], from: f64) -> (f64, Vec<Read>) {
        read(x, RATE, p, &Found { offset: from * RATE, likeness: 1.0, octave: 0, rival: 0.0 })
    }
    fn spread(r: &[Read], groove: &[(f64, f64)], p: &Part) -> f64 {
        let v: Vec<f64> = r.iter().zip(&p.notes).filter(|(r, _)| r.heard && r.late.is_finite()).map(|(r, n)| (r.late - groove_at(groove, n.start)) / 48.0).collect();
        libm::sqrt(v.iter().map(|x| x * x).sum::<f64>() / v.len() as f64)
    }

    #[test]
    fn a_wall_is_met_by_a_slope() {
        for wall in [8_000.0, 11_025.0, 16_000.0, 18_900.0] {
            let s = slope(RATE, wall, 24.0);
            let at = |k: f64| s.iter().map(|c| 20.0 * c.magnitude(k * wall, RATE).log10()).sum::<f64>();
            let v: Vec<f64> = (1..=100).map(|i| at(i as f64 / 100.0)).collect();
            eprintln!("{wall}: {:.1} {:.1} {:.1} {:.1}", v[49], v[69], v[84], v[99]);
            // It only falls, and only ever cuts.
            assert!(v.windows(2).all(|w| w[1] <= w[0] + 0.05) && v.iter().all(|d| *d < 0.1));
            assert!(v[49] > -1.5 && v[69] > -5.5 && v[84] < -4.0 && (-21.0..-13.0).contains(&v[99]));
        }
        // In the running filter: nothing is touched an octave below, and the edge itself is far lower.
        let mut r = dsp_core::signal::Rng::new(4);
        let noise: Vec<f32> = (0..96_000).map(|_| 0.2 * r.next_f64() as f32).collect();
        let x = crate::resample::resample(&crate::resample::resample(&noise, RATE, 32_000.0), 32_000.0, RATE);
        let mut y = x.clone();
        roll_off(&mut y, RATE, 16_000.0, 24.0);
        let level = |x: &[f32], a: f64, b: f64| {
            let mut sp = Spectra::new(4_096);
            let bin = RATE / sp.size() as f64;
            crate::db((1..20).map(|i| sp.at(x, i * 4_500)[(a / bin) as usize..(b / bin) as usize].iter().sum::<f64>()).sum())
        };
        assert!((level(&x, 200.0, 8_000.0) - level(&y, 200.0, 8_000.0)).abs() < 0.2);
        assert!(level(&x, 15_000.0, 15_800.0) - level(&y, 15_000.0, 15_800.0) > 11.0);
    }

    #[test]
    fn moving_a_stretch_changes_nothing_else() {
        let x: Vec<f32> = (0..48_000).map(|i| libm::sin(i as f64 * 0.05) as f32).collect();
        assert_eq!(shift(&x, &[Move { from: 0, by: 0 }, Move { from: 20_000, by: 0 }], RATE), x);
        let y = shift(&x, &[Move { from: 0, by: 7 }, Move { from: 20_000, by: 7 }], RATE);
        assert_eq!(&y[7 + 48..], &x[48..48_000 - 7]);
        let y = shift(&x, &[Move { from: 0, by: 0 }, Move { from: 20_000, by: 200 }], RATE);
        assert_eq!(&y[..19_700], &x[..19_700]);
        assert_eq!(&y[20_300..], &x[20_100..47_800]);
        assert!(y.windows(2).all(|w| (w[1] - w[0]).abs() < 0.06));
    }

    #[test]
    fn a_recording_cut_off_mid_sound_does_not_click() {
        let x = vec![0.5f32; 48_000];
        let calm = |y: &[f32]| y.windows(2).all(|w| (w[1] - w[0]).abs() < 0.025) && y[0].abs() < 0.012;
        for at in [-9_000.0, 0.0, 5_000.0] {
            assert!(calm(&place(&x, at, 96_000, RATE)), "{at}");
        }
        for by in [480, -480] {
            let y = shift(&place(&x, 0.0, 48_000, RATE), &[Move { from: 0, by }], RATE);
            assert!(calm(&y), "{by}");
        }
    }

    #[test]
    fn a_first_hit_near_the_start_moves_too() {
        let p = part(Kind::Percussion, (0..6).map(|i| hit(i as f64, crate::part::KICK)).collect());
        let late = Read { inside: true, heard: true, late: 720.0, cents: f64::NAN, level: -10.0, ring: 100.0 };
        let m = quantize(&vec![0.0; 300_000], RATE, &p, &[late; 6], &[], 1.0, 60.0);
        assert!(m.iter().all(|m| m.by == -720), "{m:?}");
    }

    #[test]
    fn a_long_song_is_tuned_in_sections() {
        // Twelve minutes of a few notes a minute at a low rate keeps this quick.
        let p = part(Kind::Mono, (0..360).map(|i| note(i as f64 * 2.0, 1.6, 60.0 + (i % 5) as f64)).collect());
        let s = sections(&p, RATE, 0, 720 * 48_000);
        assert!(s.len() == 2 && s[0].1 == s[1].0 && s[1].1 == 720 * 48_000, "{s:?}");
        assert!(s.iter().all(|(a, b)| (b - a) as f64 <= pitch_guide::MAX_SECONDS * RATE));
        let t = s[0].1 as f64 / RATE;
        assert!(t % 2.0 > 1.6, "cut in a rest: {t}");
        // A short recording late in a long song is tuned like any other.
        let q = Part { kind: Kind::Mono, notes: p.notes.iter().filter(|n| n.start >= 700.0 * RATE).copied().collect() };
        let x = play(&q, &Take { from: 700.0, secs: 18.0, flat: -60.0, ..Take::default() });
        let mut y = place(&x, 700.0 * RATE, 720 * 48_000, RATE);
        let d = pitch(&mut y, RATE, &p, 0, &[], Mode::Wow, 1.0, 0.7).unwrap();
        assert!(d.before > 40.0 && d.after < 0.75 * d.before, "{d:?}");
    }

    #[test]
    fn hits_land_on_the_rhythm_reference() {
        let p = &song(60.0, 0)[3];
        let x = play(p, &Take { secs: 20.0, loose: 0.015, ..Take::default() });
        let (off, r) = found(p, &x, 0.0);
        // The reference drags by up to 12 ms.
        let groove: Vec<(f64, f64)> = (0..40).map(|k| (k as f64 * RATE, 576.0 * libm::sin(k as f64 * 0.3))).collect();
        let len = x.len();
        let y = place(&x, off, len, RATE);
        let z = shift(&y, &quantize(&y, RATE, p, &r, &groove, 1.0, 60.0), RATE);
        let (o2, r2) = found(p, &z, 0.0);
        let was = spread(&r, &groove, p);
        let now = spread(&r2.iter().map(|q| Read { late: q.late + o2, ..*q }).collect::<Vec<_>>(), &groove, p);
        eprintln!("hits {was:.1} -> {now:.1} ms");
        // Kick and hat were made to miss each other, so some spread stays.
        assert!(now < 0.6 * was);
    }

    #[test]
    fn a_line_runs_through_the_chain() {
        let p = &song(60.0, 0)[0];
        let low = Part { kind: p.kind, notes: p.notes.iter().map(|n| crate::part::PNote { cents: n.cents - 1200.0, ..*n }).collect() };
        let x = play(&low, &Take { secs: 20.0, flat: 25.0, sour: 15.0, loose: 0.01, noise_db: -50.0, ..Take::default() });
        let (off, r) = found(&low, &x, 0.0);
        let t = std::time::Instant::now();
        let (y, d) = first(&x, RATE, x.len(), &low, off, 0, &r, &[], &ALL);
        eprintln!("{d:?}, {:.1} s for {:.0} s", t.elapsed().as_secs_f64(), x.len() as f64 / RATE);
        assert!(d.noise < -12.0 && d.pitch.after < 0.8 * d.pitch.before);
        assert!((crate::limit::lufs(&y, None, RATE) + 23.0).abs() < 0.2);
        let (y2, _) = first(&x, RATE, x.len(), &low, off, 0, &r, &[], &ALL);
        assert_eq!(y, y2);
    }

    #[test]
    fn pitch_is_corrected_toward_the_note_that_is_played_then() {
        // A joined line a tone up and down, dragged by up to 70 ms: at its own time every note is 25
        // cents flat, at the MIDI's the next one is asked for while this one still sounds.
        let p = part(Kind::Mono, (0..48).map(|i| note(1.0 + 0.3 * i as f64, 0.3, if i % 2 == 0 { 60.0 } else { 62.0 })).collect());
        let drag = |t: f64| 0.07 * RATE * libm::sin(t / RATE * 0.9);
        let sung = part(Kind::Mono, p.notes.iter().map(|n| crate::part::PNote { start: n.start + drag(n.start), len: n.len + drag(n.start + n.len) - drag(n.start), ..*n }).collect());
        let x = play(&sung, &Take { secs: 17.0, flat: -25.0, noise_db: -60.0, ..Take::default() });
        let (off, r) = found(&p, &x, 0.0);
        let late: Vec<f64> = r.iter().map(|q| q.late).collect();
        let own = p.played(&late, &[], RATE);
        let mean = |q: &Part| q.notes.iter().zip(&sung.notes).map(|(a, b)| libm::fabs(a.start - off - b.start) / 48.0).sum::<f64>() / 48.0;
        eprintln!("the MIDI is {:.1} ms from what is sung, its notes as played {:.1} ms", mean(&p), mean(&own));
        assert!(mean(&own) < 0.5 * mean(&p) && late.iter().filter(|l| l.is_finite()).count() > 40);
        let one = First { low_cut: None, top: None, noise: None, pitch: Some((Mode::Wow, 1.0, 0.7)), quantize: None, ride: None };
        let (_, d) = first(&x, RATE, x.len(), &p, off, 0, &r, &[], &one);
        let mut z = place(&x, off, x.len(), RATE);
        let s = pitch(&mut z, RATE, &p, 0, &r, Mode::Wow, 1.0, 0.7).unwrap();
        eprintln!("own time {:.1} -> {:.1}, MIDI time {:.1} -> {:.1}", d.pitch.before, d.pitch.after, s.before, s.after);
        assert!((d.pitch.before - 25.0).abs() < 4.0 && d.pitch.after < s.after);
        // Whether its pitch was corrected or not, a joined line is moved by the same time.
        let to = |pitch| first(&x, RATE, x.len(), &p, off, 0, &r, &[], &First { pitch, quantize: Some((1.0, 80.0)), ..one }).1.furthest;
        let (with, without) = (to(one.pitch), to(None));
        eprintln!("moved {with:.1} ms with pitch, {without:.1} ms without");
        assert!((with - without).abs() < 6.0);
        // What was not heard goes with its neighbours, or with the groove.
        let none = vec![f64::NAN; p.notes.len()];
        assert!(p.played(&none, &[(0.0, 480.0)], RATE).notes.iter().zip(&p.notes).all(|(a, b)| a.start == b.start + 480.0 && (a.len - b.len).abs() < 0.01));
    }

    #[test]
    fn a_dull_file_is_shaped_toward_the_lead_and_lined_up_with_it() {
        let p = &song(60.0, 0)[1];
        let lead = play(p, &Take { secs: 15.0, dull: 1.0, noise_db: -75.0, ..Take::default() });
        let mut x = play(p, &Take { secs: 15.0, dull: 1.7, noise_db: -75.0, seed: 9, ..Take::default() });
        x.rotate_right(40);
        let c = curve(&lead, RATE);
        let (y, s, moved) = second(&x, RATE, p, &lead, &c, &Second { shape: Some((8, 12.0, 120.0)), phase: Some(8.0) });
        eprintln!("{s:?} moved {moved:.2} ms");
        assert!(s.after < 0.75 * s.before && (3..=10).contains(&s.bells.len()));
        let agree = |a: &[f32]| a.iter().zip(&lead).map(|(p, q)| (*p as f64) * (*q as f64)).sum::<f64>() / libm::sqrt(a.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() * lead.iter().map(|v| (*v as f64).powi(2)).sum::<f64>());
        eprintln!("agree {:.2} -> {:.2}", agree(&x), agree(&y));
        assert!(agree(&y) > agree(&x) + 0.1);
        // The lead against itself is left alone.
        let (z, s, moved) = second(&lead, RATE, p, &lead, &c, &Second { shape: Some((8, 12.0, 120.0)), phase: Some(8.0) });
        assert!(s.before < 0.01 && moved == 0.0, "{s:?} {moved}");
        assert_eq!(z.len(), lead.len());
    }

    #[test]
    fn a_comp_joins_without_a_dip() {
        let x: Vec<f32> = vec![0.5; 48_000];
        let mut y = vec![0f32; 48_000];
        for (a, b) in [(0, 10_000), (10_000, 31_000), (31_000, 48_000)] {
            splice(&mut y, &x, &Piece { from: a, to: b, gain: 0.0, fade_in: if a == 10_000 { 480.0 } else { 9_600.0 }, fade_out: if b == 10_000 { 480.0 } else { 9_600.0 }, read: 0 });
        }
        assert!(y.iter().all(|v| (v - 0.5).abs() < 1e-6));
    }

    #[test]
    fn takes_in_a_stretch_come_out_equally_loud() {
        let s = song(60.0, 0);
        let loud = play(&s[0], &Take { secs: 20.0, ..Take::default() });
        // The other one is 7 dB softer, and falls silent halfway through the stretch.
        let soft: Vec<f32> = loud.iter().enumerate().map(|(i, v)| if (8.0 * RATE..10.0 * RATE).contains(&(i as f64)) { 0.0 } else { v * 0.4467 }).collect();
        let (a, b) = (5.0 * RATE, 12.0 * RATE);
        let (g, h) = (match_gain(&k_powers(&loud, RATE), a, b, RATE), match_gain(&k_powers(&soft, RATE), a, b, RATE));
        eprintln!("{g:.2} {h:.2}");
        assert!((h - g - 7.0).abs() < 0.6);
        assert_eq!(match_gain(&k_powers(&vec![0.0; 48_000], RATE), 0.0, 48_000.0, RATE), 0.0);
        // A stretch shorter than a block is measured where it is, not in the silence after it.
        let tone: Vec<f32> = (0..96_000).map(|i| if i < 57_600 { 0.1 * libm::sinf(i as f32 * 0.13) } else { 0.0 }).collect();
        let p = k_powers(&tone, RATE);
        let whole = match_gain(&p, 0.0, 1.0 * RATE, RATE);
        for (from, to) in [(1.11, 1.18), (1.03, 1.09)] {
            assert!((match_gain(&p, from * RATE, to * RATE, RATE) - whole).abs() < 0.2);
        }
    }
}
