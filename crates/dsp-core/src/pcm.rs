//! Writing samples as integer PCM for Export (draft p. 3; docs/spec/panels/export.md). Whenever
//! the bit depth is lowered the signal is dithered: triangular (TPDF) noise of ±1 LSB from a
//! seeded generator, so the same export gives the same bytes. Values outside full scale clip.

use crate::signal::Rng;

/// Interleave `l` and `r` (or `l` alone when `r` is None) into little-endian PCM of `bits`
/// (16 or 24) in `out`. Returns false and writes nothing if `out` has the wrong length or the
/// bit depth is not 16 or 24.
pub fn write_pcm(l: &[f32], r: Option<&[f32]>, bits: u32, seed: u64, out: &mut [u8]) -> bool {
    let bytes = match bits {
        16 => 2,
        24 => 3,
        _ => return false,
    };
    let ch = if r.is_some() { 2 } else { 1 };
    if out.len() != l.len() * ch * bytes || r.map_or(false, |r| r.len() != l.len()) {
        return false;
    }
    let full = (1i64 << (bits - 1)) as f64;
    let (lo, hi) = (-(1i64 << (bits - 1)), (1i64 << (bits - 1)) - 1);
    let mut rng = Rng::new(seed);
    let mut at = 0usize;
    for i in 0..l.len() {
        for c in 0..ch {
            let x = if c == 0 { l[i] } else { r.map_or(0.0, |r| r[i]) } as f64;
            let d = 0.5 * (rng.next_f64() + rng.next_f64()); // TPDF, ±1 LSB
            let mut q = libm::floor(x * full + d + 0.5) as i64;
            if q < lo {
                q = lo;
            }
            if q > hi {
                q = hi;
            }
            for b in 0..bytes {
                out[at + b] = ((q >> (8 * b)) & 0xff) as u8;
            }
            at += bytes;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec;

    #[test]
    fn writes_dithered_pcm_that_reads_back_close_and_repeats_exactly() {
        let l: vec::Vec<f32> = (0..1000).map(|i| 0.5 * libm::sin(i as f64 * 0.05) as f32).collect();
        let r: vec::Vec<f32> = l.iter().map(|x| -x).collect();
        let mut a = vec![0u8; 1000 * 2 * 3];
        let mut b = vec![0u8; 1000 * 2 * 3];
        assert!(write_pcm(&l, Some(&r), 24, 1, &mut a));
        assert!(write_pcm(&l, Some(&r), 24, 1, &mut b));
        assert_eq!(a, b);
        for i in 0..1000 {
            let v = (a[i * 6] as i32) | ((a[i * 6 + 1] as i32) << 8) | ((a[i * 6 + 2] as i8 as i32) << 16);
            assert!((v as f64 / 8_388_608.0 - l[i] as f64).abs() < 2.5 / 8_388_608.0);
        }
        // Full scale clips instead of wrapping.
        let mut c = vec![0u8; 2];
        assert!(write_pcm(&[1.5], None, 16, 1, &mut c));
        assert_eq!(i16::from_le_bytes([c[0], c[1]]), i16::MAX);
        assert!(!write_pcm(&[0.0], None, 12, 1, &mut c));
    }
}
