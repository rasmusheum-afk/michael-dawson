//! The punch-in level trigger (draft pp. 31–32). The trigger sets itself from the quiet before
//! the punch area: the loudest level in the pre-roll plus 9 dB, never above −20 dB. Recording
//! keeps 50 ms before the first sound, and stops after one second of quiet plus a 0.25 s tail,
//! or at the end. Analysis runs on a mono sum (engine rule 7). Windows are in ms, rescaled.

/// The captured stretch `[start, end)` of a take with channels `l` and optional `r`, where
/// `pre_end` is the index at which the punch area starts (everything before it is pre-roll).
/// The trigger reads the mono sum (l + r) / 2. None when nothing came in louder than the
/// threshold after the pre-roll.
pub fn punch_window(l: &[f32], r: Option<&[f32]>, rate: f64, pre_end: usize) -> Option<(usize, usize)> {
    let n = match r {
        Some(r) if r.len() < l.len() => r.len(),
        _ => l.len(),
    };
    let mono = |i: usize| -> f64 {
        match r {
            Some(r) => (l[i] as f64 + r[i] as f64) * 0.5,
            None => l[i] as f64,
        }
    };
    let pre_end = if pre_end < n { pre_end } else { n };
    let mut pre_peak = 0f64;
    for i in 0..pre_end {
        let a = libm::fabs(mono(i));
        if a > pre_peak {
            pre_peak = a;
        }
    }
    let pre_db = if pre_peak > 0.0 { 20.0 * libm::log10(pre_peak) } else { -200.0 };
    let thr_db = if pre_db + 9.0 < -20.0 { pre_db + 9.0 } else { -20.0 };
    let thr = libm::pow(10.0, thr_db / 20.0);
    let keep = libm::round(0.05 * rate) as usize;
    let quiet = libm::round(1.0 * rate) as usize;
    let tail = libm::round(0.25 * rate) as usize;
    let first = (pre_end..n).find(|&i| libm::fabs(mono(i)) > thr)?;
    let start = if first > keep { first - keep } else { 0 };
    let mut last = first;
    let mut i = first;
    while i < n {
        if libm::fabs(mono(i)) > thr {
            last = i;
        } else if i - last >= quiet {
            break;
        }
        i += 1;
    }
    // One second of quiet after the last loud sample, then the tail.
    let end = if i < n { last + 1 + quiet + tail } else { n };
    Some((start, if end < n { end } else { n }))
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec;

    #[test]
    fn starts_50_ms_before_the_first_sound_and_stops_after_a_second_of_quiet() {
        let rate = 48_000.0;
        let mut x = vec![0f32; 48_000 * 6];
        for i in 0..48_000 * 2 {
            x[i] = if i % 2 == 0 { 0.001 } else { -0.001 }; // pre-roll hiss at −60 dB
        }
        for i in 120_000..150_000 {
            x[i] = 0.3; // the performance
        }
        let (s, e) = punch_window(&x, None, rate, 96_000).unwrap();
        assert_eq!(s, 120_000 - 2_400);
        assert_eq!(e, 150_000 + 48_000 + 12_000);
        // Nothing louder than the threshold: nothing recorded.
        assert_eq!(punch_window(&x[..96_000], None, rate, 48_000), None);
        // The trigger never goes above −20 dB, even after a loud pre-roll.
        let loud = vec![0.9f32; 48_000];
        assert_eq!(punch_window(&loud, None, rate, 10_000), Some((10_000 - 2_400, 48_000)));
        // A stereo take triggers on its mono sum: opposite channels cancel.
        let neg = vec![-0.9f32; 48_000];
        assert_eq!(punch_window(&loud, Some(&neg), rate, 10_000), None);
    }
}
