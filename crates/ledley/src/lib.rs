//! King Ledley's engine (docs/king-ledley/spec.md). Hundreds or thousands of recordings are matched
//! to MIDI parts, measured, and run through one chain so that each part can be summed to a stem.
//! Every position is an integer sample of the session's rate; every window is in milliseconds; all
//! maths is libm's, so the same files give the same stems. Recordings are read as a mono sum.
#![forbid(unsafe_code)]

pub mod chain;
pub mod detail;
pub mod feat;
pub mod fft;
pub mod gate;
pub mod join;
pub mod limit;
pub mod matching;
pub mod part;
pub mod quality;
pub mod resample;
#[cfg(test)]
pub mod synth;
pub mod voice;

pub use libm::exp2;
pub use modules::pitch_guide::Mode;

pub(crate) fn db(power: f64) -> f64 {
    10.0 * libm::log10(power + 1e-20)
}

/// The value a share `q` of the way up a list, or `none` when it is empty.
pub(crate) fn quantile(v: &mut [f64], q: f64, none: f64) -> f64 {
    if v.is_empty() {
        return none;
    }
    v.sort_by(f64::total_cmp);
    v[(q * (v.len() - 1) as f64 + 0.5) as usize]
}
