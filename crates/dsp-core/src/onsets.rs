//! Onsets and gaps (draft pp. 24–27): the analysis behind Snap, Quantize and Follow the music.
//! Analysis runs on a mono sum (engine rule 7). The draft's windows are given in samples at
//! 44.1 kHz; they are rescaled in milliseconds so every rate finds the same moments.
//! This is analysis, not the render path, so it may allocate.
extern crate alloc;
use alloc::vec::Vec;

/// One onset: where the hit starts (a sample index into the analysed buffer) and how much the
/// level rose there, in dB.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Onset {
    pub at: usize,
    pub rise: f64,
}

fn ms_samples(ms: f64, rate: f64) -> usize {
    let n = libm::round(ms * rate / 1000.0);
    if n < 1.0 {
        1
    } else {
        n as usize
    }
}

fn mono_at(l: &[f32], r: Option<&[f32]>, i: usize) -> f64 {
    match r {
        Some(r) => (l[i] as f64 + r[i] as f64) * 0.5,
        None => l[i] as f64,
    }
}

/// The value at a fraction of a sorted copy (nearest rank, rounded down).
fn percentile(values: &[f64], q: f64) -> f64 {
    let mut v: Vec<f64> = values.to_vec();
    // A total order (NaN from a damaged file included), so the sort is the same everywhere.
    v.sort_by(|a, b| a.total_cmp(b));
    if v.is_empty() {
        return -200.0;
    }
    let k = libm::floor(q * (v.len() - 1) as f64) as usize;
    v[k]
}

/// Onsets of a buffer (p. 25, step 3), full band: short-term energy in dB every 1.45 ms over a
/// 4.35 ms window (64 and 192 samples at 44.1 kHz). The rise at each step is the level minus the
/// lowest of the previous four steps. A candidate rises by at least `min_rise_db`, sits above a
/// floor 42 dB under the 97th-percentile level, and is the largest rise within three steps either
/// side. Its time is refined forward to where the rectified signal first passes 20 % of the local
/// peak, less 0.18 ms (8 samples at 44.1 kHz). Two onsets closer than 40 ms keep the stronger.
pub fn onsets(l: &[f32], r: Option<&[f32]>, rate: f64, min_rise_db: f64) -> Vec<Onset> {
    let n = match r {
        Some(r) if r.len() < l.len() => r.len(),
        _ => l.len(),
    };
    let hop = ms_samples(64.0 * 1000.0 / 44_100.0, rate);
    let win = ms_samples(192.0 * 1000.0 / 44_100.0, rate);
    let back = ms_samples(8.0 * 1000.0 / 44_100.0, rate);
    let gap = ms_samples(40.0, rate);
    let mut out: Vec<Onset> = Vec::new();
    if n < win {
        return out;
    }
    let steps = (n - win) / hop + 1;
    let mut level: Vec<f64> = Vec::with_capacity(steps);
    for s in 0..steps {
        let t0 = s * hop;
        let mut e = 0.0;
        for i in t0..t0 + win {
            let x = mono_at(l, r, i);
            e += x * x;
        }
        level.push(10.0 * libm::log10(e / win as f64 + 1e-12));
    }
    let floor = percentile(&level, 0.97) - 42.0;
    let mut rise: Vec<f64> = Vec::with_capacity(steps);
    for s in 0..steps {
        let mut low = level[s];
        let from = if s >= 4 { s - 4 } else { 0 };
        for k in from..s {
            if level[k] < low {
                low = level[k];
            }
        }
        rise.push(if s == 0 { 0.0 } else { level[s] - low });
    }
    for s in 1..steps {
        if rise[s] < min_rise_db || level[s] < floor {
            continue;
        }
        let a = if s >= 3 { s - 3 } else { 0 };
        let b = if s + 3 < steps { s + 3 } else { steps - 1 };
        // The largest rise nearby; on a tie the earliest step wins.
        let mut best = true;
        for k in a..=b {
            if k != s && (rise[k] > rise[s] || (rise[k] == rise[s] && k < s)) {
                best = false;
                break;
            }
        }
        if !best {
            continue;
        }
        // Walk from the step before, whose window still holds the quiet before the hit, so the
        // onset can land where the hit starts rather than where this step's window starts.
        let t0 = if s >= 1 { (s - 1) * hop } else { 0 };
        let mut peak = 0.0;
        for i in t0..s * hop + win {
            let x = libm::fabs(mono_at(l, r, i));
            if x > peak {
                peak = x;
            }
        }
        let mut at = t0;
        while at < s * hop + win && libm::fabs(mono_at(l, r, at)) < 0.2 * peak {
            at += 1;
        }
        let at = if at >= back { at - back } else { 0 };
        let o = Onset { at, rise: rise[s] };
        match out.last_mut() {
            Some(prev) if at < prev.at + gap => {
                if o.rise > prev.rise {
                    *prev = o;
                }
            }
            _ => out.push(o),
        }
    }
    out
}

/// What Quantize needs to know about a clip's audio (p. 26): the gaps between its notes, as
/// `[start, end)` runs, and where the sound ends. Measured in 5 ms blocks in dB; a block is
/// silent more than 40 dB below the 98th-percentile level; a run of silent blocks at least
/// 90 ms long that does not touch the start or the end is a gap.
pub fn gaps(l: &[f32], r: Option<&[f32]>, rate: f64) -> Vec<(usize, usize)> {
    let n = match r {
        Some(r) if r.len() < l.len() => r.len(),
        _ => l.len(),
    };
    let block = ms_samples(5.0, rate);
    let min_gap = ms_samples(90.0, rate);
    let blocks = n / block;
    let mut out = Vec::new();
    if blocks < 3 {
        return out;
    }
    let mut level: Vec<f64> = Vec::with_capacity(blocks);
    for b in 0..blocks {
        let mut e = 0.0;
        for i in b * block..(b + 1) * block {
            let x = mono_at(l, r, i);
            e += x * x;
        }
        level.push(10.0 * libm::log10(e / block as f64 + 1e-12));
    }
    let quiet = percentile(&level, 0.98) - 40.0;
    let mut b = 0;
    while b < blocks {
        if level[b] >= quiet {
            b += 1;
            continue;
        }
        let start = b;
        while b < blocks && level[b] < quiet {
            b += 1;
        }
        let (s, e) = (start * block, b * block);
        if start > 0 && b < blocks && e - s >= min_gap {
            out.push((s, e));
        }
    }
    out
}

/// Where a piece's sound ends (p. 26): the end of the last 1 ms block whose peak is above 0.004.
/// 0 when it never is.
pub fn audible_end(l: &[f32], r: Option<&[f32]>, rate: f64) -> usize {
    let n = match r {
        Some(r) if r.len() < l.len() => r.len(),
        _ => l.len(),
    };
    let block = ms_samples(1.0, rate);
    let mut end = 0;
    let mut b = 0;
    while b * block < n {
        let to = if (b + 1) * block < n { (b + 1) * block } else { n };
        for i in b * block..to {
            if libm::fabs(mono_at(l, r, i)) > 0.004 {
                end = to;
                break;
            }
        }
        b += 1;
    }
    end
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec;

    /// Clicks of decaying noise-free tone at the given starts, in silence.
    fn hits(n: usize, starts: &[usize], rate: f64) -> Vec<f32> {
        let mut x = vec![0f32; n];
        for &s in starts {
            for k in 0..(rate * 0.08) as usize {
                if s + k < n {
                    let t = k as f64 / rate;
                    x[s + k] = (0.8 * libm::exp(-t * 40.0) * libm::sin(2.0 * core::f64::consts::PI * 220.0 * t)) as f32;
                }
            }
        }
        x
    }

    #[test]
    fn finds_each_hit_within_a_millisecond_at_44_1_and_48_khz() {
        for rate in [44_100.0, 48_000.0] {
            let starts = [(0.25 * rate) as usize, (0.7 * rate) as usize, (1.3 * rate) as usize];
            let x = hits((2.0 * rate) as usize, &starts, rate);
            let o = onsets(&x, None, rate, 12.0);
            assert_eq!(o.len(), 3, "rate {rate}: {o:?}");
            for (a, &s) in o.iter().zip(starts.iter()) {
                let d = a.at as i64 - s as i64;
                assert!(d.abs() <= (rate / 1000.0) as i64, "rate {rate}: onset at {} for a hit at {s}", a.at);
            }
        }
    }

    #[test]
    fn places_a_hit_within_the_back_off_wherever_it_falls_inside_a_hop() {
        for rate in [44_100.0, 48_000.0, 96_000.0] {
            let hop = ms_samples(64.0 * 1000.0 / 44_100.0, rate);
            let back = ms_samples(8.0 * 1000.0 / 44_100.0, rate) as i64;
            for off in 0..hop {
                let s = (0.5 * rate) as usize + off;
                let x = hits((1.0 * rate) as usize, &[s], rate);
                let o = onsets(&x, None, rate, 12.0);
                assert_eq!(o.len(), 1, "rate {rate} offset {off}");
                let d = o[0].at as i64 - s as i64;
                assert!(d >= -(back + 1) && d <= 3, "rate {rate} offset {off}: error {d}");
            }
        }
    }

    #[test]
    fn keeps_the_stronger_of_two_onsets_closer_than_40_ms_and_hears_nothing_in_silence() {
        let rate = 48_000.0;
        let x = hits(96_000, &[24_000, 24_000 + 960], rate); // 20 ms apart
        assert_eq!(onsets(&x, None, rate, 12.0).len(), 1);
        assert!(onsets(&vec![0f32; 48_000], None, rate, 12.0).is_empty());
    }

    #[test]
    fn finds_gaps_of_90_ms_or_more_between_notes_but_not_at_the_ends() {
        let rate = 48_000.0;
        // Notes at 0.1, 0.5 and 0.62 s: the 0.1 → 0.5 gap is long, 0.5 → 0.62 is too short.
        let x = hits(48_000, &[4_800, 24_000, 29_760], rate);
        let g = gaps(&x, None, rate);
        assert_eq!(g.len(), 1, "{g:?}");
        assert!(g[0].0 > 4_800 && g[0].1 <= 24_000);
        let end = audible_end(&x, None, rate);
        assert!(end > 29_760 && end < 48_000);
    }
}
