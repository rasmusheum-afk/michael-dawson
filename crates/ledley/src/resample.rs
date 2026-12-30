//! Bringing a recording to the session's rate: a windowed sinc, low-passed below the lower Nyquist.
use core::f64::consts::PI;

const LOBES: f64 = 32.0;

pub fn length(n: usize, from: f64, to: f64) -> usize {
    libm::round(n as f64 * to / from) as usize
}

pub fn resample(x: &[f32], from: f64, to: f64) -> Vec<f32> {
    if from == to {
        return x.to_vec();
    }
    let ratio = to / from;
    let cut = ratio.min(1.0) * 0.96;
    let half = libm::ceil(LOBES / cut) as i64;
    // The kernel is read from a fine table, straight lines between its values.
    let per = 512usize;
    let table: Vec<f64> = (0..=(half as usize + 1) * per)
        .map(|i| {
            let t = i as f64 / per as f64;
            if t >= half as f64 {
                return 0.0;
            }
            let s = if i == 0 { cut } else { libm::sin(PI * t * cut) / (PI * t) };
            let u = PI * t / half as f64;
            s * (0.42 + 0.5 * libm::cos(u) + 0.08 * libm::cos(2.0 * u))
        })
        .collect();
    let n = x.len() as i64;
    (0..length(x.len(), from, to))
        .map(|i| {
            let p = i as f64 / ratio;
            let c = libm::floor(p) as i64;
            let mut s = 0.0;
            for j in (c - half + 1).max(0)..=(c + half).min(n - 1) {
                let u = libm::fabs(j as f64 - p) * per as f64;
                let k = u as usize;
                s += x[j as usize] as f64 * (table[k] + (table[k + 1] - table[k]) * (u - k as f64));
            }
            s as f32
        })
        .collect()
}
