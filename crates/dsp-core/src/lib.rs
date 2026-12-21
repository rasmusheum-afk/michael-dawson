//! dsp-core: the engine's own maths (engine rule 4, docs/spec/systems/engine.md).
//!
//! Every maths function goes through `libm`, never the platform's, so a render
//! gives identical bits on every machine. No allocation and no panic in the
//! render path; buffers are sized by the caller.
#![forbid(unsafe_code)]
#![no_std]

pub mod biquad;
pub mod example;
pub mod follow;
pub mod gain;
pub mod hash;
pub mod loudness;
pub mod mix;
pub mod mxf;
pub mod onsets;
pub mod panner;
pub mod pcm;
pub mod punch;
pub mod signal;
pub mod sync;

/// The engine version a project pins (draft p. 2). Bump it whenever any render can change,
/// and ask the owner before updating the golden hashes.
pub const ENGINE_VERSION: u32 = 1;
