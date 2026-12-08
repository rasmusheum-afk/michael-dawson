//! A biquad filter with coefficients from the RBJ Audio EQ Cookbook, computed with libm and
//! run in 64-bit float, Direct Form I (game plan, session 4).

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    LowPass,
    HighPass,
    Peaking,
    LowShelf,
    HighShelf,
    /// Band-pass with 0 dB at the centre: the Master EQ's detector for a dynamic bell.
    BandPass,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    pub kind: Kind,
    /// Centre or corner frequency in Hz.
    pub freq: f64,
    pub q: f64,
    /// Gain in dB for Peaking and the shelves; ignored otherwise.
    pub gain_db: f64,
}

/// Normalised coefficients (a0 = 1).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Coeffs {
    pub b0: f64,
    pub b1: f64,
    pub b2: f64,
    pub a1: f64,
    pub a2: f64,
}

/// A band's frequency and width worked out once, so its gain can change often (a dynamic band)
/// without the trigonometry; `Coeffs::new` goes through it, so both give the same numbers.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shape {
    pub kind: Kind,
    cw: f64,
    alpha: f64,
}

impl Shape {
    pub fn new(kind: Kind, freq: f64, q: f64, rate: f64) -> Shape {
        let w0 = 2.0 * core::f64::consts::PI * freq / rate;
        let (sw, cw) = (libm::sin(w0), libm::cos(w0));
        Shape { kind, cw, alpha: sw / (2.0 * q) }
    }

    pub fn coeffs(&self, gain_db: f64) -> Coeffs {
        let (cw, alpha) = (self.cw, self.alpha);
        let a = libm::pow(10.0, gain_db / 40.0);
        let (b0, b1, b2, a0, a1, a2) = match self.kind {
            Kind::LowPass => ((1.0 - cw) / 2.0, 1.0 - cw, (1.0 - cw) / 2.0, 1.0 + alpha, -2.0 * cw, 1.0 - alpha),
            Kind::HighPass => ((1.0 + cw) / 2.0, -(1.0 + cw), (1.0 + cw) / 2.0, 1.0 + alpha, -2.0 * cw, 1.0 - alpha),
            Kind::BandPass => (alpha, 0.0, -alpha, 1.0 + alpha, -2.0 * cw, 1.0 - alpha),
            Kind::Peaking => (1.0 + alpha * a, -2.0 * cw, 1.0 - alpha * a, 1.0 + alpha / a, -2.0 * cw, 1.0 - alpha / a),
            Kind::LowShelf => {
                let s = 2.0 * libm::sqrt(a) * alpha;
                (
                    a * ((a + 1.0) - (a - 1.0) * cw + s),
                    2.0 * a * ((a - 1.0) - (a + 1.0) * cw),
                    a * ((a + 1.0) - (a - 1.0) * cw - s),
                    (a + 1.0) + (a - 1.0) * cw + s,
                    -2.0 * ((a - 1.0) + (a + 1.0) * cw),
                    (a + 1.0) + (a - 1.0) * cw - s,
                )
            }
            Kind::HighShelf => {
                let s = 2.0 * libm::sqrt(a) * alpha;
                (
                    a * ((a + 1.0) + (a - 1.0) * cw + s),
                    -2.0 * a * ((a - 1.0) + (a + 1.0) * cw),
                    a * ((a + 1.0) + (a - 1.0) * cw - s),
                    (a + 1.0) - (a - 1.0) * cw + s,
                    2.0 * ((a - 1.0) - (a + 1.0) * cw),
                    (a + 1.0) - (a - 1.0) * cw - s,
                )
            }
        };
        Coeffs { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 }
    }
}

impl Coeffs {
    pub fn new(p: Params, rate: f64) -> Coeffs {
        Shape::new(p.kind, p.freq, p.q, rate).coeffs(p.gain_db)
    }

    /// Analytic magnitude at `freq` Hz, for tests against the running filter.
    pub fn magnitude(&self, freq: f64, rate: f64) -> f64 {
        let w = 2.0 * core::f64::consts::PI * freq / rate;
        let (c1, s1, c2, s2) = (libm::cos(w), libm::sin(w), libm::cos(2.0 * w), libm::sin(2.0 * w));
        let (nr, ni) = (self.b0 + self.b1 * c1 + self.b2 * c2, -(self.b1 * s1 + self.b2 * s2));
        let (dr, di) = (1.0 + self.a1 * c1 + self.a2 * c2, -(self.a1 * s1 + self.a2 * s2));
        libm::sqrt((nr * nr + ni * ni) / (dr * dr + di * di))
    }
}

/// Filter state, Direct Form I in f64.
#[derive(Clone, Copy, Debug, Default)]
pub struct State {
    x1: f64,
    x2: f64,
    y1: f64,
    y2: f64,
}

impl State {
    /// Filter one sample in f64.
    #[inline]
    pub fn step(&mut self, c: &Coeffs, x: f64) -> f64 {
        let y = c.b0 * x + c.b1 * self.x1 + c.b2 * self.x2 - c.a1 * self.y1 - c.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }

    pub fn process(&mut self, c: &Coeffs, buf: &mut [f32]) {
        for s in buf.iter_mut() {
            let x = *s as f64;
            let y = c.b0 * x + c.b1 * self.x1 + c.b2 * self.x2 - c.a1 * self.y1 - c.a2 * self.y2;
            self.x2 = self.x1;
            self.x1 = x;
            self.y2 = self.y1;
            self.y1 = y;
            *s = y as f32;
        }
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec;

    const RATE: f64 = 48_000.0;

    /// Measure the running filter's gain on a steady sine, after it settles.
    fn measured(c: &Coeffs, freq: f64) -> f64 {
        let n = 48_000;
        let mut b = vec![0f32; n];
        for (i, s) in b.iter_mut().enumerate() {
            *s = libm::sin(2.0 * core::f64::consts::PI * freq * i as f64 / RATE) as f32;
        }
        State::default().process(c, &mut b);
        let tail = &b[n / 2..];
        let peak = tail.iter().fold(0f32, |m, s| m.max(s.abs()));
        peak as f64
    }

    #[test]
    fn each_kind_matches_its_analytic_magnitude() {
        for kind in [Kind::LowPass, Kind::HighPass, Kind::Peaking, Kind::LowShelf, Kind::HighShelf] {
            let c = Coeffs::new(Params { kind, freq: 1_000.0, q: 0.707, gain_db: 6.0 }, RATE);
            for f in [100.0, 1_000.0, 5_000.0] {
                let (want, got) = (c.magnitude(f, RATE), measured(&c, f));
                assert!((want - got).abs() < 2e-3, "{kind:?} at {f} Hz: analytic {want}, measured {got}");
            }
        }
    }

    #[test]
    fn peaking_at_zero_db_is_flat() {
        let c = Coeffs::new(Params { kind: Kind::Peaking, freq: 1_000.0, q: 1.0, gain_db: 0.0 }, RATE);
        for f in [50.0, 1_000.0, 15_000.0] {
            assert!((c.magnitude(f, RATE) - 1.0).abs() < 1e-12);
        }
    }
}
