//! dsp-core: the engine's own maths (engine rule 4, docs/spec/systems/engine.md).
//!
//! Every maths function goes through `libm`, never the platform's, so a render
//! gives identical bits on every machine. No allocation and no panic in the
//! render path; buffers are sized at setup.
#![forbid(unsafe_code)]

/// The engine version a project pins (draft p. 2). Bump it whenever any render can change.
pub const ENGINE_VERSION: u32 = 0;

#[cfg(test)]
mod tests {
    #[test]
    fn libm_is_the_maths() {
        // Placeholder proving the crate builds against libm. Phase 1 adds the gain stage,
        // the biquad and the first golden hash.
        assert_eq!(libm::sqrt(4.0), 2.0);
    }
}
