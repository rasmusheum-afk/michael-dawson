//! Sync (draft pp. 26–28): refine how late or early a part was played against the band by
//! comparing their rhythms. Both parts arrive as mono buffers over the same span (analysis on a
//! mono sum, engine rule 7); every window is in milliseconds, so every rate gives the same answer.
//! This is analysis, not the render path, so it may allocate.
extern crate alloc;
use alloc::vec::Vec;

/// The rhythm envelope has one value per millisecond.
fn block(rate: f64) -> usize {
    let n = libm::round(rate / 1000.0);
    if n < 1.0 {
        1
    } else {
        n as usize
    }
}

/// A running mean over `n` values, centred as the Deck demo centres it (value `i` is the mean
/// of `i - n/2 .. i - n/2 + n`), with fewer values at both ends. (The demo leaves the last `n/2`
/// values at zero, which reads as a rise at the end of every part; the build does not.)
fn smooth(a: &[f64], n: usize) -> Vec<f64> {
    let mut prefix = Vec::with_capacity(a.len() + 1);
    prefix.push(0.0);
    for &v in a {
        let last = prefix[prefix.len() - 1];
        prefix.push(last + v);
    }
    let h = n / 2;
    (0..a.len())
        .map(|i| {
            let from = i.saturating_sub(h);
            let to = if from + n < a.len() { from + n } else { a.len() };
            (prefix[to] - prefix[from]) / (to - from) as f64
        })
        .collect()
}

/// The rhythm envelope of a part (p. 27, step 5): level in dB over 1 ms blocks, smoothed over
/// 8 ms, differenced over 20 ms (only rises count, clipped to 24 dB), smoothed again over 18 ms,
/// mean removed.
pub fn rhythm_env(l: &[f32], r: Option<&[f32]>, rate: f64) -> Vec<f64> {
    let b = block(rate);
    let len = match r {
        Some(r) if r.len() < l.len() => r.len(),
        _ => l.len(),
    };
    let n = len / b;
    let mut level = Vec::with_capacity(n);
    for k in 0..n {
        let mut e = 0.0;
        for i in k * b..(k + 1) * b {
            // The mono sum (engine rule 7), in f64.
            let v = match r {
                Some(r) => (l[i] as f64 + r[i] as f64) * 0.5,
                None => l[i] as f64,
            };
            e += v * v;
        }
        level.push(10.0 * libm::log10(e / b as f64 + 1e-9));
    }
    let ls = smooth(&level, 8);
    let mut f = alloc::vec![0.0; n];
    for k in 20..n {
        let d = ls[k] - ls[k - 20];
        f[k] = d.clamp(0.0, 24.0);
    }
    let mut s = smooth(&f, 18);
    if n > 0 {
        let mut m = 0.0;
        for &v in &s {
            m += v;
        }
        m /= n as f64;
        for v in s.iter_mut() {
            *v -= m;
        }
    }
    s
}

/// What the refinement found.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Refined {
    /// How much later the part should sit, in samples (sub-sample, from the parabola).
    pub shift: f64,
    /// The normalised correlation at the best lag.
    pub score: f64,
    /// The best score among lags more than 15 ms from the best (the competition).
    pub second: f64,
}

/// Refine a shift (p. 27, steps 5): the normalised cross-correlation of the band's and the
/// part's rhythm envelopes for every lag within `range` samples of `around`, the part shifted
/// later by the lag; the best lag is refined by a parabola through its neighbours. `band` and
/// `part` (left and optional right channel each, analysed on their mono sum) cover the same
/// span. None when there is no lag to try.
pub fn refine(band: (&[f32], Option<&[f32]>), part: (&[f32], Option<&[f32]>), rate: f64, around: f64, range: f64) -> Option<Refined> {
    if !(rate > 0.0 && around.is_finite() && range.is_finite() && range >= 0.0) {
        return None;
    }
    let b = block(rate) as f64;
    let r = rhythm_env(band.0, band.1, rate);
    let s = rhythm_env(part.0, part.1, rate);
    let n = if r.len() < s.len() { r.len() } else { s.len() };
    let lo = libm::round((around - range) / b) as i64;
    let hi = libm::round((around + range) / b) as i64;
    // Lags beyond twice the span compare nothing; refuse rather than allocate for them.
    if n == 0 || hi < lo || hi - lo > 2 * n as i64 {
        return None;
    }
    let mut er = 0.0;
    for &v in &r[..n] {
        er += v * v;
    }
    let mut scores: Vec<f64> = Vec::with_capacity((hi - lo + 1) as usize);
    let (mut best, mut at) = (f64::NEG_INFINITY, lo);
    for lag in lo..=hi {
        let (mut sum, mut es) = (0.0, 0.0);
        let k0 = if lag > 0 { lag } else { 0 };
        let mut k = k0;
        while k < n as i64 && k - lag < s.len() as i64 {
            let v = s[(k - lag) as usize];
            sum += r[k as usize] * v;
            es += v * v;
            k += 1;
        }
        let c = sum / libm::sqrt(er * es + 1e-12);
        scores.push(c);
        if c > best {
            best = c;
            at = lag;
        }
    }
    let i = (at - lo) as usize;
    let mut sub = at as f64;
    if i > 0 && i + 1 < scores.len() {
        let (a, bb, c) = (scores[i - 1], scores[i], scores[i + 1]);
        let d = a - 2.0 * bb + c;
        if d < 0.0 {
            sub = at as f64 + 0.5 * (a - c) / d;
        }
    }
    let mut second = -1.0;
    for (j, &c) in scores.iter().enumerate() {
        let lag = lo + j as i64;
        if (lag - at).abs() > 15 && c > second {
            second = c;
        }
    }
    Some(Refined { shift: sub * b, score: best, second })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Noise bursts (a drum-like part) at the given seconds, seeded.
    fn hits(len_s: f64, at: &[f64], rate: f64, seed: u64) -> Vec<f32> {
        let mut x = alloc::vec![0.0f32; (len_s * rate) as usize];
        let mut st = seed;
        for &t in at {
            let i0 = libm::round(t * rate) as usize;
            for k in 0..(0.08 * rate) as usize {
                if i0 + k >= x.len() {
                    break;
                }
                st ^= st << 13;
                st ^= st >> 7;
                st ^= st << 17;
                let v = (st >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0;
                x[i0 + k] += (0.7 * v * libm::exp(-(k as f64) / rate * 40.0)) as f32;
            }
        }
        x
    }

    fn check(rate: f64, late_ms: f64) {
        // A band on 0.6 s beats, with a fill between; the part plays the same beats late.
        let beats: Vec<f64> = (0..14).map(|b| 0.3 + 0.6 * b as f64).collect();
        let mut band_at = beats.clone();
        band_at.extend((0..14).filter(|b| b % 4 == 1).map(|b| 0.6 + 0.6 * b as f64));
        let part_at: Vec<f64> = beats.iter().map(|t| t + late_ms / 1000.0).collect();
        let band = hits(9.6, &band_at, rate, 7);
        let part = hits(9.6, &part_at, rate, 99);
        // The taps say about 10 ms off the truth; the refinement finds it.
        let guess = -(late_ms + 10.0) / 1000.0 * rate;
        let r = refine((&band, None), (&part, None), rate, guess, 0.05 * rate).unwrap();
        let got_ms = r.shift / rate * 1000.0;
        assert!(libm::fabs(got_ms + late_ms) < 1.0, "{got_ms} ms for {late_ms} ms late at {rate}");
        assert!(r.score > 0.3, "score {}", r.score);
    }

    #[test]
    fn finds_a_late_part_within_a_millisecond() {
        check(48_000.0, 23.0);
        check(44_100.0, 23.0);
        check(48_000.0, -12.0);
    }

    #[test]
    fn nothing_to_compare_gives_no_score() {
        let silent = alloc::vec![0.0f32; 48_000];
        let r = refine((&silent, None), (&silent, Some(&silent)), 48_000.0, 0.0, 2_400.0).unwrap();
        assert!(r.score.abs() < 1e-3);
        assert_eq!(refine((&silent, None), (&silent, None), 0.0, 0.0, 1.0), None);
        assert_eq!(refine((&[], None), (&[], None), 48_000.0, 0.0, 1.0), None);
        // A range far wider than the span is refused, not allocated for.
        assert_eq!(refine((&silent, None), (&silent, None), 48_000.0, 0.0, 1e15), None);
    }
}
