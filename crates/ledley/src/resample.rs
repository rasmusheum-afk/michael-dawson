//! Bringing a recording to the session's rate: a windowed sinc, low-passed below the lower Nyquist.
use core::f64::consts::PI;

const LOBES: f64 = 32.0;
/// Between two rates without a short common measure, the places between samples are read from this
/// many, straight lines between them.
const FINE: u64 = 1024;

pub fn length(n: usize, from: f64, to: f64) -> usize {
    libm::round(n as f64 * to / from) as usize
}

/// How many different places between two samples there are, when they are few, and how far apart.
fn steps(from: f64, to: f64) -> Option<(u64, u64)> {
    let (a, b) = (from as u64, to as u64);
    if a as f64 != from || b as f64 != to {
        return None;
    }
    let (mut p, mut q) = (a, b);
    while q != 0 {
        (p, q) = (q, p % q);
    }
    (b / p <= FINE).then_some((b / p, a / p))
}

pub fn resample(x: &[f32], from: f64, to: f64) -> Vec<f32> {
    let mut out = vec![0.0; length(x.len(), from, to)];
    resample_to(x, from, to, &mut out);
    out
}

/// The same into `out`, which holds `length` samples: a long file is then held only twice.
#[cfg_attr(target_arch = "wasm32", target_feature(enable = "simd128"))]
pub fn resample_to(x: &[f32], from: f64, to: f64, out: &mut [f32]) {
    if from == to {
        return out.copy_from_slice(x);
    }
    let cut = (to / from).min(1.0) * 0.96;
    let half = 4 * libm::ceil(LOBES / cut / 4.0) as usize;
    let exact = steps(from, to);
    let rows = exact.map_or(FINE, |e| e.0);
    let weight = |t: f64| {
        let u = PI * t / half as f64;
        let s = if t == 0.0 { cut } else { libm::sin(PI * t * cut) / (PI * t) };
        if libm::fabs(t) >= half as f64 { 0.0 } else { s * (0.42 + 0.5 * libm::cos(u) + 0.08 * libm::cos(2.0 * u)) }
    };
    // Row `k`: what the 2 `half` samples round a place count, `k` steps after the one in the middle.
    let table: Vec<f32> = (0..=rows).flat_map(|k| (0..2 * half).map(move |j| (j as f64 - (half - 1) as f64) - k as f64 / rows as f64)).map(|t| weight(t) as f32).collect();
    let mut ends = vec![0.0f32; 2 * half];
    for (i, o) in out.iter_mut().enumerate() {
        let (at, row, part) = match exact {
            Some((up, down)) => (i as u64 * down / up, i as u64 * down % up, 0.0),
            None => {
                let p = i as f64 * from / to;
                let (c, k) = (libm::floor(p), (p - libm::floor(p)) * FINE as f64);
                (c as u64, k as u64, (k - libm::floor(k)) as f32)
            }
        };
        let first = at as i64 - (half as i64 - 1);
        let near = if first >= 0 && first as usize + 2 * half <= x.len() {
            &x[first as usize..][..2 * half]
        } else {
            // Before the first sample and after the last there is silence.
            for (k, e) in (first..).zip(ends.iter_mut()) {
                *e = if k < 0 { 0.0 } else { x.get(k as usize).copied().unwrap_or(0.0) };
            }
            &ends[..]
        };
        let read = |row: u64| {
            // Eight sums side by side, always added in this order.
            let mut s = [0.0f32; 8];
            for (x, w) in near.chunks_exact(8).zip(table[row as usize * 2 * half..][..2 * half].chunks_exact(8)) {
                for k in 0..8 {
                    s[k] += x[k] * w[k];
                }
            }
            ((s[0] + s[4]) + (s[1] + s[5])) + ((s[2] + s[6]) + (s[3] + s[7]))
        };
        let v = read(row);
        *o = if part > 0.0 { v + part * (read(row + 1) - v) } else { v };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(hz: f64, rate: f64, n: usize) -> Vec<f32> {
        (0..n).map(|i| (0.5 * libm::sin(2.0 * PI * hz * i as f64 / rate)) as f32).collect()
    }
    /// The loudest difference, dB, away from the ends.
    fn apart(a: &[f32], b: &[f32]) -> f64 {
        20.0 * libm::log10(a[300..a.len() - 300].iter().zip(&b[300..]).map(|(a, b)| libm::fabs((*a - *b) as f64)).fold(1e-12, f64::max))
    }

    #[test]
    fn a_tone_comes_out_as_that_tone_at_every_rate() {
        for (from, to) in [(44_100.0, 48_000.0), (22_050.0, 48_000.0), (96_000.0, 48_000.0), (48_000.0, 16_000.0), (44_099.0, 48_000.0), (48_000.0, 44_100.5)] {
            for hz in [97.0, 1_000.0, 0.43 * f64::min(from, to)] {
                let y = resample(&tone(hz, from, 9_600), from, to);
                assert_eq!(y.len(), length(9_600, from, to));
                assert!(apart(&y, &tone(hz, to, y.len())) < -80.0, "{hz} Hz from {from} to {to}: {}", apart(&y, &tone(hz, to, y.len())));
            }
        }
    }

    #[test]
    fn what_the_lower_rate_cannot_hold_is_gone() {
        let y = resample(&tone(9_000.0, 48_000.0, 48_000), 48_000.0, 16_000.0);
        assert!(apart(&y, &vec![0.0; y.len()]) < -80.0);
        assert!(resample(&[], 44_100.0, 48_000.0).is_empty());
        assert_eq!(resample(&[0.5], 44_100.0, 48_000.0).len(), 1);
    }
}
