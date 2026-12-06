//! The golden hash: FNV-1a 64 over the little-endian bytes of the f32 samples.
//! The same function exists in TypeScript (packages/graph), so a hash from a Rust test,
//! a worker and the cache can be compared directly.

pub const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
pub const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;

pub fn fnv1a_f32(samples: &[f32]) -> u64 {
    let mut h = FNV_OFFSET;
    for s in samples {
        for b in s.to_bits().to_le_bytes() {
            h ^= b as u64;
            h = h.wrapping_mul(FNV_PRIME);
        }
    }
    h
}
