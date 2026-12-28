//! modules: one module per entry of the module table (docs/spec/modules/).
//! May import only dsp-core.
#![forbid(unsafe_code)]
#![no_std]

pub mod binaural;
pub mod bloom;
pub mod bloom_loom;
pub mod chain;
pub mod leveler;
pub mod loom_comp;
pub mod loudmatch;
pub mod master_eq;
pub mod master_eq_linear;
pub mod fitted;
pub mod jsmath;
pub mod maximizer;
pub mod maximizer_lufs;
pub mod metrics_song;
pub mod noise;
pub mod pitch;
pub mod pitch_graph;
pub mod pitch_guide;
pub mod quad;
pub mod reverb;
pub mod reverb_quad;
pub mod rider;
pub mod saturation;
pub mod chorus;
pub mod chorus_quad;
pub mod delay;
pub mod spectral;
pub mod sendcomp;
pub mod smart;
pub mod test_node;
pub mod tools;

pub use dsp_core::ENGINE_VERSION;
