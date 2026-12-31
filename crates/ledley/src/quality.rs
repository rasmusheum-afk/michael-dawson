//! How good a recording is, apart from the playing: its noise floor, clipping, what lies above
//! 12 kHz, and signs that no microphone was involved.
use crate::detail::Read;
use crate::fft::Spectra;
use crate::part::{hz, Kind, Part};

#[derive(Clone, Copy, Debug, Default)]
pub struct Quality {
    /// The level while playing, and in its pauses, dBFS (RMS); the second NaN where it never pauses.
    pub level: f64,
    pub floor: f64,
    /// Flattened peaks a minute.
    pub clips: f64,
    /// How far what lies above 12 kHz rises over its own noise while playing, dB.
    pub air: f64,
    /// How well it follows the sound below: 0 to 1.
    pub follows: f64,
    /// Every pause is digital silence, or quieter than any microphone.
    pub clean: bool,
    /// Evenly spaced peaks in the long-term spectrum, 0 to 1: a trace some music generators leave.
    pub comb: f64,
    pub peak: f64,
}

/// Quieter pauses than this under the playing do not come from a microphone in a room.
const TOO_CLEAN_DB: f64 = 84.0;

pub fn read(x: &[f32], rate: f64, part: Option<(&Part, f64, i32, &[Read])>) -> Quality {
    let mut q = Quality { floor: -200.0, level: -200.0, ..Quality::default() };
    let peak = x.iter().fold(0f32, |m, v| m.max(libm::fabsf(*v)));
    if peak <= 0.0 {
        return q;
    }
    q.peak = 20.0 * libm::log10(peak as f64);
    // Clipping: three samples or more in a row within a hair of the file's own ceiling.
    let near = peak * 0.9995;
    let (mut run, mut clips) = (0, 0);
    for v in x {
        if libm::fabsf(*v) >= near {
            run += 1;
            if run == 3 {
                clips += 1;
            }
        } else {
            run = 0;
        }
    }
    q.clips = clips as f64 / (x.len() as f64 / rate / 60.0).max(0.05);

    // 50 ms frames: whole band, 2 to 8 kHz and above 12 kHz.
    let hop = libm::round(0.05 * rate) as usize;
    let mut sp = Spectra::new(libm::round(0.0427 * rate) as usize);
    let bin = rate / sp.size() as f64;
    let last = sp.size() / 2;
    let at = |f: f64| ((f / bin) as usize).min(last);
    let (m0, m1, h0, h1) = (at(2_000.0), at(8_000.0), at(12_000.0), at((0.46 * rate).min(18_000.0)));
    let c0 = at(4_500.0);
    let mut mean = vec![0.0; sp.size() / 2 + 1];
    let frames = x.len() / hop;
    let (mut e, mut mid, mut air) = (vec![0.0; frames], vec![0.0; frames], vec![0.0; frames]);
    let mut dead = 0usize;
    for f in 0..frames {
        let s = &x[f * hop..(f + 1) * hop];
        e[f] = s.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>() / hop as f64;
        if s.iter().all(|v| *v == 0.0) {
            dead += 1;
            continue;
        }
        let p = sp.at(x, (f * hop + hop / 2) as i64);
        mid[f] = p[m0..m1].iter().sum();
        air[f] = if h1 > h0 { p[h0..h1].iter().sum() } else { 0.0 };
        for (m, v) in mean.iter_mut().zip(p) {
            *m += crate::db(v + 1e-16);
        }
    }
    let loud = crate::quantile(&mut e.clone(), 0.9, 0.0);
    let playing: Vec<usize> = (0..frames).filter(|f| e[*f] > loud * 0.003).collect();
    if playing.is_empty() {
        return q;
    }
    q.level = crate::db(playing.iter().map(|f| e[*f]).sum::<f64>() / playing.len() as f64);
    // The pauses: where the part rests, or, without one, the quietest tenth.
    let rest = |f: usize| match part {
        Some((p, off, _, _)) => {
            let (a, b) = (off + (f * hop) as f64 - 0.12 * rate, off + ((f + 1) * hop) as f64 + 0.03 * rate);
            !p.notes.iter().any(|n| n.start < b && n.start + n.len > a - 0.25 * rate)
        }
        None => true,
    };
    let mut quiet: Vec<f64> = (0..frames).filter(|f| e[*f] > 0.0 && rest(*f)).map(|f| e[f]).collect();
    // A part that never rests hides its noise: the floor is then not known.
    q.floor = if quiet.len() < 6 { f64::NAN } else { crate::db(crate::quantile(&mut quiet, 0.1, 0.0)) };
    // Silence put in where a file was cut, padded or gated says nothing by itself: only a file with
    // no other pause than that was never near a microphone.
    q.clean = q.level - q.floor > TOO_CLEAN_DB || (dead * hop > (0.5 * rate) as usize && quiet.len() < 6);
    // Air, over what is there in the quietest frames.
    let mut lowest: Vec<f64> = air.iter().copied().filter(|v| *v > 0.0).collect();
    let base = crate::quantile(&mut lowest, 0.1, 1e-16).max(1e-13);
    let over = playing.iter().map(|f| air[*f]).sum::<f64>() / playing.len() as f64;
    q.air = (crate::db(over) - crate::db(base)).max(0.0);
    if over > 1e-12 {
        q.follows = correlation(&playing, &air, &mid).max(0.0);
        if let Some((p, off, oct, reads)) = part {
            if p.kind != Kind::Percussion {
                q.follows = 0.5 * q.follows + 0.5 * harmonic(x, rate, p, off, oct, reads);
            }
        }
    }
    // A comb: narrow peaks over their surroundings at one even spacing, from 4.5 to 16 kHz.
    let c1 = at(16_000.0f64.min(0.45 * rate));
    let d: Vec<f64> = mean[c0..c1].iter().map(|v| v / frames as f64).collect();
    let r: Vec<f64> = (0..d.len())
        .map(|i| {
            let mut w: Vec<f64> = d[i.saturating_sub(8)..(i + 9).min(d.len())].to_vec();
            (d[i] - crate::quantile(&mut w, 0.5, 0.0)).max(0.0).min(12.0)
        })
        .collect();
    let all: f64 = r.iter().map(|v| v * v).sum();
    if all > 1e-9 && r.iter().filter(|v| **v > 4.0).count() >= 6 {
        let mut best = 0.0f64;
        for lag in 8..r.len() / 4 {
            let c: f64 = r[lag..].iter().zip(&r).map(|(a, b)| a * b).sum();
            best = best.max(c / all * r.len() as f64 / (r.len() - lag) as f64);
        }
        q.comb = ((best - 0.45) / 0.4).clamp(0.0, 1.0);
    }
    q
}

fn correlation(at: &[usize], a: &[f64], b: &[f64]) -> f64 {
    let n = at.len() as f64;
    let (x, y): (Vec<f64>, Vec<f64>) = at.iter().map(|f| (crate::db(a[*f] + 1e-14), crate::db(b[*f] + 1e-14))).unzip();
    let (mx, my) = (x.iter().sum::<f64>() / n, y.iter().sum::<f64>() / n);
    let (mut c, mut vx, mut vy) = (0.0, 0.0, 0.0);
    for (p, r) in x.iter().zip(&y) {
        c += (p - mx) * (r - my);
        vx += (p - mx) * (p - mx);
        vy += (r - my) * (r - my);
    }
    if vx > 0.0 && vy > 0.0 { c / libm::sqrt(vx * vy) } else { 0.0 }
}

/// How much of what lies between 12 and 16 kHz sits on the notes' harmonics: 0 as chance has it.
fn harmonic(x: &[f32], rate: f64, p: &Part, off: f64, oct: i32, reads: &[Read]) -> f64 {
    let mut sp = Spectra::new(libm::round(0.1 * rate) as usize);
    let bin = rate / sp.size() as f64;
    let top = 16_000.0f64.min(0.46 * rate);
    let (mut s, mut n) = (0.0, 0.0);
    let good: Vec<usize> = (0..reads.len()).filter(|i| reads[*i].heard && p.notes[*i].len > 0.15 * rate).collect();
    for i in good.iter().step_by((good.len() / 40).max(1)) {
        let q = &p.notes[*i];
        let c = if reads[*i].cents.is_finite() { reads[*i].cents } else { 0.0 };
        let f0 = hz(q.cents + c + 1200.0 * oct as f64);
        if f0 < 120.0 || top <= 12_000.0 {
            continue;
        }
        let pw = sp.at(x, libm::round(q.start - off + 0.09 * rate) as i64);
        let (mut on, mut all) = (0.0, 0.0);
        for k in (12_000.0 / bin) as usize..(top / bin) as usize {
            let h = k as f64 * bin / f0;
            all += pw[k];
            if libm::fabs(h - libm::round(h)) < 0.2 {
                on += pw[k];
            }
        }
        if all > 1e-13 {
            s += ((on / all - 0.4) / 0.5).clamp(0.0, 1.0);
            n += 1.0;
        }
    }
    if n > 0.0 { s / n } else { 0.5 }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::synth::*;

    #[test]
    fn noise_clipping_dullness_and_silence_are_told_apart() {
        let p = &song(60.0, 0)[0];
        let q = |t: &Take, f: &dyn Fn(f32) -> f32| {
            let x: Vec<f32> = play(p, t).iter().map(|v| f(*v)).collect();
            read(&x, RATE, Some((p, 0.0, 0, &[])))
        };
        let good = q(&Take::default(), &|v| v);
        let hiss = q(&Take { noise_db: -45.0, ..Take::default() }, &|v| v);
        let hot = q(&Take::default(), &|v| (v * 6.0).clamp(-0.9, 0.9));
        let dead = q(&Take { noise_db: -200.0, ..Take::default() }, &|v| if v.abs() < 1e-7 { 0.0 } else { v });
        eprintln!("{good:?}\n{hiss:?}\n{hot:?}\n{dead:?}");
        assert!(hiss.level - hiss.floor < good.level - good.floor - 20.0);
        assert!(good.clips < 5.0 && hot.clips > 100.0);
        assert!(!good.clean && dead.clean);
        assert!(good.comb < 0.2);
    }

    #[test]
    fn evenly_spaced_peaks_are_flagged() {
        let p = &song(60.0, 0)[3];
        let mut x = play(p, &Take { noise_db: -60.0, ..Take::default() });
        for (i, v) in x.iter_mut().enumerate() {
            for k in 5..16 {
                *v += (0.0008 * libm::sin(2.0 * std::f64::consts::PI * 1_000.0 * k as f64 * i as f64 / RATE)) as f32;
            }
        }
        let q = read(&x, RATE, Some((p, 0.0, 0, &[])));
        eprintln!("{q:?}");
        assert!(q.comb > 0.6);
    }
}
