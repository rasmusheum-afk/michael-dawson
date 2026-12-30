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
        Reference { part, feat, sum, kept: None }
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
        Some(b)
    }

    /// The share of the part's notes heard in the recording placed at `f`, of those inside it, and
    /// the share of what is heard that the part explains.
    pub fn check(&self, h: &Feat, f: &Found, rate: f64) -> (f64, f64) {
        if self.part.kind == Kind::Percussion {
            let hop = hit_hop(rate);
            let shift = f.offset / hop;
            let near = |t: usize, b: usize| (t.saturating_sub(5)..(t + 7).min(h.hits)).fold(0f32, |m, i| m.max(h.rises[i * BANDS + b]));
            let (mut inside, mut heard) = (0.0, 0.0);
            let mut covered = vec![false; h.hits];
            for n in &self.part.notes {
                let t = n.start / hop - shift;
                if t < 0.0 || t >= h.hits as f64 {
                    continue;
                }
                let t = t as usize;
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
            return (if inside > 0.0 { heard / inside } else { 0.0 }, if all > 0.0 { yes / all } else { 0.0 });
        }
        let hop = tone_hop(rate);
        let shift = libm::round(f.offset / hop) as i64;
        let up = 12 * f.octave as i64;
        let (mut inside, mut heard) = (0.0, 0.0);
        for n in &self.part.notes {
            let a = libm::round(n.start / hop) as i64 - shift;
            let b = (libm::round((n.start + n.len) / hop) as i64 - shift).max(a + 1);
            let k = libm::round(n.cents / 100.0) as i64 - crate::feat::LOW_KEY as i64 + up;
            if b <= 0 || a >= h.frames as i64 || k < 0 || k >= KEYS as i64 {
                continue;
            }
            inside += 1.0;
            let (mut on, mut all) = (0.0, 0.0);
            for t in a.max(0)..b.min(h.frames as i64) {
                all += 1.0;
                let row = &h.tones[t as usize * KEYS..(t as usize + 1) * KEYS];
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
        for t in 0..h.frames {
            let row = &h.tones[t * KEYS..(t + 1) * KEYS];
            let q = t as i64 + shift;
            let mine = (q >= 0 && (q as usize) < self.feat.frames).then(|| &self.feat.tones[q as usize * KEYS..(q as usize + 1) * KEYS]);
            for (k, v) in row.iter().enumerate() {
                let v = (*v as f64) * (*v as f64);
                all += v;
                let r = k as i64 - up;
                if let Some(m) = mine {
                    if (r - 1..=r + 1).any(|i| i >= 0 && (i as usize) < KEYS && m[i as usize] > 0.0) {
                        yes += v;
                    }
                }
            }
        }
        (if inside > 0.0 { heard / inside } else { 0.0 }, if all > 0.0 { yes / all } else { 0.0 })
    }

    /// One number for how well the recording fits the part.
    pub fn fit(&self, h: &Feat, f: &Found, rate: f64) -> (f64, f64, f64) {
        let (heard, explained) = self.check(h, f, rate);
        let own = if self.part.kind == Kind::Percussion { 1.0 - 0.6 * h.tonal } else { 0.4 + 0.6 * h.tonal };
        ((0.45 * f.likeness + 0.25 * heard + 0.3 * explained) * own, heard, explained)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::synth::*;

    fn name(refs: &mut [Reference], x: &[f32]) -> (f64, Vec<(usize, f64, Found, f64, f64)>) {
        let mut h = Heard::new(crate::feat::of_audio(x, RATE));
        let mut all: Vec<_> = refs.iter_mut().enumerate().filter_map(|(i, r)| {
            let f = r.find(&mut h, RATE)?;
            let (s, a, b) = r.fit(&h.feat, &f, RATE);
            Some((i, s, f, a, b))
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
}
