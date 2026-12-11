//! Loudness matching for a rendered Saturation (design chat pp. 24–25, owner: "any setting ...
//! yield the same short time LUFS readings"; demo `reference/demos/saturator-demo.html`,
//! `matchLoud`). The output is measured against the input as BS.1770 loudness (K-weighting,
//! the channels' powers summed, 100 ms blocks): either every short-term (3 s) window, through a
//! gain curve smoothed over ±0.5 s and moving linearly between block centres, or the gated
//! integrated loudness of the whole clip, as one gain. Up to four passes (two for the whole
//! clip), stopping once within 0.03 LU. Gains are held to ±30 dB. 64-bit, no clock, no
//! randomness. Block lengths are 100 ms at the project's rate (engine rule 1).
extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;
use core::f64::consts::PI;

/// The two K-weighting biquads at `rate`: [b0, b1, b2, a1, a2] each (BS.1770-4, as the demo).
fn kw(rate: f64) -> [[f64; 5]; 2] {
    let k1 = libm::tan(PI * 1681.974450955533 / rate);
    let q1 = 0.7071752369554196;
    let vh = libm::pow(10.0, 3.999843853973347 / 20.0);
    let vb = libm::pow(vh, 0.4996667741545416);
    let a01 = 1.0 + k1 / q1 + k1 * k1;
    let k2 = libm::tan(PI * 38.13547087602444 / rate);
    let q2 = 0.5003270373238773;
    let a02 = 1.0 + k2 / q2 + k2 * k2;
    [
        [(vh + vb * k1 / q1 + k1 * k1) / a01, 2.0 * (k1 * k1 - vh) / a01, (vh - vb * k1 / q1 + k1 * k1) / a01, 2.0 * (k1 * k1 - 1.0) / a01, (1.0 - k1 / q1 + k1 * k1) / a01],
        [1.0, -2.0, 1.0, 2.0 * (k2 * k2 - 1.0) / a02, (1.0 - k2 / q2 + k2 * k2) / a02],
    ]
}

fn lufs(m: f64) -> f64 {
    if m > 0.0 { -0.691 + 10.0 * libm::log10(m) } else { f64::NEG_INFINITY }
}

/// Short-term loudness per 100 ms block and the gated integrated loudness.
pub struct Loudness {
    pub st: Vec<f64>,
    pub int: f64,
    pub block: usize,
}

/// The 100 ms block at `rate`, in whole samples (engine rule 1): the one place it is worked out.
pub fn block_len(rate: f64) -> usize {
    (libm::round(rate / 10.0) as usize).max(1)
}

/// Measure channels of equal length.
pub fn measure(chs: &[&[f32]], rate: f64) -> Loudness {
    let bl = block_len(rate);
    let n = chs.iter().map(|c| c.len()).min().unwrap_or(0);
    let nb = n / bl;
    let mut e = vec![0.0f64; nb];
    let [a, b] = kw(rate);
    for x in chs {
        let (mut x1, mut x2, mut y1, mut y2, mut u1, mut u2, mut v1, mut v2) = (0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64);
        for (k, ek) in e.iter_mut().enumerate() {
            let mut s = 0.0;
            for &xs in &x[k * bl..(k + 1) * bl] {
                let xi = if xs.is_finite() { xs as f64 } else { 0.0 };
                let y = a[0] * xi + a[1] * x1 + a[2] * x2 - a[3] * y1 - a[4] * y2;
                x2 = x1;
                x1 = xi;
                y2 = y1;
                y1 = y;
                let v = b[0] * y + b[1] * u1 + b[2] * u2 - b[3] * v1 - b[4] * v2;
                u2 = u1;
                u1 = y;
                v2 = v1;
                v1 = v;
                s += v * v;
            }
            *ek += s / bl as f64;
        }
    }
    let mut pre = vec![0.0f64; nb + 1];
    for k in 0..nb {
        pre[k + 1] = pre[k] + e[k];
    }
    let st = (0..nb)
        .map(|k| {
            let (lo, hi) = (k.saturating_sub(15), (k + 15).min(nb));
            lufs((pre[hi] - pre[lo]) / (hi - lo) as f64)
        })
        .collect();
    // Gated integrated: 400 ms blocks every 100 ms, absolute gate −70, relative gate −10 LU.
    let mut g: Vec<f64> = Vec::new();
    let mut k = 0;
    while k + 4 <= nb {
        let m = (pre[k + 4] - pre[k]) / 4.0;
        if lufs(m) > -70.0 {
            g.push(m);
        }
        k += 1;
    }
    let mut int = f64::NEG_INFINITY;
    if !g.is_empty() {
        let mean = |a: &[f64]| a.iter().sum::<f64>() / a.len() as f64;
        let rel = lufs(mean(&g)) - 10.0;
        let h: Vec<f64> = g.iter().copied().filter(|m| lufs(*m) > rel).collect();
        if !h.is_empty() {
            int = lufs(mean(&h));
        }
    }
    Loudness { st, int, block: bl }
}

/// Apply a gain curve in dB per block, linear between block centres.
fn apply(out: &mut [&mut [f32]], d: &[f64], bl: usize) {
    let nb = d.len();
    if nb == 0 {
        return;
    }
    let g: Vec<f64> = d.iter().map(|v| libm::pow(10.0, v / 20.0)).collect();
    let at = |k: i64| g[k.clamp(0, nb as i64 - 1) as usize];
    for x in out.iter_mut() {
        for (i, s) in x.iter_mut().enumerate() {
            let t = (i as f64 - bl as f64 / 2.0) / bl as f64;
            let k = libm::floor(t) as i64;
            let f = t - k as f64;
            let (a, b) = (at(k), at(k + 1));
            *s = (*s as f64 * (a + (b - a) * f)) as f32;
        }
    }
}

/// Make `out` as loud as `input` (equal channel counts and lengths): every short-term window,
/// or the whole clip when `whole`. Returns the output's loudness afterwards.
pub fn match_loudness(input: &[&[f32]], out: &mut [&mut [f32]], rate: f64, whole: bool) -> Loudness {
    let inl = measure(input, rate);
    let mut o = measure(&out.iter().map(|c| &c[..]).collect::<Vec<_>>(), rate);
    let nb = inl.st.len().min(o.st.len());
    if nb == 0 {
        return o;
    }
    for pass in 0..(if whole { 2 } else { 4 }) {
        let mut d = vec![0.0f64; nb];
        if !whole {
            let mut have: Option<f64> = None;
            let mut first: Option<usize> = None;
            for k in 0..nb {
                let (a, b) = (inl.st[k], o.st[k]);
                if a > -70.0 && b > -70.0 {
                    d[k] = a - b;
                    have = Some(d[k]);
                    first.get_or_insert(k);
                } else if let Some(h) = have {
                    d[k] = h;
                }
            }
            match first {
                None => d.iter_mut().for_each(|v| *v = 0.0),
                Some(f0) => {
                    let v0 = d[f0];
                    d[..f0].iter_mut().for_each(|v| *v = v0);
                }
            }
            let c = d.clone();
            for k in 0..nb {
                let (lo, hi) = (k.saturating_sub(5), (k + 5).min(nb - 1));
                d[k] = c[lo..=hi].iter().sum::<f64>() / (hi - lo + 1) as f64;
            }
        } else {
            let v = if inl.int.is_finite() && o.int.is_finite() { inl.int - o.int } else { 0.0 };
            d.iter_mut().for_each(|x| *x = v);
        }
        let mut big: f64 = 0.0;
        for v in d.iter_mut() {
            *v = v.clamp(-30.0, 30.0);
            big = big.max(v.abs());
        }
        if pass > 0 && big < 0.03 {
            break;
        }
        apply(out, &d, inl.block);
        o = measure(&out.iter().map(|c| &c[..]).collect::<Vec<_>>(), rate);
    }
    o
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;

    fn sine(n: usize, f: f64, rate: f64, amp: f64) -> Vec<f32> {
        (0..n).map(|i| (amp * libm::sin(2.0 * PI * f * i as f64 / rate)) as f32).collect()
    }

    #[test]
    fn a_full_scale_997_hz_sine_reads_minus_3_lufs_at_both_rates() {
        for rate in [44_100.0, 48_000.0] {
            let x = sine(rate as usize * 5, 997.0, rate, 1.0);
            let l = measure(&[&x], rate);
            assert!((l.int + 3.01).abs() < 0.05, "{rate}: {}", l.int);
        }
    }

    #[test]
    fn short_term_matching_follows_the_input_and_whole_clip_keeps_the_dynamics() {
        let rate = 48_000.0;
        // A level that steps up 6 dB halfway, and an output 9 dB too loud and compressed (flat).
        let n = rate as usize * 12;
        let mut x = sine(n, 220.0, rate, 0.1);
        for v in x[n / 2..].iter_mut() {
            *v *= 2.0;
        }
        let flat = sine(n, 220.0, rate, 0.4);
        let mut y = flat.clone();
        let o = match_loudness(&[&x], &mut [&mut y[..]], rate, false);
        let i = measure(&[&x], rate);
        for k in [30, 40, 90, 100] {
            assert!((o.st[k] - i.st[k]).abs() < 0.3, "block {k}: {} against {}", o.st[k], i.st[k]);
        }
        let mut z = flat.clone();
        let w = match_loudness(&[&x], &mut [&mut z[..]], rate, true);
        assert!((w.int - i.int).abs() < 0.05);
        assert!((w.st[30] - w.st[100]).abs() < 0.1, "one gain for the whole clip keeps the flat output flat");
    }

    #[test]
    fn silence_and_the_same_bits_twice() {
        let rate = 44_100.0;
        let x = std::vec![0f32; 44_100 * 2];
        let mut y = x.clone();
        match_loudness(&[&x], &mut [&mut y[..]], rate, false);
        assert_eq!(x, y);
        let a = sine(44_100 * 4, 300.0, rate, 0.2);
        let (mut p, mut q) = (sine(44_100 * 4, 300.0, rate, 0.5), sine(44_100 * 4, 300.0, rate, 0.5));
        match_loudness(&[&a], &mut [&mut p[..]], rate, false);
        match_loudness(&[&a], &mut [&mut q[..]], rate, false);
        assert_eq!(p, q);
    }
}
