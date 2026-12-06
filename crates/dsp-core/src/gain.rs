//! The gain stage: the first DSP block (game plan, session 4).

/// Decibels to a linear factor, with libm so every machine agrees.
pub fn db_to_lin(db: f64) -> f64 {
    libm::pow(10.0, db / 20.0)
}

/// Scale a buffer in place. At 0 dB the factor is exactly 1.0, so the output equals the
/// input bit for bit (Utility's proof, docs/spec/modules/utility.md).
pub fn apply(buf: &mut [f32], db: f64) {
    let g = db_to_lin(db);
    for s in buf.iter_mut() {
        *s = (*s as f64 * g) as f32;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unity_is_bit_exact() {
        let mut b = [0.1f32, -0.7, 1.0e-30, 0.999_999, -1.0];
        let before = b;
        apply(&mut b, 0.0);
        assert_eq!(b.map(f32::to_bits), before.map(f32::to_bits));
    }

    #[test]
    fn six_db_doubles_amplitude_within_rounding() {
        let mut b = [0.25f32];
        apply(&mut b, 6.020_599_913_279_624);
        assert!((b[0] - 0.5).abs() < 1e-7);
    }
}
