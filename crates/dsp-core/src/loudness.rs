//! K-weighting and loudness (draft p. 34; engine rule 7). The K filter is a high-pass at
//! 38.1 Hz (Q 0.5003) in series with a +4 dB shelf at 1682 Hz (Q 0.7072); loudness is
//! −0.691 + 10 log10(mean square), with channel powers summed.

use crate::biquad::{Coeffs, State};

pub fn k_filters(rate: f64) -> (Coeffs, Coeffs) {
    // The BS.1770 pre-filter, designed from its analogue prototype so it holds at any rate
    // (at 48 kHz it reproduces the published coefficients to about 1e-8).
    let pi = core::f64::consts::PI;
    // Shelf: +4 dB above about 1.7 kHz.
    let (f0, g, q) = (1681.974450955533, 3.999843853973347, 0.7071752369554196);
    let k = libm::tan(pi * f0 / rate);
    let vh = libm::pow(10.0, g / 20.0);
    let vb = libm::pow(vh, 0.4996667741545416);
    let a0 = 1.0 + k / q + k * k;
    let shelf = Coeffs {
        b0: (vh + vb * k / q + k * k) / a0,
        b1: 2.0 * (k * k - vh) / a0,
        b2: (vh - vb * k / q + k * k) / a0,
        a1: 2.0 * (k * k - 1.0) / a0,
        a2: (1.0 - k / q + k * k) / a0,
    };
    // High-pass at about 38 Hz.
    let (f0, q) = (38.13547087602444, 0.5003270373238773);
    let k = libm::tan(pi * f0 / rate);
    let a0 = 1.0 + k / q + k * k;
    let hp = Coeffs {
        b0: 1.0,
        b1: -2.0,
        b2: 1.0,
        a1: 2.0 * (k * k - 1.0) / a0,
        a2: (1.0 - k / q + k * k) / a0,
    };
    (hp, shelf)
}

/// One channel's K-weighting state.
#[derive(Clone, Copy, Debug, Default)]
pub struct KState {
    hp: State,
    shelf: State,
}

impl KState {
    /// K-weight one sample.
    pub fn step(&mut self, c: &(Coeffs, Coeffs), x: f64) -> f64 {
        let y = self.hp.step(&c.0, x);
        self.shelf.step(&c.1, y)
    }
}

/// Loudness in LUFS from a mean square (channel powers already summed).
pub fn lufs(mean_square: f64) -> f64 {
    -0.691 + 10.0 * libm::log10(if mean_square > 1e-20 { mean_square } else { 1e-20 })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn at_48k_the_filters_match_the_published_coefficients() {
        let (hp, sh) = k_filters(48_000.0);
        let near = |a: f64, b: f64| (a - b).abs() < 1e-7;
        assert!(near(sh.b0, 1.53512485958697) && near(sh.b1, -2.69169618940638) && near(sh.b2, 1.19839281085285));
        assert!(near(sh.a1, -1.69065929318241) && near(sh.a2, 0.73248077421585));
        assert!(near(hp.a1, -1.99004745483398) && near(hp.a2, 0.99007225036621));
    }
}
