//! Which part a recording plays, and where it starts. The recording's picture (`feat`) slides along
//! each part's; the best places are then checked note by note.
use crate::feat::{hit_hop, tone_hop, Feat, BANDS, KEYS};
use crate::fft::Fft;
use crate::part::{Kind, Part};

/// A part ready to be compared with many recordings.
pub struct Reference {
    pub part: Part,
    pub feat: Feat,
    /// Each frame's energy, summed from the start.
    sum: Vec<f64>,
    /// The spectra of its rows, kept for one size.
    kept: Option<(usize, Vec<f32>)>,
    /// How like the recording last looked for is at every place, in its best octave.
    curve: Vec<f64>,
}

/// A place a recording fits: how well, the share of the notes it had time for that are heard, and
/// the share of what is heard that the part explains.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Place {
    pub found: Found,
    pub fit: f64,
    pub heard: f64,
    pub explained: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Found {
    /// The song's sample at which the recording's first sample belongs (may be negative).
    pub offset: f64,
    /// 0 to 1.
    pub likeness: f64,
    /// Octaves the recording sounds above the part.
    pub octave: i32,
    /// How close the best place more than a second away comes, 0 to 1.
    pub rival: f64,
}

fn share(a: f64, b: f64) -> f64 {
    if b > 0.0 { a / b } else { 0.0 }
}

/// Where the recording plays, its gaps up to `gap` frames filled.
fn playing(v: impl Iterator<Item = bool>, gap: usize) -> Vec<bool> {
    let mut on: Vec<bool> = v.collect();
    let mut last: Option<usize> = None;
    for i in 0..on.len() {
        if on[i] {
            if let Some(l) = last.filter(|l| i - l <= gap) {
                on[l..i].fill(true);
            }
            last = Some(i);
        }
    }
    on
}

fn rows_of(kind: Kind) -> usize {
    if kind == Kind::Percussion { BANDS } else { KEYS }
}

/// Spectra of a picture's rows, two real rows to a transform: `rows × (size / 2 + 1) × 2` values,
/// each row's mean over time taken out first.
fn spectra(v: &[f32], rows: usize, size: usize) -> Vec<f32> {
    let fft = Fft::new(size);
    let frames = v.len() / rows;
    let half = size / 2 + 1;
    let mut out = vec![0f32; rows * half * 2];
    let (mut re, mut im) = (vec![0f64; size], vec![0f64; size]);
    let mut r = 0;
    while r < rows {
        re.fill(0.0);
        im.fill(0.0);
        for f in 0..frames {
            re[f] = v[f * rows + r] as f64;
            if r + 1 < rows {
                im[f] = v[f * rows + r + 1] as f64;
            }
        }
        fft.run(&mut re, &mut im);
        for k in 0..half {
            let m = (size - k) % size;
            let (a, b, c, d) = (re[k], im[k], re[m], im[m]);
            let at = (r * half + k) * 2;
            out[at] = (0.5 * (a + c)) as f32;
            out[at + 1] = (0.5 * (b - d)) as f32;
            if r + 1 < rows {
                let at = ((r + 1) * half + k) * 2;
                out[at] = (0.5 * (b + d)) as f32;
                out[at + 1] = (0.5 * (c - a)) as f32;
            }
        }
        r += 2;
    }
    out
}

/// A recording's picture and its spectra, kept while it is compared with every part.
pub struct Heard {
    pub feat: Feat,
    tone_energy: f64,
    hit_energy: f64,
    kept: Vec<(bool, usize, Vec<f32>)>,
}

impl Heard {
    pub fn new(feat: Feat) -> Heard {
        let e = |v: &[f32]| v.iter().map(|x| (*x as f64) * (*x as f64)).sum::<f64>();
        Heard { tone_energy: e(&feat.tones), hit_energy: e(&feat.rises), feat, kept: Vec::new() }
    }
    fn spectra(&mut self, hits: bool, size: usize) -> &[f32] {
        if let Some(i) = self.kept.iter().position(|k| k.0 == hits && k.1 == size) {
            return &self.kept[i].2;
        }
        let v = if hits { spectra(&self.feat.rises, BANDS, size) } else { spectra(&self.feat.tones, KEYS, size) };
        self.kept.push((hits, size, v));
        &self.kept[self.kept.len() - 1].2
    }
}

impl Reference {
    pub fn new(part: Part, rate: f64) -> Reference {
        let feat = crate::feat::of_part(&part, rate);
        let rows = rows_of(part.kind);
        let v = if part.kind == Kind::Percussion { &feat.rises } else { &feat.tones };
        let mut sum = vec![0.0];
        let mut acc = 0.0;
        for row in v.chunks_exact(rows) {
            acc += row.iter().map(|x| (*x as f64) * (*x as f64)).sum::<f64>();
            sum.push(acc);
        }
        Reference { part, feat, sum, kept: None, curve: Vec::new() }
    }

    /// The best place for the recording on this part.
    pub fn find(&mut self, h: &mut Heard, rate: f64) -> Option<Found> {
        let hits = self.part.kind == Kind::Percussion;
        let rows = rows_of(self.part.kind);
        let nr = self.sum.len() - 1;
        let nf = if hits { h.feat.hits } else { h.feat.frames };
        let energy = if hits { h.hit_energy } else { h.tone_energy };
        let hop = if hits { hit_hop(rate) } else { tone_hop(rate) };
        let total = self.sum[nr];
        if nf == 0 || total <= 0.0 || energy <= 0.0 {
            return None;
        }
        let size = (nf + nr).next_power_of_two();
        if self.kept.as_ref().map(|k| k.0) != Some(size) {
            let v = if hits { &self.feat.rises } else { &self.feat.tones };
            self.kept = Some((size, spectra(v, rows, size)));
        }
        let rs = &self.kept.as_ref()?.1;
        let fs = h.spectra(hits, size);
        let half = size / 2 + 1;
        let fft = Fft::new(size);
        let mut best: Option<Found> = None;
        let mut curve_best = Vec::new();
        for oct in if hits { 0..=0 } else { -1..=1 } {
            let (mut re, mut im) = (vec![0f64; size], vec![0f64; size]);
            for r in 0..rows as i64 {
                let q = r + 12 * oct; // the recording's row for the part's row r
                if q < 0 || q >= rows as i64 {
                    continue;
                }
                let a = &fs[q as usize * half * 2..(q as usize + 1) * half * 2];
                let b = &rs[r as usize * half * 2..(r as usize + 1) * half * 2];
                for k in 0..half {
                    let (ar, ai, br, bi) = (a[2 * k] as f64, a[2 * k + 1] as f64, b[2 * k] as f64, b[2 * k + 1] as f64);
                    re[k] += ar * br + ai * bi;
                    im[k] += ar * bi - ai * br;
                }
            }
            for k in half..size {
                re[k] = re[size - k];
                im[k] = -im[size - k];
            }
            // The inverse transform is the forward one read backwards.
            fft.run(&mut re, &mut im);
            // Enough of the part under the recording to mean something: 3 s of it, or all there is.
            let least = (total * (3000.0 / if hits { 200.0 } else { 40.0 }) / nr as f64).min(0.5 * total).max(1e-9);
            let score = |lag: i64| {
                let c = re[(-lag).rem_euclid(size as i64) as usize] / size as f64;
                let span = self.sum[(lag + nf as i64).clamp(0, nr as i64) as usize] - self.sum[lag.clamp(0, nr as i64) as usize];
                // A recording that starts with the song is the common case, so it wins near ties.
                let home = if libm::fabs(lag as f64 * hop) < 0.6 * rate { 1.03 } else { 1.0 };
                c / libm::sqrt(energy * span.max(least)) * home
            };
            let curve: Vec<f64> = (-(nf as i64) + 1..nr as i64).map(score).collect();
            let (at, top) = curve.iter().enumerate().fold((0, f64::MIN), |m, (i, v)| if *v > m.1 { (i, *v) } else { m });
            let top = if oct == 0 { top } else { top * 0.88 };
            if best.map_or(true, |b| top > b.likeness) {
                best = Some(Found { offset: (at as i64 - nf as i64 + 1) as f64 * hop, likeness: top, octave: oct as i32, rival: 0.0 });
                curve_best = curve;
            }
        }
        let mut b = best?;
        let at = libm::round(b.offset / hop) as i64 + nf as i64 - 1;
        let away = libm::ceil(rate / hop) as i64;
        let peak = curve_best[at as usize].max(1e-9);
        b.rival = curve_best.iter().enumerate().filter(|(i, _)| (*i as i64 - at).abs() > away).fold(0.0f64, |m, (_, v)| m.max(*v)) / peak;
        b.likeness = b.likeness.clamp(0.0, 1.0);
        self.curve = curve_best;
        Some(b)
    }

    /// The best place, chosen note by note among the likeliest ones: a recording of only some of the
    /// notes looks nearly as much like one passage as another until its notes are counted.
    pub fn best(&mut self, h: &mut Heard, rate: f64) -> Option<Place> {
        let f = self.find(h, rate)?;
        self.ranked(h, &f, rate, 4).into_iter().next()
    }

    /// Every place the recording fits about as well as its best, best first (after `best`).
    pub fn places(&self, h: &Heard, f: &Found, rate: f64) -> Vec<Place> {
        let all = self.ranked(h, f, rate, 64);
        let Some(top) = all.first().copied() else { return all };
        // Drums repeat at every beat and nearly fit there too: only whole turns of the pattern are
        // meant, so their hits must be heard as well while a crash more or less may differ.
        let (near, less, unlike) = if self.part.kind == Kind::Percussion { (0.03, 0.05, 0.12) } else { (0.05, 0.15, 0.045) };
        let past = self.outside(&h.feat, &top.found, rate);
        all.into_iter()
            .filter(|p| p.fit >= top.fit - near && p.explained >= top.explained - unlike && p.heard >= top.heard - less && self.outside(&h.feat, &p.found, rate) <= past + 0.002)
            .collect()
    }

    /// The share of what the recording plays that would lie before the part's first note or after its
    /// last: what tells a whole recording's own place from one a passage earlier or later.
    fn outside(&self, h: &Feat, f: &Found, rate: f64) -> f64 {
        let hits = self.part.kind == Kind::Percussion;
        let (hop, n) = if hits { (hit_hop(rate), h.hits) } else { (tone_hop(rate), h.frames) };
        let from = self.part.notes.first().map_or(0.0, |n| n.start) - 0.3 * rate - f.offset;
        let to = self.part.end() + 0.3 * rate - f.offset;
        let (mut out, mut all) = (0.0, 0.0);
        for t in 0..n {
            if if hits { (0..BANDS).any(|b| h.rises[t * BANDS + b] > 0.25) } else { h.tones[t * KEYS..(t + 1) * KEYS].iter().any(|v| *v > 0.0) } {
                all += 1.0;
                if (t as f64) * hop < from || (t as f64) * hop > to {
                    out += 1.0;
                }
            }
        }
        share(out, all)
    }

    fn ranked(&self, h: &Heard, f: &Found, rate: f64, most: usize) -> Vec<Place> {
        let hits = self.part.kind == Kind::Percussion;
        let (nf, hop) = if hits { (h.feat.hits, hit_hop(rate)) } else { (h.feat.frames, tone_hop(rate)) };
        let c = &self.curve;
        let top = c.iter().fold(0.0f64, |m, v| m.max(*v));
        let mut tops: Vec<usize> = (0..c.len()).filter(|&i| c[i] >= 0.6 * top && (i == 0 || c[i] >= c[i - 1]) && (i + 1 == c.len() || c[i] > c[i + 1])).collect();
        tops.sort_by(|a, b| c[*b].total_cmp(&c[*a]).then(a.cmp(b)));
        let apart = libm::ceil(0.4 * rate / hop) as usize;
        let mut kept: Vec<usize> = Vec::new();
        for i in tops {
            if kept.len() < most && kept.iter().all(|k| k.abs_diff(i) >= apart) {
                kept.push(i);
            }
        }
        let mut out: Vec<Place> = kept.iter().map(|&i| {
            let found = Found { offset: (i as i64 - nf as i64 + 1) as f64 * hop, ..*f };
            let (fit, heard, explained) = self.fit(&h.feat, &found, rate);
            Place { found, fit, heard, explained }
        }).collect();
        // Where the song starts is the common case, so it wins near ties.
        let rank = |p: &Place| p.fit + if libm::fabs(p.found.offset) < 0.6 * rate { 0.02 } else { 0.0 };
        out.sort_by(|a, b| rank(b).total_cmp(&rank(a)).then(a.found.offset.total_cmp(&b.found.offset)));
        out
    }

    /// How like the part the recording is where it plays, the share of the part's notes there that are
    /// heard, the share of what is heard that the part explains, and how many notes are heard.
    /// Where the recording rests nothing is asked of it: it may hold only some of the notes.
    pub fn check(&self, h: &Feat, f: &Found, rate: f64) -> (f64, f64, f64, f64) {
        if self.part.kind == Kind::Percussion {
            let hop = hit_hop(rate);
            let shift = f.offset / hop;
            let near = |t: usize, b: usize| (t.saturating_sub(5)..(t + 7).min(h.hits)).fold(0f32, |m, i| m.max(h.rises[i * BANDS + b]));
            let (mut inside, mut heard) = (0.0, 0.0);
            let mut covered = vec![false; h.hits];
            let on = playing((0..h.hits).map(|t| (0..BANDS).any(|b| h.rises[t * BANDS + b] > 0.25)), libm::ceil(0.6 * rate / hop) as usize);
            let (mut both, mut own, mut its) = (0.0, 0.0, 0.0);
            let at = libm::round(shift) as i64;
            for t in 0..h.hits {
                let q = t as i64 + at;
                for b in 0..BANDS {
                    let v = h.rises[t * BANDS + b] as f64;
                    own += v * v;
                    if on[t] && q >= 0 && (q as usize) < self.feat.hits {
                        let r = self.feat.rises[q as usize * BANDS + b] as f64;
                        both += v * r;
                        its += r * r;
                    }
                }
            }
            for n in &self.part.notes {
                let t = n.start / hop - shift;
                if t < 0.0 || t >= h.hits as f64 {
                    continue;
                }
                let t = t as usize;
                if !on[t] {
                    continue;
                }
                inside += 1.0;
                let b = match n.class {
                    0 => 0,
                    1 | 2 => 1,
                    _ => 2,
                };
                if near(t, b) > 0.25 {
                    heard += 1.0;
                }
                covered[t.saturating_sub(5)..(t + 8).min(h.hits)].fill(true);
            }
            let (mut yes, mut all) = (0.0, 0.0);
            for (t, c) in covered.iter().enumerate() {
                let v = (0..BANDS).fold(0f32, |m, b| m.max(h.rises[t * BANDS + b])) as f64;
                if v > 0.25 {
                    all += v;
                    if *c {
                        yes += v;
                    }
                }
            }
            return (share(both, libm::sqrt(own * its)), share(heard, inside), share(yes, all), heard);
        }
        let hop = tone_hop(rate);
        let shift = libm::round(f.offset / hop) as i64;
        let up = 12 * f.octave as i64;
        let on = playing((0..h.frames).map(|t| h.tones[t * KEYS..(t + 1) * KEYS].iter().any(|v| *v > 0.0)), 3);
        let (mut inside, mut heard) = (0.0, 0.0);
        for n in &self.part.notes {
            let a = libm::round(n.start / hop) as i64 - shift;
            let b = (libm::round((n.start + n.len) / hop) as i64 - shift).max(a + 1);
            let k = libm::round(n.cents / 100.0) as i64 - crate::feat::LOW_KEY as i64 + up;
            if b <= 0 || a >= h.frames as i64 || k < 0 || k >= KEYS as i64 {
                continue;
            }
            let (from, to) = (a.max(0) as usize, b.min(h.frames as i64) as usize);
            if 2 * on[from..to].iter().filter(|q| **q).count() < to - from {
                continue;
            }
            inside += 1.0;
            let (mut on, mut all) = (0.0, 0.0);
            for t in from..to {
                all += 1.0;
                let row = &h.tones[t * KEYS..(t + 1) * KEYS];
                let v = (k - 1).max(0)..=(k + 1).min(KEYS as i64 - 1);
                if v.fold(0f32, |m, i| m.max(row[i as usize])) > 0.18 {
                    on += 1.0;
                }
            }
            if on >= 0.4 * all {
                heard += 1.0;
            }
        }
        let (mut yes, mut all) = (0.0, 0.0);
        let (mut both, mut its) = (0.0, 0.0);
        for t in 0..h.frames {
            let row = &h.tones[t * KEYS..(t + 1) * KEYS];
            let q = t as i64 + shift;
            let mine = (q >= 0 && (q as usize) < self.feat.frames).then(|| &self.feat.tones[q as usize * KEYS..(q as usize + 1) * KEYS]);
            for (k, v) in row.iter().enumerate() {
                let r = k as i64 - up;
                if let Some(m) = mine.filter(|_| on[t] && r >= 0 && (r as usize) < KEYS) {
                    both += *v as f64 * m[r as usize] as f64;
                    its += (m[r as usize] as f64) * (m[r as usize] as f64);
                }
                let v = (*v as f64) * (*v as f64);
                all += v;
                if let Some(m) = mine {
                    if (r - 1..=r + 1).any(|i| i >= 0 && (i as usize) < KEYS && m[i as usize] > 0.0) {
                        yes += v;
                    }
                }
            }
        }
        (share(both, libm::sqrt(all * its)), share(heard, inside), share(yes, all), heard)
    }

    /// One number for how well the recording fits the part.
    pub fn fit(&self, h: &Feat, f: &Found, rate: f64) -> (f64, f64, f64) {
        let (like, heard, explained, notes) = self.check(h, f, rate);
        let own = if self.part.kind == Kind::Percussion { 1.0 - 0.6 * h.tonal } else { 0.4 + 0.6 * h.tonal };
        // A few notes are found by chance in any part,
        // and one or two say nothing at all: a hum that starts is a hit too.
        let sure = (0.55 + 0.45 * notes / 14.0).min(1.0) * (0.25 * (1.0 + notes)).min(1.0);
        ((0.45 * like + 0.25 * heard + 0.3 * explained) * own * sure, heard, explained)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::synth::*;

    fn name(refs: &mut [Reference], x: &[f32]) -> (f64, Vec<(usize, f64, Found, f64, f64)>) {
        let mut h = Heard::new(crate::feat::of_audio(x, RATE));
        let mut all: Vec<_> = refs.iter_mut().enumerate().filter_map(|(i, r)| {
            let p = r.best(&mut h, RATE)?;
            Some((i, p.fit, p.found, p.heard, p.explained))
        }).collect();
        all.sort_by(|a, b| b.1.total_cmp(&a.1));
        (h.feat.tonal, all)
    }

    #[test]
    fn recordings_of_the_first_song_find_their_part_and_place() {
        placed(0);
    }
    #[test]
    fn recordings_of_the_second_song_find_their_part_and_place() {
        placed(1);
    }
    #[test]
    fn recordings_of_the_third_song_find_their_part_and_place() {
        placed(2);
    }

    fn placed(k: usize) {
        let songs: Vec<Vec<Part>> = (0..3).map(|k| song(60.0 + [0.0, -3.0, 2.0][k], k)).collect();
        let mut refs: Vec<Reference> = songs.iter().flatten().map(|p| Reference::new(p.clone(), RATE)).collect();
        for (i, p) in songs.iter().flatten().enumerate().skip(4 * k).take(4) {
            for (from, secs, octave) in [(0.0, 0.0, 0), (-3.21, 0.0, 0), (11.37, 18.0, 0), (0.0, 0.0, 1)] {
                if octave != 0 && p.kind != Kind::Mono {
                    continue;
                }
                let t = Take { from, secs, loose: 0.012, sour: 12.0, noise_db: -55.0, seed: 7 + i as u64, octave, ..Take::default() };
                let x = play(p, &t);
                let (tonal, got) = name(&mut refs, &x);
                let (b, s) = (got[0], got[1]);
                eprintln!("tonal {:.2} part {i} from {from}: got {} {:.3} at {:.2}s like {:.2} heard {:.2} expl {:.2} rival {:.2}; next {} {:.3}", tonal, b.0, b.1, b.2.offset / RATE, b.2.likeness, b.3, b.4, b.2.rival, s.0, s.1);
                assert_eq!(b.0, i, "part {i} from {from}");
                // The made-up chords repeat every four bars and its drums every half, so an excerpt may sit in any of them; the
                // rival then says so.
                let off = b.2.offset / RATE - from;
                let turn = if p.kind == Kind::Percussion { 2.0 } else { 16.0 } * [0.6, 0.53, 0.66][i / 4];
                let turns = (off / turn).round();
                assert!((off - turn * turns).abs() < 0.12 && (turns == 0.0 || (secs > 0.0 && b.2.rival > 0.9)), "part {i} from {from}: {}", b.2.offset / RATE);
                assert_eq!(b.2.octave, octave);
            }
        }
    }

    #[test]
    fn what_belongs_to_no_part_scores_low() {
        let mut refs: Vec<Reference> = song(60.0, 0).iter().map(|p| Reference::new(p.clone(), RATE)).collect();
        let other = song(61.0, 2);
        for x in [play(&other[0], &Take::default()), play(&other[1], &Take::default()), (0..480_000).map(|i| (0.1 * libm::sin(i as f64 * 0.7 * libm::sin(i as f64 * 1e-5))) as f32).collect()] {
            let (tonal, got) = name(&mut refs, &x);
            eprintln!("stray: tonal {tonal:.2} {} {:.3} like {:.2} heard {:.2} expl {:.2}", got[0].0, got[0].1, got[0].2.likeness, got[0].3, got[0].4);
            assert!(got[0].1 < 0.46, "{}", got[0].1);
        }
    }

    fn only(p: &Part, keep: impl Fn(f64) -> bool) -> Part {
        Part { kind: p.kind, notes: p.notes.iter().filter(|n| keep(n.start / RATE)).cloned().collect() }
    }

    #[test]
    fn a_recording_of_some_of_the_notes_goes_where_it_fits() {
        let bar = 2.4;
        let s = song(60.0, 0);
        let mut refs: Vec<Reference> = s.iter().chain(&song(57.0, 1)).map(|p| Reference::new(p.clone(), RATE)).collect();
        for (i, p) in s.iter().enumerate() {
            // Two bars cut out; two phrases far apart in a whole file; every other bar.
            let parts = [(only(p, |t| (5.0 * bar - 0.01..7.0 * bar - 0.01).contains(&t)), 5.0 * bar - 0.3, 2.0 * bar + 0.6), (only(p, |t| (2.0 * bar - 0.01..4.0 * bar - 0.01).contains(&t) || t > 13.0 * bar - 0.01), 0.0, 16.0 * bar), (only(p, |t| ((t + 0.01) / bar) as usize % 2 == 0), 0.0, 16.0 * bar)];
            for (k, (q, from, secs)) in parts.iter().enumerate() {
                let x = play(q, &Take { from: *from, secs: *secs, loose: 0.01, sour: 10.0, noise_db: -60.0, seed: 3, ..Take::default() });
                let mut h = Heard::new(crate::feat::of_audio(&x, RATE));
                let mut all: Vec<(usize, Place)> = refs.iter_mut().enumerate().filter_map(|(j, r)| Some((j, r.best(&mut h, RATE)?))).collect();
                all.sort_by(|a, b| b.1.fit.total_cmp(&a.1.fit));
                let (j, b) = all[0];
                let at = refs[j].places(&h, &b.found, RATE);
                let bars: Vec<f64> = at.iter().map(|p| (p.found.offset / RATE - from) / bar).collect();
                eprintln!("part {i} case {k}: got {j} {:.3} heard {:.2} expl {:.2}; next {:.3}; bars off {bars:.2?}", b.fit, b.heard, b.explained, all[1].1.fit);
                assert_eq!(j, i);
                assert!(b.fit > 0.52, "{}", b.fit);
                assert!(bars.iter().any(|b| b.abs() < 0.06), "its own place is among them");
                if i == 0 {
                    assert_eq!(at.len(), 1, "a tune that does not repeat fits once");
                } else if k == 0 && i == 1 {
                    assert_eq!(at.len(), 4, "the chords come round every four bars");
                }
            }
        }
    }

    #[test]
    fn a_whole_recording_fits_one_place() {
        for (i, p) in song(60.0, 0).iter().enumerate() {
            let mut r = Reference::new(p.clone(), RATE);
            let mut h = Heard::new(crate::feat::of_audio(&play(p, &Take { loose: 0.01, ..Take::default() }), RATE));
            let b = r.best(&mut h, RATE).unwrap();
            let at = r.places(&h, &b.found, RATE);
            eprintln!("part {i}: {:?}", at.iter().map(|p| (p.found.offset / RATE, p.fit, p.explained)).collect::<Vec<_>>());
            assert_eq!(at.len(), 1, "part {i}");
        }
    }

    #[test]
    fn a_steady_tone_is_no_drum_kit() {
        let mut refs: Vec<Reference> = song(60.0, 0).iter().map(|p| Reference::new(p.clone(), RATE)).collect();
        let hum: Vec<f32> = (0..(20.0 * RATE) as usize).map(|i| if i < 4000 { 0.0 } else { (0.9 * libm::sin(i as f64 * 0.012)) as f32 }).collect();
        let (_, got) = name(&mut refs, &hum);
        assert!(got[0].1 < 0.5, "{} {}", got[0].0, got[0].1);
    }

    #[test]
    fn a_short_stray_scores_low() {
        let mut refs: Vec<Reference> = song(60.0, 0).iter().map(|p| Reference::new(p.clone(), RATE)).collect();
        let other = song(61.0, 2);
        for (i, k) in [(0, 0.0), (0, 10.56), (1, 0.0), (2, 5.28)] {
            let (_, got) = name(&mut refs, &play(&other[i], &Take { from: k, secs: 4.0, ..Take::default() }));
            eprintln!("short stray {i}: {} {:.3} heard {:.2} expl {:.2}", got[0].0, got[0].1, got[0].3, got[0].4);
            assert!(got[0].1 < 0.5, "{}", got[0].1);
        }
    }
}
