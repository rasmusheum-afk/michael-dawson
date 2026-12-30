//! A placed recording read note by note: is the note there, how early or late is it, how far off
//! in pitch, how loud.
use crate::fft::Spectra;
use crate::matching::Found;
use crate::part::{band_of, hz, Kind, Part};
use modules::pitch_guide::{measure, track};

#[derive(Clone, Copy, Debug)]
pub struct Read {
    /// Inside the recording at all.
    pub inside: bool,
    pub heard: bool,
    /// Samples late (positive) or early; NaN where no start can be told.
    pub late: f64,
    /// Cents above (positive) or below; NaN where not measured.
    pub cents: f64,
    /// Level of the note's own frequencies, dB.
    pub level: f64,
    /// How long a hit takes to fall by 20 dB, ms (percussion).
    pub ring: f64,
}

const NONE: Read = Read { inside: false, heard: false, late: f64::NAN, cents: f64::NAN, level: -200.0, ring: 0.0 };
/// How far from its place a note's start is looked for.
const REACH_MS: f64 = 110.0;
const STEP_MS: f64 = 3.0;

/// Where a set of bands rises most near `at`, in samples from it, and by how many dB; and the
/// level after the rise.
fn rise(x: &[f32], sp: &mut Spectra, bands: &[(usize, usize)], at: f64, step: f64, half: bool) -> (f64, f64, f64) {
    let reach = libm::round(REACH_MS / STEP_MS) as i64;
    let lv: Vec<f64> = (-reach - 4..=reach + 6)
        .map(|k| {
            let p = sp.at(x, libm::round(at + k as f64 * step) as i64);
            bands.iter().map(|&(a, b)| p[a.min(p.len() - 1)..=b.min(p.len() - 1)].iter().sum::<f64>()).sum::<f64>()
        })
        .collect();
    let top = lv.iter().fold(0.0f64, |m, v| m.max(*v));
    let d: Vec<f64> = lv.iter().map(|v| crate::db(v.max(top * 1e-5).max(1e-13))).collect();
    // The rise over 12 ms, places near the expected one preferred.
    let up = |i: usize| d[i + 2] - d[i - 2];
    let (mut best, mut score) = (0usize, f64::MIN);
    for i in 4..d.len() - 6 {
        let off = (i as i64 - 4 - reach) as f64 / reach as f64;
        let s = up(i) * (1.0 - 0.35 * off * off);
        if s > score {
            score = s;
            best = i;
        }
    }
    let (a, b, c) = (up(best - 1), up(best), up(best + 1));
    let den = a - 2.0 * b + c;
    let frac = if den < -1e-9 { (0.5 * (a - c) / den).clamp(-0.5, 0.5) } else { 0.0 };
    let after = d[best + 2..(best + 7).min(d.len())].iter().fold(f64::MIN, |m, v| m.max(*v));
    let mut place = best as f64 + frac;
    if half {
        // A long window sees a start before it is there. Where the strength is half way up, the
        // window stands on the start itself.
        let a = |i: usize| libm::sqrt(lv[i]);
        let low = (best.saturating_sub(8)..=best).fold(best, |m, i| if a(i) < a(m) { i } else { m });
        let high = (best..(best + 9).min(lv.len())).fold(best, |m, i| if a(i) > a(m) { i } else { m });
        let mid = 0.5 * (a(low) + a(high));
        if let Some(i) = (low..high).find(|&i| a(i) <= mid && a(i + 1) > mid) {
            place = i as f64 + (mid - a(i)) / (a(i + 1) - a(i));
        }
    }
    ((place - (4 + reach) as f64) * step, up(best), after)
}

/// Only the starts, for a file already in place.
pub fn starts(x: &[f32], rate: f64, part: &Part, octave: i32) -> Vec<Read> {
    levels(x, rate, part, &Found { offset: 0.0, likeness: 1.0, octave, rival: 0.0 })
}

/// Read every note; the offset comes back moved so that the middle note is neither late nor early.
pub fn read(x: &[f32], rate: f64, part: &Part, f: &Found) -> (f64, Vec<Read>) {
    // Starts are looked for around where they should be, so a place some way off pulls them along:
    // read, move, and read again from the better place.
    let mut at = *f;
    let mut out = levels(x, rate, part, &at);
    for _ in 0..2 {
        let mut loud: Vec<f64> = out.iter().filter(|r| r.inside).map(|r| r.level).collect();
        let top = crate::quantile(&mut loud, 0.9, -200.0);
        let mut late: Vec<f64> = out.iter().filter(|r| r.level > top - 25.0 && !r.late.is_nan()).map(|r| r.late).collect();
        let by = crate::quantile(&mut late, 0.5, 0.0);
        if late.is_empty() || libm::fabs(by) < 0.003 * rate {
            break;
        }
        at.offset -= by;
        out = levels(x, rate, part, &at);
    }
    let f = &at;
    // The middle of what is clearly there moves the recording.
    let mut loud: Vec<f64> = out.iter().filter(|r| r.inside).map(|r| r.level).collect();
    let top = crate::quantile(&mut loud, 0.9, -200.0);
    let mut late: Vec<f64> = out.iter().filter(|r| r.level > top - 25.0 && !r.late.is_nan()).map(|r| r.late).collect();
    let shift = crate::quantile(&mut late, 0.5, 0.0);
    let offset = libm::round(f.offset - shift);
    let moved = f.offset - offset;
    for r in out.iter_mut() {
        r.late -= moved;
        // Further off than anyone plays: another note's start was read.
        if libm::fabs(r.late) > 0.085 * rate {
            r.late = f64::NAN;
        }
    }
    if part.kind == Kind::Percussion {
        // By class, each against its own loudest hits, and only where something really starts.
        for c in 0..=4u8 {
            let mut lv: Vec<f64> = part.notes.iter().zip(&out).filter(|(n, r)| n.class == c && r.inside && !r.late.is_nan()).map(|(_, r)| r.level).collect();
            let t = crate::quantile(&mut lv, 0.9, -200.0);
            for (_, r) in part.notes.iter().zip(out.iter_mut()).filter(|(n, _)| n.class == c) {
                r.heard = r.inside && !r.late.is_nan() && r.level > t - 24.0 && r.level > top - 45.0 && libm::fabs(r.late) < 0.06 * rate;
            }
        }
        return (offset, out);
    }
    pitch(x, rate, part, &Found { offset, ..*f }, &mut out, top);
    (offset, out)
}

fn levels(x: &[f32], rate: f64, part: &Part, f: &Found) -> Vec<Read> {
    let n = x.len() as f64;
    let step = libm::round(STEP_MS / 1000.0 * rate);
    let mut out = vec![NONE; part.notes.len()];
    // First the starts and levels.
    let win = libm::round(match part.kind { Kind::Percussion => 0.0107, Kind::Mono => 0.0213, _ => 0.0427 } * rate) as usize;
    let mut sp = Spectra::new(win);
    let bin = rate / sp.size() as f64;
    let up = libm::exp2(f.octave as f64);
    for (i, q) in part.notes.iter().enumerate() {
        let at = q.start - f.offset;
        if at < -0.02 * rate || at + 0.02 * rate >= n {
            continue;
        }
        out[i].inside = true;
        if part.kind == Kind::Percussion {
            let (lo, hi) = band_of(q.class);
            let b = [(((lo / bin) as usize).max(1), (hi / bin) as usize)];
            let (late, by, level) = rise(x, &mut sp, &b, at, step, false);
            out[i].level = level;
            if by > 5.0 {
                out[i].late = late;
                // The ring: until 20 dB under the hit, up to 1.2 s.
                let ms = rate / 1000.0;
                let mut t = 20.0;
                while t < 1_200.0 {
                    let p = sp.at(x, libm::round(at + late + t * ms) as i64);
                    if crate::db(p[b[0].0..=b[0].1.min(p.len() - 1)].iter().sum::<f64>()) < level - 20.0 {
                        break;
                    }
                    t += 20.0;
                }
                out[i].ring = t;
            }
        } else {
            let f0 = hz(q.cents) * up;
            let own: Vec<f64> = (1..=8).map(|h| f0 * h as f64).filter(|h| *h < 8_000.0f64.min(0.45 * rate) && *h > 2.0 * bin).collect();
            // Where another note of the chord sounds too, the earliest of them would be read for all:
            // partials that are this note's alone tell its start, all of them only when it has none.
            let near = 0.12 * rate;
            let others: Vec<f64> = if part.kind == Kind::Mono {
                vec![]
            } else {
                part.notes.iter().enumerate().filter(|(j, o)| *j != i && libm::fabs(o.start - q.start) < near).map(|(_, o)| hz(o.cents) * up).collect()
            };
            let lone: Vec<f64> = own.iter().copied().filter(|h| others.iter().all(|o| libm::fabs(h / o - libm::round(h / o).max(1.0)) * o > 2.0 * bin)).collect();
            let bands: Vec<(usize, usize)> = if lone.is_empty() { &own } else { &lone }
                .iter()
                .map(|h| {
                    let c = libm::round(h / bin) as usize;
                    (c.saturating_sub(1).max(1), c + 1)
                })
                .collect();
            if bands.is_empty() {
                continue;
            }
            let (late, by, level) = rise(x, &mut sp, &bands, at, step, part.kind != Kind::Mono);
            out[i].level = level;
            if by > 6.0 {
                out[i].late = late;
            }
        }
    }
    out
}

/// Where a joined line passes from one note into the next: no rise in level tells that start, the
/// pitch does. Only fills in what `levels` could not read.
fn passes(tr: &[(f64, f64)], rate: f64, part: &Part, f: &Found, out: &mut [Read], top: f64) {
    let hop = modules::pitch_guide::hop(rate) as f64;
    let reach = 0.11 * rate;
    for i in 1..part.notes.len() {
        let (a, b) = (part.notes[i - 1], part.notes[i]);
        if !out[i].inside || out[i].late.is_finite() || out[i].level < top - 25.0 || b.start - a.start - a.len > 0.1 * rate {
            continue;
        }
        let gap = |c: f64, n: f64| {
            let g = c - n - 1200.0 * f.octave as f64;
            libm::fabs(g - 1200.0 * libm::round(g / 1200.0))
        };
        if gap(b.cents + 1200.0 * f.octave as f64, a.cents) < 80.0 {
            continue;
        }
        let at = b.start - f.offset;
        let (lo, hi) = (libm::ceil(((at - reach) / hop).max(0.0)) as usize, (((at + reach) / hop).max(0.0) as usize).min(tr.len()));
        // Nearer the new note from here on, and the old one before: the split with the fewest
        // readings on the wrong side.
        let side: Vec<f64> = (lo..hi).map(|k| if tr[k].0.is_nan() || gap(tr[k].0, a.cents).min(gap(tr[k].0, b.cents)) > 120.0 { 0.0 } else if gap(tr[k].0, b.cents) < gap(tr[k].0, a.cents) { 1.0 } else { -1.0 }).collect();
        let (new, old) = (side.iter().filter(|s| **s > 0.0).count(), side.iter().filter(|s| **s < 0.0).count());
        if new < 3 || old < 3 {
            continue;
        }
        let (mut best, mut most, mut sum) = (0usize, 0.0f64, 0.0f64);
        for (k, s) in side.iter().enumerate() {
            sum -= s;
            if sum > most {
                most = sum;
                best = k + 1;
            }
        }
        // The old note's readings before it, the new one's after: nearly all of them.
        let wrong = side[..best].iter().filter(|s| **s > 0.0).count() + side[best..].iter().filter(|s| **s < 0.0).count();
        if best > 0 && best < side.len() && wrong * 8 <= new + old {
            out[i].late = (lo + best) as f64 * hop - 0.5 * hop - at;
        }
    }
}

fn pitch(x: &[f32], rate: f64, part: &Part, f: &Found, out: &mut [Read], top: f64) {
    let tr = if part.kind == Kind::Mono { track(x, rate) } else { Vec::new() };
    passes(&tr, rate, part, f, out, top);
    // Each note is listened to where it is played.
    let late: Vec<f64> = out.iter().map(|r| if r.level > top - 25.0 { r.late } else { f64::NAN }).collect();
    let part = &part.played(&late, &[], rate);
    if part.kind == Kind::Mono {
        let notes = part.melody(-f.offset, f.octave);
        let fr = measure(&tr, &notes, rate, true);
        let mut acc = vec![(0.0, 0.0, 0.0); notes.len()];
        for g in &fr {
            if g.note >= 0 && g.gap.is_finite() && libm::fabs(g.gap) < 150.0 && g.weight > 0.05 {
                let a = &mut acc[g.note as usize];
                a.0 += g.gap * g.weight;
                a.1 += g.weight;
                a.2 += 1.0;
            }
        }
        let hop = modules::pitch_guide::hop(rate) as f64;
        for (i, a) in acc.iter().enumerate() {
            // Heard: on the note for a third of its length at least.
            if out[i].inside && a.2 * hop > 0.33 * notes[i].len.min(0.6 * rate) && out[i].level > top - 40.0 {
                out[i].heard = true;
                out[i].cents = a.0 / a.1;
            }
        }
    }
    // The tracker hears 55 to 1000 Hz; a line's notes near or past its ends are read as chords are.
    let past = |i: usize| {
        let f0 = hz(part.notes[i].cents + 1200.0 * f.octave as f64);
        !(65.0..=880.0).contains(&f0)
    };
    let mut long = Spectra::new(libm::round(0.3 * rate) as usize);
    let mut short = Spectra::new(libm::round(0.12 * rate) as usize);
    for i in 0..part.notes.len() {
        let q = part.notes[i];
        if !out[i].inside || out[i].heard || (part.kind == Kind::Mono && !past(i)) {
            continue;
        }
        let sp = if q.len > 0.32 * rate { &mut long } else { &mut short };
        let mid = q.start - f.offset + (0.5 * q.len).min(0.3 * rate).max(0.06 * rate);
        let bin = rate / sp.size() as f64;
        let p = sp.at(x, libm::round(mid) as i64);
        let whole = p.iter().fold(0.0f64, |m, v| m.max(*v));
        // Partials of this note that no other sounding note explains, read where they peak.
        let (mut s, mut w, mut lone, mut own) = (0.0, 0.0, 0.0f64, 0.0);
        for h in 1..=4 {
            let c = q.cents + 1200.0 * (f.octave as f64 + libm::log2(h as f64));
            let shared = part.notes.iter().enumerate().any(|(j, o)| {
                j != i
                    && o.start < q.start + q.len
                    && o.start + o.len > q.start + 0.2 * q.len
                    && (1..=8).any(|k| libm::fabs(o.cents + 1200.0 * (f.octave as f64 + libm::log2(k as f64)) - c) < 65.0)
            });
            let (a, b) = (hz(c - 60.0) / bin, hz(c + 60.0) / bin);
            let (i0, i1) = (libm::floor(a) as usize, libm::ceil(b) as usize);
            if i0 < 2 || i1 + 2 >= p.len() {
                continue;
            }
            let k = (i0..=i1).fold(i0, |m, k| if p[k] > p[m] { k } else { m });
            let peak = p[k] >= p[k - 1] && p[k] >= p[k + 1];
            if peak && h == 1 {
                own = p[k];
            }
            if !peak || p[k] < 1e-4 * whole || shared {
                continue;
            }
            lone = lone.max(p[k]);
            let (l, m, r) = (crate::db(p[k - 1]), crate::db(p[k]), crate::db(p[k + 1]));
            let den = l - 2.0 * m + r;
            let fr = if den < 0.0 { 0.5 * (l - r) / den } else { 0.0 };
            let gap = 1200.0 * libm::log2((k as f64 + fr) * bin / hz(c));
            if libm::fabs(gap) < 60.0 {
                let v = libm::sqrt(p[k]) * h as f64;
                s += gap * v;
                w += v;
            }
        }
        // A note an octave over another shares all its partials with it: then it has to be strong.
        if (lone > 1e-3 * whole || own > 0.03 * whole) && out[i].level > top - 35.0 {
            out[i].heard = true;
            if w > 0.0 {
                out[i].cents = s / w;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::synth::*;

    fn found(at: f64) -> Found {
        Found { offset: at * RATE, likeness: 1.0, octave: 0, rival: 0.0 }
    }

    #[test]
    fn a_tight_recording_reads_as_tight_and_a_loose_one_by_how_much() {
        for p in song(60.0, 0) {
            for (loose, near) in [(0.0, 5.0), (0.02, 6.0)] {
                let x = play(&p, &Take { from: 2.0, secs: 18.0, loose, ..Take::default() });
                // Told it lies 25 ms from where it does.
                let (off, r) = read(&x, RATE, &p, &found(2.025));
                let v: Vec<f64> = r.iter().filter(|r| r.heard && !r.late.is_nan()).map(|r| r.late / 48.0).collect();
                let inside = r.iter().filter(|r| r.inside).count();
                let heard = r.iter().filter(|r| r.heard).count();
                let sd = libm::sqrt(v.iter().map(|x| x * x).sum::<f64>() / v.len() as f64);
                eprintln!("{:?} loose {loose}: offset {:.1} ms, heard {heard}/{inside}, {} starts, spread {sd:.1} ms", p.kind, (off / RATE - 2.0) * 1000.0, v.len());
                // The middle of so many loose starts is itself off by chance: two standard errors.
                let chance = 2.0 * 1.25 * loose / libm::sqrt(v.len() as f64);
                assert!((off / RATE - 2.0).abs() < 0.007 + chance, "{}", off / RATE);
                assert!(heard as f64 > 0.9 * inside as f64, "{heard} of {inside}");
                assert!((sd - loose * 1000.0).abs() < near, "{sd}");
            }
        }
    }

    #[test]
    fn a_part_of_one_note_is_placed_too() {
        for at in [2.013, 2.03] {
            let p = part(Kind::Mono, vec![note(at, 1.0, 64.0)]);
            let x = play(&p, &Take { secs: 6.0, ..Take::default() });
            let (off, _) = read(&x, RATE, &p, &found(-0.04));
            assert!(off.abs() < 0.008 * RATE, "{off}");
        }
    }

    #[test]
    fn pitch_reads_in_cents() {
        for p in &song(60.0, 0)[..3] {
            let x = play(p, &Take { secs: 12.0, flat: -18.0, ..Take::default() });
            let (_, r) = read(&x, RATE, p, &found(0.0));
            let mut c: Vec<f64> = r.iter().filter(|r| r.cents.is_finite()).map(|r| r.cents).collect();
            let m = crate::quantile(&mut c, 0.5, 0.0);
            eprintln!("{:?} {m:.1} of {}", p.kind, c.len());
            assert!((m + 18.0).abs() < 3.0, "{m}");
        }
    }
}
