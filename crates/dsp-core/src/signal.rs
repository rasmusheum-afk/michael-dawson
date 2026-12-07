//! Generated reference signals. Inputs are made in code with a stored seed, never read from
//! audio files (golden-test skill; engine rule 4).

/// xorshift64*: a small seeded generator. The seed lives in the recipe.
#[derive(Clone, Copy, Debug)]
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Rng {
        Rng(if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed })
    }
    /// Uniform in [-1, 1).
    pub fn next_f64(&mut self) -> f64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        let v = self.0.wrapping_mul(0x2545_F491_4F6C_DD1D);
        (v >> 11) as f64 / (1u64 << 52) as f64 - 1.0
    }
}

/// The fixed test signal: a 220 Hz sine at −12 dBFS, a 3.5 kHz sine at −18 dBFS and seeded
/// noise at −30 dBFS. Sample i depends only on i, the rate and the seed.
pub fn test_signal(out: &mut [f32], rate: f64, seed: u64) {
    let mut rng = Rng::new(seed);
    let tau = 2.0 * core::f64::consts::PI;
    for (i, s) in out.iter_mut().enumerate() {
        let t = i as f64 / rate;
        let v = 0.251_188_643 * libm::sin(tau * 220.0 * t)
            + 0.125_892_541 * libm::sin(tau * 3_500.0 * t)
            + 0.031_622_777 * rng.next_f64();
        *s = v as f32;
    }
}

/// libm's sine, re-exported so crates above dsp-core never reach for platform maths.
pub fn sin(x: f64) -> f64 {
    libm::sin(x)
}

/// libm's cosine.
pub fn cos(x: f64) -> f64 {
    libm::cos(x)
}

/// libm's square root.
pub fn sqrt(x: f64) -> f64 {
    libm::sqrt(x)
}
