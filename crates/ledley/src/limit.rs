//! Loudness and peaks: every file brought to one loudness, and a soft limiter that keeps peaks
//! under a ceiling without a corner.
use dsp_core::loudness;

/// Every file's loudness between the chain's steps, LUFS.
pub const WORKING_LUFS: f64 = -23.0;

pub fn lufs(l: &[f32], r: Option<&[f32]>, rate: f64) -> f64 {
    // Shorter than one block of the measure: said again until it fills two.
    let need = libm::ceil(0.8 * rate) as usize;
    if !l.is_empty() && loudness::blocks(l.len(), rate) == 0 {
        let long = |x: &[f32]| x.iter().copied().cycle().take(need).collect::<Vec<f32>>();
        return lufs(&long(l), r.map(long).as_deref(), rate);
    }
    let mut scratch = vec![0.0; loudness::blocks(l.len(), rate)];
    loudness::integrated(l, r, rate, &mut scratch)
}

pub fn scale(x: &mut [f32], db: f64) {
    let g = libm::pow(10.0, db / 20.0);
    for v in x.iter_mut() {
        *v = (*v as f64 * g) as f32;
    }
}

/// How far a peak at `db` goes down: nothing until 3 dB under the ceiling, never past it.
fn reduce(db: f64, ceiling: f64) -> f64 {
    let over = db - (ceiling - 3.0);
    if over <= 0.0 {
        0.0
    } else {
        over - 3.0 * libm::tanh(over / 3.0)
    }
}

/// Hold one or two channels under `ceiling` dBFS with one gain for both: 2 ms ahead, let go over
/// 80 ms. Returns the most it took off, in dB.
pub fn soft_limit(l: &mut [f32], mut r: Option<&mut [f32]>, rate: f64, ceiling: f64) -> f64 {
    let n = l.len();
    let ahead = libm::round(0.002 * rate) as usize;
    let low = libm::pow(10.0, (ceiling - 3.0) / 20.0);
    // The gain each sample asks for, held over the window ahead of it, then averaged over it.
    let want: Vec<f32> = (0..n)
        .map(|i| {
            let mut p = libm::fabs(l[i] as f64);
            if let Some(r) = r.as_deref() {
                p = p.max(libm::fabs(r[i] as f64));
            }
            if p <= low { 0.0 } else { reduce(20.0 * libm::log10(p), ceiling) as f32 }
        })
        .collect();
    if want.iter().all(|w| *w == 0.0) {
        return 0.0;
    }
    let mut queue: std::collections::VecDeque<usize> = std::collections::VecDeque::new();
    let fall = libm::exp(-1.0 / (0.08 * rate));
    let mut held = 0.0f64;
    let mut ring = vec![0.0f64; ahead + 1];
    let (mut sum, mut most) = (0.0f64, 0.0f64);
    for i in 0..n + ahead {
        if i < n {
            while queue.back().is_some_and(|b| want[*b] <= want[i]) {
                queue.pop_back();
            }
            queue.push_back(i);
        }
        while queue.front().is_some_and(|f| *f + ahead < i) {
            queue.pop_front();
        }
        let top = queue.front().map_or(0.0, |f| want[*f] as f64);
        held = top.max(held * fall);
        let k = i % (ahead + 1);
        sum += held - ring[k];
        ring[k] = held;
        if i >= ahead {
            let j = i - ahead;
            let g = (sum / (ahead + 1) as f64).max(0.0);
            most = most.max(g);
            if g > 1e-6 {
                let g = libm::pow(10.0, -g / 20.0);
                l[j] = (l[j] as f64 * g) as f32;
                if let Some(r) = r.as_deref_mut() {
                    r[j] = (r[j] as f64 * g) as f32;
                }
            }
        }
    }
    most
}

/// Bring a file to the working loudness, its peaks held under −1 dBFS; the limiter's loss is made
/// up so that every file ends equally loud. Silence stays as it is. Returns the gain in dB and
/// the most the limiter took off.
pub fn level(x: &mut [f32], rate: f64) -> (f64, f64) {
    let now = lufs(x, None, rate);
    if now < -100.0 {
        return (0.0, 0.0);
    }
    let mut gain = WORKING_LUFS - now;
    let peak = x.iter().fold(0.0f64, |m, v| m.max(libm::fabs(*v as f64)));
    // Nothing near the ceiling: one gain does it.
    if 20.0 * libm::log10(peak + 1e-20) + gain < -4.0 {
        scale(x, gain);
        return (gain, 0.0);
    }
    let was = x.to_vec();
    let mut most = 0.0;
    for _ in 0..4 {
        x.copy_from_slice(&was);
        scale(x, gain);
        most = soft_limit(x, None, rate, -1.0);
        let miss = WORKING_LUFS - lufs(x, None, rate);
        if libm::fabs(miss) < 0.05 {
            break;
        }
        gain += miss;
    }
    (gain, most)
}

/// What a finished stem measures.
#[derive(Clone, Copy, Debug)]
pub struct Finished {
    pub lufs: f64,
    pub peak: f64,
    pub limited: f64,
}

/// Bring a sum to `target` LUFS with its true peak at or under `ceiling` dBTP. Where that would take
/// more than 9 dB of limiting, the ceiling wins and the loudness that came out is reported.
pub fn finish(l: &mut [f32], mut r: Option<&mut [f32]>, rate: f64, target: f64, ceiling: f64) -> Finished {
    let now = lufs(l, r.as_deref(), rate);
    if now < -100.0 {
        // Too quiet to measure: left as it is, but never over the ceiling.
        let limited = soft_limit(l, r.as_deref_mut(), rate, ceiling - 0.2);
        return Finished { lufs: now, peak: loudness::true_peak(l).max(r.map_or(-200.0, |r| loudness::true_peak(r))), limited };
    }
    let (wl, wr) = (l.to_vec(), r.as_deref().map(|r| r.to_vec()));
    let tp = |l: &[f32], r: Option<&[f32]>| loudness::true_peak(l).max(r.map_or(-200.0, loudness::true_peak));
    let (mut gain, mut limited, mut under) = (target - now, 0.0, ceiling - 0.2);
    for _ in 0..8 {
        l.copy_from_slice(&wl);
        scale(l, gain);
        if let (Some(r), Some(w)) = (r.as_deref_mut(), &wr) {
            r.copy_from_slice(w);
            scale(r, gain);
        }
        limited = soft_limit(l, r.as_deref_mut(), rate, under);
        // Peaks between the samples: the limiter aims lower, so that no loudness is lost to them.
        let over = if limited > 0.0 { tp(l, r.as_deref()) - ceiling } else { 0.0 };
        if over > 0.0 {
            under -= over + 0.05;
        }
        let miss = target - lufs(l, r.as_deref(), rate);
        if (libm::fabs(miss) < 0.03 && over <= 0.0) || (limited > 9.0 && miss > 0.0) {
            break;
        }
        gain += miss;
    }
    let mut peak = tp(l, r.as_deref());
    if peak > ceiling {
        // What the sample peaks missed between samples.
        let g = ceiling - peak;
        scale(l, g);
        if let Some(r) = r.as_deref_mut() {
            scale(r, g);
        }
        peak = ceiling;
    }
    Finished { lufs: lufs(l, r.as_deref(), rate), peak, limited }
}

/// How far out a number from −1 to 1 lands when raised to a power, its side kept.
pub fn far(u: f64, power: f64) -> f64 {
    if u == 0.0 { 0.0 } else { libm::copysign(libm::pow(libm::fabs(u).min(1.0), power), u) }
}

/// Left and right gains for a pan from −1 to 1, equal in power, both 1 / √2 in the middle.
pub fn pan(p: f64) -> Vec<f64> {
    let a = (p.clamp(-1.0, 1.0) + 1.0) * core::f64::consts::FRAC_PI_4;
    vec![libm::cos(a), libm::sin(a)]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::synth::*;

    #[test]
    fn a_number_lands_as_far_out_as_its_power_says() {
        assert_eq!((far(0.0, 0.01), far(1.0, 0.1), far(-1.0, 0.1)), (0.0, 1.0, -1.0));
        assert!((far(-0.5, 1.0) + 0.5).abs() < 1e-12 && far(0.1, 0.01) > 0.97 && (far(-0.25, 0.5) + 0.5).abs() < 1e-12);
    }

    #[test]
    fn a_stretch_turned_far_up_is_held_and_not_cut_off() {
        let mut x: Vec<f32> = (0..48_000).map(|i| 2.2 * libm::sinf(i as f32 * 0.03)).collect();
        soft_limit(&mut x, None, RATE, -1.0);
        let top = x.iter().fold(0.0f32, |m, v| m.max(v.abs()));
        assert!(top <= 0.8914 && top > 0.8, "{top}");
        // Held by a gain, its top stays round: hardly any sample sits right at the ceiling.
        assert!(x.iter().filter(|v| v.abs() > 0.999 * top).count() < 48_000 / 20);
    }

    #[test]
    fn a_very_short_file_is_levelled_too() {
        let mut x: Vec<f32> = (0..14_400).map(|i| (1.4 * libm::sin(i as f64 * 0.05) * libm::exp(-(i as f64) / 4_000.0)) as f32).collect();
        let f = finish(&mut x, None, RATE, -18.0, -1.0);
        assert!((f.lufs + 18.0).abs() < 0.5 && f.peak <= -1.0, "{f:?}");
    }

    #[test]
    fn a_sum_lands_on_its_target_under_the_ceiling() {
        let s = song(60.0, 0);
        for (p, target) in [(&s[1], -18.0), (&s[3], -20.0)] {
            let mut x = play(p, &Take { secs: 15.0, ..Take::default() });
            let f = finish(&mut x, None, RATE, target, -1.0);
            eprintln!("{f:?}");
            assert!((f.lufs - target).abs() < 0.1 && f.peak <= -0.999);
        }
    }

    #[test]
    fn every_file_ends_equally_loud() {
        for p in song(60.0, 0) {
            let mut x = play(&p, &Take { secs: 15.0, ..Take::default() });
            scale(&mut x, -17.0);
            level(&mut x, RATE);
            assert!((lufs(&x, None, RATE) - WORKING_LUFS).abs() < 0.2);
            assert!(x.iter().all(|v| v.abs() <= 0.8913));
        }
    }
}
