//! What is wrong with a recording, apart from the playing. Faults are measured, never merits: a loud,
//! bright or dense file gains nothing by it. The part's notes say where a note is held and where
//! nobody plays. How much each fault counts is decided in `packages/ledley/src/quality.ts`.
use crate::fft::Spectra;
use crate::part::{hz, Kind, Part};
use dsp_core::loudness::{k_filters, KState};

#[derive(Clone, Copy, Debug)]
pub struct Quality {
    /// K-weighted levels, dB: while playing, and in the rests. The second is NaN where it never rests
    /// and −200 where the rests are digital silence.
    pub level: f64,
    pub floor: f64,
    /// Flattened peaks: 0 none, 1 all of them.
    pub clip: f64,
    /// What held notes have up high, over what the rests hold, against their own sound below 5 kHz,
    /// dB: noise between the harmonics from 5 to 9 kHz and from 9 to 15.5, and all of the latter.
    /// NaN where no note is held long enough, and on percussion, whose cymbals are noise.
    pub mid: f64,
    pub air: f64,
    pub top: f64,
    /// The noise in the rests hides what the notes have up there: the three say how much at most.
    pub veiled: bool,
    /// Where a wall cuts off the highs, Hz, and how loud the sound right under it is, dB under the
    /// whole; NaN without one.
    pub wall: f64,
    pub under: f64,
    /// Peaks over the level around them while playing, dB.
    pub crest: f64,
    /// Drop-outs and clicks a minute.
    pub breaks: f64,
    /// Every pause is digital silence, or quieter than any microphone.
    pub clean: bool,
    /// Evenly spaced peaks in the long-term spectrum, 0 to 1: a trace some music generators leave.
    pub comb: f64,
    pub peak: f64,
}

/// Quieter pauses than this under the playing do not come from a microphone in a room.
const TOO_CLEAN_DB: f64 = 84.0;
/// Files at 44.1 kHz end about here by themselves.
const TOP_HZ: f64 = 20_300.0;

/// How flat the tops of a channel's waves are, 0 to 1. Clipping leaves crests that all end at one
/// height and stay there; coded, filtered or turned down afterwards they still do. A limiter's
/// crests end at one height too, but keep their shape. Read each channel before it is mixed or
/// resampled.
pub fn clipped(x: &[f32]) -> f64 {
    struct Lobe {
        height: f32,
        /// Samples above 0.6 and 0.9 of it.
        wide: u32,
        top: u32,
        /// The longest run of equal samples at the top.
        run: u32,
    }
    // Half waves far under their side's highest say nothing, and an hour of music has many.
    let most = x.iter().fold([0f32; 2], |[u, d], v| if *v >= 0.0 { [u.max(*v), d] } else { [u, d.max(-*v)] });
    let mut sides: [Vec<Lobe>; 2] = [Vec::new(), Vec::new()];
    let mut a = 0;
    while a < x.len() {
        let up = x[a] >= 0.0;
        let mut b = a + 1;
        let mut height = libm::fabsf(x[a]);
        while b < x.len() && (x[b] >= 0.0) == up {
            height = height.max(libm::fabsf(x[b]));
            b += 1;
        }
        if height > (0.16 * most[!up as usize]).max(1e-5) {
            let (w, t, same) = (0.6 * height, 0.9 * height, 0.9999 * height);
            let (mut wide, mut top, mut run, mut now) = (0u32, 0u32, 0u32, 0u32);
            for v in &x[a..b] {
                let v = libm::fabsf(*v);
                wide += (v >= w) as u32;
                top += (v >= t) as u32;
                now = if v >= same { now + 1 } else { 0 };
                run = run.max(now);
            }
            sides[!up as usize].push(Lobe { height, wide, top, run });
        }
        a = b;
    }
    let read = |s: &[Lobe]| -> (f64, f64) {
        let peak = s.iter().fold(0.0f64, |m, l| m.max(l.height as f64));
        if peak <= 0.0 {
            return (0.0, 0.0);
        }
        let s = || s.iter().map(|l| (l.height as f64, l.wide as f64, l.top as f64, l.run as f64));
        // The height most of the loud waves end at, by the time they take: in 1 % steps.
        const STEPS: usize = 44;
        let mut at = [0.0f64; STEPS];
        let step = |h: f64| (-libm::log(h / peak) * 100.0) as usize;
        let mut high = 0.0;
        for (height, wide, ..) in s().filter(|l| l.0 > 0.5 * peak) {
            high += wide;
            if step(height) < STEPS {
                at[step(height)] += wide;
            }
        }
        let near = |c: usize| at[c.saturating_sub(2)..(c + 3).min(STEPS)].iter().sum::<f64>();
        let c = (0..STEPS).fold(0, |m, c| if near(c) > near(m) * 1.0001 { c } else { m });
        let ceiling = peak * libm::exp(-(c as f64 + 0.5) / 100.0);
        let shape = |from: f64, to: f64| {
            let (mut t, mut w) = (0.0, 0.0);
            // Six samples at least, at any rate: fewer show no shape.
            for (_, wide, top, _) in s().filter(|l| l.1 >= 6.0 && l.0 > from * ceiling && l.0 < to * ceiling) {
                t += top;
                w += wide;
            }
            if w > 0.0 { t / w } else { 0.0 }
        };
        let (mut there, mut over, mut flat) = (0.0, 0.0, 0.0);
        for (height, wide, _, run) in s().filter(|l| l.0 > 0.5 * peak) {
            if height >= 1.07 * ceiling {
                over += wide;
            } else if height > 0.94 * ceiling {
                there += wide;
            }
            // A slow wave's top holds still for a while by itself, longer in a quiet file of 16 bits.
            let own = libm::acos(1.0 - (1.0 / 32768.0 / height).clamp(1e-4, 0.5)) / 0.927;
            if run >= 3.0 && run > (0.05 + 2.0 * own) * wide && libm::fabs(height / peak - 1.0) < 0.002 {
                flat += run;
            }
        }
        let plain = (shape(0.25, 0.85) + 0.06).max(0.42);
        // A ceiling has next to nothing over it: held notes of one loudness do.
        let lid = (1.0 - 3.0 * over / there.max(1e-9)).max(0.0);
        let shaped = ((shape(0.94, 1.07) - plain) / (0.9 - plain).max(0.2)).clamp(0.0, 1.0) * there / high * lid;
        // Held notes of one loudness come close to a ceiling by themselves.
        ((shaped - 0.05).max(flat / high), high)
    };
    let ((u, nu), (d, nd)) = (read(&sides[0]), read(&sides[1]));
    if nu + nd > 0.0 { ((u * nu + d * nd) / (nu + nd)).max(0.7 * u.max(d)) } else { 0.0 }
}

/// Where the part holds notes and nothing new starts, and where it rests, in the file's samples.
struct Where {
    /// From, to and the lowest note's frequency (0 for chords and hits).
    held: Vec<(f64, f64, f64)>,
    /// The part's own sound, from its start to a little after its end.
    busy: Vec<(f64, f64)>,
}

fn places(p: &Part, off: f64, octave: i32, rate: f64) -> Where {
    let ms = rate / 1000.0;
    let n = &p.notes;
    let mut held: Vec<(f64, f64, f64)> = Vec::new();
    let mut busy: Vec<(f64, f64)> = Vec::new();
    for (i, q) in n.iter().enumerate() {
        let next = n[i + 1..].iter().map(|r| r.start).find(|s| *s > q.start + 15.0 * ms).unwrap_or(f64::INFINITY);
        let (a, b) = match p.kind {
            Kind::Percussion => (q.start + 25.0 * ms, (q.start + 160.0 * ms).min(next - 10.0 * ms)),
            _ => (q.start + 60.0 * ms, (q.start + q.len).min(next) - 25.0 * ms),
        };
        let low = if p.kind == Kind::Mono { hz(q.cents + 1200.0 * octave as f64) } else { 0.0 };
        if b > a && held.last().map_or(true, |h| a - off > h.0 + 15.0 * ms) {
            held.push((a - off, b - off, low));
        }
        let (a, b) = (q.start - off - 30.0 * ms, q.start + q.len - off + 370.0 * ms);
        match busy.last_mut() {
            Some(l) if a <= l.1 => l.1 = l.1.max(b),
            _ => busy.push((a, b)),
        }
    }
    Where { held, busy }
}

pub fn read(x: &[f32], rate: f64, part: Option<(&Part, f64, i32)>) -> Quality {
    let mut q = Quality { level: -200.0, floor: -200.0, clip: 0.0, mid: f64::NAN, air: f64::NAN, top: f64::NAN, veiled: false, wall: f64::NAN, under: f64::NAN, crest: f64::NAN, breaks: 0.0, clean: false, comb: 0.0, peak: -200.0 };
    let peak = x.iter().fold(0f32, |m, v| m.max(libm::fabsf(*v)));
    if peak <= 0.0 {
        return q;
    }
    q.peak = 20.0 * libm::log10(peak as f64);
    let ms = rate / 1000.0;
    let at = part.map(|(p, off, oct)| places(p, off, oct, rate));

    // 50 ms frames, K-weighted, and the spectrum of each.
    let hop = libm::round(50.0 * ms) as usize;
    let frames = x.len() / hop;
    let k = k_filters(rate);
    let mut s = KState::default();
    let (mut e, mut dead) = (vec![0.0f64; frames], 0usize);
    for (f, e) in e.iter_mut().enumerate() {
        let c = &x[f * hop..(f + 1) * hop];
        for v in c {
            let y = s.step(&k, *v as f64);
            *e += y * y / hop as f64;
        }
        if c.iter().all(|v| *v == 0.0) {
            dead += 1;
            *e = 0.0;
        }
    }
    // Silence round a short take is not a part of it.
    let loud = crate::quantile(&mut e.iter().copied().filter(|v| *v > 0.0).collect::<Vec<f64>>(), 0.9, 0.0);
    let playing: Vec<usize> = (0..frames).filter(|f| e[*f] > loud * 0.003).collect();
    if playing.is_empty() {
        return q;
    }
    q.level = crate::db(playing.iter().map(|f| e[*f]).sum::<f64>() / playing.len() as f64);
    // The pauses: where the part rests, or, without one, the quietest tenth.
    let mut j = 0;
    let rest: Vec<bool> = (0..frames)
        .map(|f| {
            let (a, b) = ((f * hop) as f64, ((f + 1) * hop) as f64);
            let Some(w) = &at else { return true };
            while j < w.busy.len() && w.busy[j].1 <= a {
                j += 1;
            }
            j >= w.busy.len() || w.busy[j].0 >= b
        })
        .collect();
    // A noise stays where it is: what still falls 200 ms on is the room, or the end of a note.
    let falls = |f: usize| {
        let (a, b) = if f + 4 < frames && rest[f + 4] { (f, f + 4) } else if f >= 4 && rest[f - 4] { (f - 4, f) } else { return true };
        e[b] < 0.7 * e[a]
    };
    let mut quiet: Vec<f64> = (0..frames).filter(|f| rest[*f] && e[*f] > 0.0 && !falls(*f)).map(|f| e[f]).collect();
    q.floor = if quiet.len() >= 10 {
        // Silence put in where a file was cut, padded or gated says nothing by itself.
        crate::db(crate::quantile(&mut quiet, 0.1, 0.0))
    } else if dead * hop > (0.5 * rate) as usize {
        // No other pause than that.
        -200.0
    } else {
        // A part that never rests hides its noise: the floor is then not known.
        f64::NAN
    };
    q.clean = q.level - q.floor > TOO_CLEAN_DB;

    // The highest of each frame, all but a few of them, over the level of all.
    let (mut tops, mut sum) = (Vec::with_capacity(playing.len()), 0.0);
    for f in &playing {
        let c = &x[f * hop..(f + 1) * hop];
        let (p, s) = c.iter().fold((0f32, 0f64), |(p, s), v| (p.max(libm::fabsf(*v)), s + (*v as f64) * (*v as f64)));
        tops.push(p as f64);
        sum += s;
    }
    q.crest = crate::db(libm::pow(crate::quantile(&mut tops, 0.98, 0.0), 2.0) / (sum / (playing.len() * hop) as f64));

    // The spectrum of all that is played: the walls and combs in it.
    let mut sp = Spectra::new(libm::round(42.7 * ms) as usize);
    let bin = rate / sp.size() as f64;
    let half = sp.size() / 2;
    let (mut mean, mut dbs, mut n) = (vec![0.0; half + 1], vec![0.0; half + 1], 0.0);
    let some: Vec<usize> = playing.iter().copied().filter(|f| e[*f] > loud * 0.03).collect();
    for f in some.iter().step_by((some.len() / 1200).max(1)) {
        let p = sp.at(x, (f * hop + hop / 2) as i64);
        for i in 0..=half {
            mean[i] += p[i];
            dbs[i] += crate::db(p[i] + 1e-16);
        }
        n += 1.0;
    }
    for i in 0..=half {
        mean[i] /= n;
        dbs[i] /= n;
    }
    (q.wall, q.under) = wall(&mean, bin);
    q.comb = comb(&dbs, bin);
    if q.wall.is_finite() {
        // Where a note starts or ends, all that is in it spreads far.
        let still = |f: &&usize| (f.saturating_sub(2)..=(**f + 2).min(frames - 1)).all(|g| e[g] > 0.5 * e[**f] && e[g] < 2.0 * e[**f]);
        let held: Vec<usize> = some.iter().filter(still).copied().collect();
        // A take may hold only a phrase of its part.
        let notes: Vec<(f64, f64)> = at.iter().flat_map(|w| &w.held).filter(|h| h.0 >= 0.0 && h.1 <= x.len() as f64).map(|h| (0.5 * (h.0 + h.1), h.2)).collect();
        let look = if notes.len() >= 3 { notes } else { (if held.len() >= 8 { held } else { some }).iter().map(|f| ((f * hop + hop / 2) as f64, 0.0)).collect() };
        if !cut_there(x, rate, &look, q.wall) {
            (q.wall, q.under) = (f64::NAN, f64::NAN);
        }
    }
    if let (Some(w), Some((p, _, _))) = (&at, part) {
        if p.kind != Kind::Percussion {
            ([q.mid, q.air, q.top], q.veiled) = between(x, rate, w, loud);
        }
        q.breaks = breaks(x, rate, w, p.kind);
    }
    q
}

/// A wall in a long-term spectrum: the level falls by 20 dB or more within a few hundred hertz and
/// nothing comes back above. Its frequency, and the level of the kilohertz under it against the
/// whole, dB.
fn wall(mean: &[f64], bin: f64) -> (f64, f64) {
    let at = |f: f64| ((f / bin) as usize).min(mean.len() - 1);
    let mut sum = vec![0.0; mean.len() + 1];
    for (i, v) in mean.iter().enumerate() {
        sum[i + 1] = sum[i] + v;
    }
    let level = |a: f64, b: f64| {
        let (a, b) = (at(a), at(b).max(at(a) + 1));
        crate::db((sum[b] - sum[a]) / (b - a) as f64 + 1e-18)
    };
    let end = (0.5 * bin * 2.0 * (mean.len() - 1) as f64).min(22_000.0);
    let (mut best, mut place) = (0.0, f64::NAN);
    let mut f = 3_000.0;
    // Above a wall there must be room to see that nothing is there.
    while f < TOP_HZ.min(bin * (mean.len() - 1) as f64 - 2_000.0) {
        let before = level(f - 600.0, f - 120.0);
        let drop = before - level(f + 120.0, f + 600.0);
        // Voices and loudspeakers end steeply by themselves: low down it takes more.
        if drop > best && drop > 20.0 + 15.0 * ((10_000.0 - f) / 6_000.0).clamp(0.0, 1.0) {
            // Nothing above it may come back, but for what is next to nothing.
            let (mut least, mut back, mut g) = (f64::MAX, false, f + 120.0);
            while g + 300.0 <= end {
                let v = level(g, g + 300.0);
                least = least.min(v);
                back |= v > least + 8.0 && v > before - 35.0;
                g += 150.0;
            }
            if !back {
                best = drop;
                place = f;
            }
        }
        f += bin;
    }
    if best == 0.0 {
        return (f64::NAN, f64::NAN);
    }
    // Where the fall begins, from above: 10 dB under what lies before it.
    let before = level(place - 600.0, place - 120.0) - 10.0;
    let steps = (1_000.0 / bin) as usize;
    place = (0..steps).map(|i| place + 300.0 - i as f64 * bin).find(|g| level(g - 90.0, g + 90.0) > before).unwrap_or(place);
    (place, crate::db(sum[at(place)] - sum[at(place - 1_000.0)]) - crate::db(sum[mean.len()]))
}

/// Whether something was cut off at a wall. A codec or a filter cuts through what lies between the
/// partials as well; under the last partial of a clean tone there is as little as over it. `at`:
/// where to look, and the lowest note there (0 for chords and hits).
fn cut_there(x: &[f32], rate: f64, at: &[(f64, f64)], wall: f64) -> bool {
    let mut sp = Spectra::deep(libm::round(170.0 * rate / 1000.0) as usize);
    let bin = rate / sp.size() as f64;
    let mut more: Vec<f64> = at
        .iter()
        .step_by((at.len() / 160).max(1))
        .map(|(c, low)| {
            let p = sp.at(x, libm::round(*c) as i64);
            let cell = ((if *low > 0.0 { *low } else { 250.0 }) / bin).clamp(8.0, 120.0) as usize;
            let between = |a: f64, b: f64| {
                let mut v = p[(a / bin) as usize..((b / bin) as usize).min(p.len())].to_vec();
                let mut v: Vec<f64> = v.chunks_mut(cell).map(|c| crate::quantile(c, 0.25, 0.0)).collect();
                crate::db(crate::quantile(&mut v, 0.5, 0.0))
            };
            between(wall - 1_600.0, wall - 200.0) - between(wall + 250.0, wall + 1_650.0)
        })
        .collect();
    // A dull or quiet moment has nothing to cut.
    crate::quantile(&mut more, 0.9, 0.0) > 15.0
}

/// A comb: narrow peaks over their surroundings at one even spacing, from 4.5 to 16 kHz.
fn comb(dbs: &[f64], bin: f64) -> f64 {
    let at = |f: f64| ((f / bin) as usize).min(dbs.len() - 1);
    let d = &dbs[at(4_500.0)..at(16_000.0)];
    let r: Vec<f64> = (0..d.len())
        .map(|i| {
            let mut w: Vec<f64> = d[i.saturating_sub(8)..(i + 9).min(d.len())].to_vec();
            (d[i] - crate::quantile(&mut w, 0.5, 0.0)).max(0.0).min(12.0)
        })
        .collect();
    let all: f64 = r.iter().map(|v| v * v).sum();
    if all < 1e-9 || r.iter().filter(|v| **v > 4.0).count() < 6 {
        return 0.0;
    }
    let mut best = 0.0f64;
    for lag in 8..r.len() / 4 {
        let c: f64 = r[lag..].iter().zip(&r).map(|(a, b)| a * b).sum();
        best = best.max(c / all * r.len() as f64 / (r.len() - lag) as f64);
    }
    ((best - 0.45) / 0.4).clamp(0.0, 1.0)
}

/// What lies high over held notes, dB against their sound below 5 kHz: noise between the harmonics
/// from 5 to 9 kHz and from 9 to 15.5 kHz, and everything in the latter. The middle one of all held
/// places, so that a consonant here and there says nothing, and what the rests hold taken off, so
/// that a hiss counts once.
fn between(x: &[f32], rate: f64, w: &Where, loud: f64) -> ([f64; 3], bool) {
    let ms = rate / 1000.0;
    let long = libm::round(85.0 * ms);
    let mut sp = [Spectra::new(long as usize), Spectra::new(long as usize / 2)];
    // The lower quarter of the bins in cells as wide as the harmonics lie apart.
    let valley = |sp: &mut Spectra, c: f64, low: f64| -> ([f64; 3], f64) {
        let bin = rate / sp.size() as f64;
        let p = sp.at(x, libm::round(c) as i64);
        let body = p[(100.0 / bin) as usize..(5_000.0 / bin) as usize].iter().sum::<f64>();
        let cell = ((if low > 0.0 { low } else { 250.0 }) / bin).clamp(8.0, 60.0) as usize;
        let mut out = [0.0; 3];
        for (i, (a, b)) in [(5_000.0, 9_000.0), (9_000.0, 15_500.0f64.min(0.46 * rate))].into_iter().enumerate() {
            let (a, b) = ((a / bin) as usize, (b / bin) as usize);
            let mut v = p[a..b].to_vec();
            for c in v.chunks_mut(cell) {
                // Of `n` values of a noise the lowest `k` th lies at this share of their mean.
                let (n, k) = (c.len(), (0.25 * (c.len() - 1) as f64 + 0.5) as usize);
                let share: f64 = (0..=k).map(|i| 1.0 / (n - i) as f64).sum();
                out[i] += crate::quantile(c, 0.25, 0.0) * n as f64 / share;
            }
            out[2] = p[a..b].iter().sum();
        }
        (out, body)
    };
    // What the rests hold.
    let mut rest: [Vec<f64>; 3] = Default::default();
    let mut from = 0.0;
    for b in w.busy.iter().map(|b| (b.0, b.1)).chain([(x.len() as f64, 0.0)]) {
        let mut c = from + long / 2.0;
        while c + long / 2.0 < b.0.min(x.len() as f64) && rest[0].len() < 200 {
            if x[(c - long / 2.0) as usize..(c + long / 2.0) as usize].iter().any(|v| *v != 0.0) {
                let (v, _) = valley(&mut sp[0], c, 0.0);
                for (r, v) in rest.iter_mut().zip(v) {
                    r.push(v);
                }
            }
            c += long;
        }
        from = f64::max(b.1, 0.0);
    }
    let rest = rest.map(|mut r| crate::quantile(&mut r, 0.5, 0.0));
    let held: Vec<&(f64, f64, f64)> = w.held.iter().filter(|h| h.0 >= 0.0 && h.1 < x.len() as f64 && h.1 - h.0 >= 0.45 * long).collect();
    let (mut out, mut under): ([Vec<f64>; 3], [usize; 3]) = Default::default();
    for h in held.iter().step_by((held.len() / 160).max(1)) {
        let whole = h.1 - h.0 >= long;
        let len = if whole { long } else { long / 2.0 };
        let n = (((h.1 - h.0 - len) / (0.5 * long)) as usize + 1).min(4);
        for i in 0..n {
            let c = h.0 + len / 2.0 + if n > 1 { (h.1 - h.0 - len) * i as f64 / (n - 1) as f64 } else { 0.0 };
            let (v, body) = valley(&mut sp[!whole as usize], c, h.2);
            if body > loud * 0.02 {
                for j in 0..3 {
                    let over = v[j] - 1.25 * rest[j];
                    out[j].push(crate::db(over.max(0.1 * v[j]) / body));
                    under[j] += (over < 0.1 * v[j]) as usize;
                }
            }
        }
    }
    if out[0].len() < 3 {
        return ([f64::NAN; 3], false);
    }
    let veiled = 2 * under[1] > out[1].len() && 2 * under[2] > out[2].len();
    (out.map(|mut v| crate::quantile(&mut v, 0.5, 0.0)), veiled)
}

/// Holes in held notes and clicks, a minute of playing.
fn breaks(x: &[f32], rate: f64, w: &Where, kind: Kind) -> f64 {
    let ms = libm::round(rate / 1000.0) as usize;
    let mut found = 0.0;
    let mut time = 0.0;
    for h in &w.held {
        let (a, b) = (h.0.max(0.0) as usize, (h.1.max(0.0) as usize).min(x.len()));
        if b < a + 30 * ms {
            continue;
        }
        time += (b - a) as f64;
        let s = &x[a..b];
        let e: Vec<f64> = s.chunks_exact(ms).map(|c| c.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>() / ms as f64).collect();
        let usual = crate::quantile(&mut e.clone(), 0.6, 0.0);
        if usual < 1e-10 {
            continue;
        }
        // Holes: the sound falls 40 dB within two milliseconds, and comes back as fast.
        let gone = usual * 1e-4;
        let mut i = 3;
        while i + 3 < e.len() {
            if e[i] < gone && e[i - 2] > 0.01 * usual {
                let mut j = i;
                while j < e.len() && e[j] < gone {
                    j += 1;
                }
                if j + 1 < e.len() && e[j + 1] > 0.01 * usual {
                    found += 1.0;
                }
                i = j + 1;
            } else {
                i += 1;
            }
        }
        // Clicks: one corner far over all others around it, and nothing sounding on from it.
        if kind != Kind::Percussion {
            let d: Vec<f32> = s.windows(3).map(|v| v[0] - 2.0 * v[1] + v[2]).collect();
            for c in d.chunks(10 * ms) {
                let (at, top) = c.iter().enumerate().fold((0, 0f32), |m, (i, v)| if libm::fabsf(*v) > m.1 { (i, libm::fabsf(*v)) } else { m });
                let mut o: Vec<f64> = c.iter().map(|v| libm::fabs(*v as f64)).collect();
                let most = crate::quantile(&mut o, 0.95, 0.0);
                let near = c.iter().enumerate().filter(|(i, v)| i.abs_diff(at) > ms / 6 && libm::fabsf(**v) > 0.3 * top).count();
                // A click turns back at once; the corner clipping leaves in a slow wave does not.
                let back = [at.wrapping_sub(1), at + 1].iter().filter_map(|i| c.get(*i)).any(|v| *v * c[at] < 0.0 && libm::fabsf(*v) > 0.35 * top);
                if back && top as f64 > 12.0 * most && top as f64 > 0.01 * libm::sqrt(usual) && near == 0 {
                    found += 1.0;
                }
            }
        }
    }
    if time > 0.0 { found / (time / rate / 60.0).max(0.05) } else { 0.0 }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::limit::soft_limit;
    use crate::resample::resample;
    use crate::synth::*;
    use dsp_core::biquad::{Coeffs, Kind as Filter, Params, State};

    fn tune() -> Part {
        song(60.0, 0).swap_remove(0)
    }
    fn heard(p: &Part, x: &[f32]) -> Quality {
        read(x, RATE, Some((p, 0.0, 0)))
    }
    fn map(x: &[f32], f: impl Fn(f32) -> f32) -> Vec<f32> {
        x.iter().map(|v| f(*v)).collect()
    }
    fn filter(x: &[f32], kind: Filter, freq: f64, gain_db: f64) -> Vec<f32> {
        let mut y = x.to_vec();
        State::default().process(&Coeffs::new(Params { kind, freq, q: 0.707, gain_db }, RATE), &mut y);
        y
    }
    fn top(x: &[f32]) -> f32 {
        x.iter().fold(0f32, |m, v| m.max(v.abs()))
    }

    #[test]
    fn flat_tops_are_found_at_any_level_and_nothing_else_is() {
        // As loud and as soft as someone plays.
        let x: Vec<f32> = play(&tune(), &Take::default()).iter().enumerate().map(|(i, v)| v * (0.3 + 0.7 * (i as f32 * 2.0e-5).sin().abs())).collect();
        let cut = |db: f32| {
            let c = top(&x) / 10f32.powf(db / 20.0);
            map(&x, |v| v.clamp(-c, c))
        };
        let k: Vec<f64> = [3.0, 6.0, 12.0].iter().map(|db| clipped(&cut(*db))).collect();
        eprintln!("{k:?}");
        assert!(k[0] > 0.03 && k[1] > 2.0 * k[0] && k[2] > k[1]);
        // Turned down, equalized and coded at another rate afterwards, it still is what it was.
        let later = resample(&filter(&map(&cut(6.0), |v| 0.3 * v), Filter::HighShelf, 4_000.0, -3.0), RATE, 44_100.0);
        assert!(clipped(&later) > 0.3 * k[1], "{}", clipped(&later));
        // A limiter, a bright shelf, a loud copy, few bits and silence have no flat tops.
        let mut held = map(&x, |v| v * 2.0);
        soft_limit(&mut held, None, RATE, 20.0 * (top(&x) as f64).log10());
        for y in [&x, &held, &filter(&x, Filter::HighShelf, 4_000.0, 8.0), &map(&x, |v| 4.0 * v), &map(&x, |v| (v * 512.0).round() / 512.0), &vec![0.0; 48_000]] {
            assert!(clipped(y) < 0.01, "{}", clipped(y));
        }
    }

    #[test]
    fn loudness_earns_nothing() {
        let p = tune();
        let x = play(&p, &Take::default());
        let (a, b) = (heard(&p, &x), heard(&p, &map(&x, |v| 0.1 * v)));
        for (a, b) in [(a.level - a.floor, b.level - b.floor), (a.crest, b.crest), (a.mid, b.mid), (a.air, b.air), (a.top, b.top)] {
            assert!((a - b).abs() < 0.2, "{a} {b}");
        }
        assert!((a.level - b.level - 20.0).abs() < 0.2);
    }

    #[test]
    fn fizz_is_told_from_an_amplifier_and_from_hiss() {
        let p = tune();
        let x = play(&p, &Take { noise_db: -86.0, ..Take::default() });
        let clean = heard(&p, &x);
        // Few bits: noise that comes and goes with the notes.
        let fizzy = heard(&p, &map(&x, |v| (v * 256.0).round() / 256.0));
        // A guitar amplifier: driven far, then heard through a loudspeaker that ends at 5 kHz.
        let mut amp = map(&x, |v| (12.0 * v).tanh() * 0.3);
        for _ in 0..2 {
            amp = filter(&amp, Filter::LowPass, 4_500.0, 0.0);
        }
        let amp = heard(&p, &amp);
        let hiss = heard(&p, &play(&p, &Take { noise_db: -46.0, ..Take::default() }));
        eprintln!("{clean:?}\n{fizzy:?}\n{amp:?}\n{hiss:?}");
        assert!(fizzy.air > clean.air + 20.0 && fizzy.mid > clean.mid + 15.0);
        assert!(amp.air < fizzy.air - 15.0);
        // A hiss is in the rests too: it counts there, and only there.
        assert!(hiss.veiled && hiss.level - hiss.floor < clean.level - clean.floor - 30.0);
        assert!(!fizzy.veiled);
    }

    #[test]
    fn a_wall_is_found_and_a_slope_is_none() {
        let p = tune();
        let x = play(&p, &Take { noise_db: -44.0, dull: 1.6, ..Take::default() });
        let at = |r: f64| heard(&p, &resample(&resample(&x, RATE, r), r, RATE));
        let (a, b) = (at(32_000.0), at(22_050.0));
        eprintln!("{} {}, {} {}", a.wall, a.under, b.wall, b.under);
        assert!((15_000.0..16_500.0).contains(&a.wall) && (10_000.0..11_300.0).contains(&b.wall));
        assert!(heard(&p, &x).wall.is_nan());
        assert!(heard(&p, &filter(&x, Filter::LowPass, 5_000.0, 0.0)).wall.is_nan());
        // A phrase of a part that goes on for long after it.
        let mut long = p.clone();
        for i in 1..20 {
            long.notes.extend(p.notes.iter().map(|n| crate::part::PNote { start: n.start + (i * x.len()) as f64, ..*n }));
        }
        assert!((15_000.0..16_500.0).contains(&heard(&long, &resample(&resample(&x, RATE, 32_000.0), 32_000.0, RATE)).wall));
        // A session at a low rate has no room over a wall there.
        for r in [8_000.0, 16_000.0, 22_050.0, 24_000.0] {
            assert!(read(&resample(&resample(&x, RATE, 0.95 * r), 0.95 * r, r), r, None).wall.is_nan());
        }
    }

    #[test]
    fn a_gap_between_formants_is_no_wall() {
        // Spectra drawn from corner to corner, Hz and dB.
        let found = |c: &[(f64, f64)]| {
            let at = |f: f64| c.windows(2).find(|w| f <= w[1].0).map(|w| w[0].1 + (w[1].1 - w[0].1) * (f - w[0].0) / (w[1].0 - w[0].0)).unwrap();
            wall(&(0..1025).map(|i| libm::pow(10.0, 0.1 * at(23.4375 * i as f64))).collect::<Vec<f64>>(), 23.4375).0
        };
        // A singer's formants end at 4.2 kHz, and the breath comes back at 7.
        assert!(found(&[(0.0, -50.0), (4_200.0, -50.0), (4_700.0, -100.0), (6_400.0, -100.0), (6_900.0, -75.0), (8_000.0, -75.0), (12_000.0, -110.0), (24_000.0, -110.0)]).is_nan());
        // A deep voice sinks into the room's noise at 3.2.
        assert!(found(&[(0.0, -50.0), (3_000.0, -75.0), (3_400.0, -105.0), (24_000.0, -105.0)]).is_nan());
        // A telephone cuts there, and an MP3 at 16: what is left above is next to nothing, evenly or not.
        assert!((3_200.0..3_700.0).contains(&found(&[(0.0, -50.0), (3_400.0, -60.0), (3_600.0, -110.0), (24_000.0, -110.0)])));
        assert!((15_700.0..16_300.0).contains(&found(&[(0.0, -50.0), (15_900.0, -75.0), (16_100.0, -130.0), (17_000.0, -170.0), (18_500.0, -140.0), (24_000.0, -150.0)])));
    }

    #[test]
    fn where_a_clean_tone_ends_is_no_wall() {
        // Twelve partials, nearly as loud as each other: over the last there is nothing, as over a cut.
        let p = part(Kind::Mono, (0..30).map(|i| note(i as f64, 0.9, 72.0 + (i % 3) as f64)).collect());
        let x = play(&p, &Take { noise_db: -100.0, dull: 0.3, ..Take::default() });
        assert!(heard(&p, &x).wall.is_nan() && read(&x, RATE, None).wall.is_nan());
        // The same with a breath in it, cut at the same place.
        let mut r = dsp_core::signal::Rng::new(5);
        let y: Vec<f32> = x.iter().map(|v| v + 0.003 * r.next_f64() as f32).collect();
        assert!(heard(&p, &y).wall.is_nan());
        let y = resample(&resample(&y, RATE, 14_500.0), 14_500.0, RATE);
        eprintln!("{}", heard(&p, &y).wall);
        assert!((6_500.0..7_400.0).contains(&heard(&p, &y).wall));
    }

    #[test]
    fn silence_round_a_take_changes_nothing() {
        let p = tune();
        let x = play(&p, &Take { noise_db: -50.0, ..Take::default() });
        let mut long = vec![0.0f32; 40 * 48_000];
        long.extend_from_slice(&x);
        long.resize(20 * x.len(), 0.0);
        let (a, b) = (heard(&p, &x), read(&long, RATE, Some((&p, -40.0 * RATE, 0))));
        eprintln!("{a:?}\n{b:?}");
        for (a, b) in [(a.level, b.level), (a.floor, b.floor), (a.crest, b.crest), (a.mid, b.mid), (a.air, b.air), (a.top, b.top)] {
            assert!((a - b).abs() < 0.5, "{a} {b}");
        }
        assert_eq!((a.veiled, a.clean, a.breaks), (b.veiled, b.clean, b.breaks));
        assert!((read(&x, RATE, None).level - read(&long, RATE, None).level).abs() < 0.5);
    }

    #[test]
    fn holes_and_clicks_are_counted() {
        let p = tune();
        let x = play(&p, &Take::default());
        assert_eq!(heard(&p, &x).breaks, 0.0);
        let long: Vec<usize> = p.notes.iter().filter(|n| n.len > 0.4 * RATE).map(|n| (n.start + 0.5 * n.len) as usize).step_by(2).collect();
        let (mut holes, mut clicks) = (x.clone(), x.clone());
        for a in &long {
            holes[*a..a + 500].fill(0.0);
            clicks[*a] += 0.2;
        }
        let (h, c) = (heard(&p, &holes).breaks, heard(&p, &clicks).breaks);
        eprintln!("{} {h} {c}", long.len());
        assert!(h > 5.0 && c > 5.0);
    }

    #[test]
    fn the_floor_is_what_stays_and_not_what_rings_on() {
        let p = tune();
        let x = play(&p, &Take { noise_db: -64.0, ..Take::default() });
        let mut wet = x.clone();
        for i in 1_500..wet.len() {
            wet[i] += 0.8 * wet[i - 1_500];
        }
        let (dry, wet) = (heard(&p, &x), heard(&p, &wet));
        eprintln!("{} {}, {} {}", dry.level, dry.floor, wet.level, wet.floor);
        assert!((dry.level - dry.floor - 40.0).abs() < 8.0);
        assert!(wet.floor.is_nan() || wet.floor < dry.floor + 12.0);
    }

    #[test]
    fn silence_and_evenly_spaced_peaks_are_flagged() {
        let p = &song(60.0, 0)[3];
        let x = play(p, &Take { noise_db: -60.0, ..Take::default() });
        let mut y = x.clone();
        for (i, v) in y.iter_mut().enumerate() {
            for k in 5..16 {
                *v += (0.0008 * libm::sin(2.0 * std::f64::consts::PI * 1_000.0 * k as f64 * i as f64 / RATE)) as f32;
            }
        }
        assert!(heard(p, &x).comb < 0.2 && heard(p, &y).comb > 0.6);
        let p = tune();
        let dead = play(&p, &Take { noise_db: -200.0, ..Take::default() });
        assert!(heard(&p, &map(&dead, |v| if v.abs() < 1e-7 { 0.0 } else { v })).clean);
        assert!(!heard(&p, &play(&p, &Take::default())).clean);
        assert_eq!(heard(&p, &[0.0; 96_000]).level, -200.0);
    }
}
