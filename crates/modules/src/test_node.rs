//! The Phase 1 test node: a generated signal through a biquad and a gain stage.
//! It exists to prove the render graph, the cache and determinism before any real module
//! (game plan, sessions 4 and 5). It is not a module of the product.

use dsp_core::biquad::{Coeffs, Kind, Params, State};
use dsp_core::{gain, signal};

/// Everything the render reads. Same recipe + same engine version = same bits.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Recipe {
    pub seed: u64,
    pub rate: u32,
    /// Length in samples (engine rule 1).
    pub length: u32,
    pub filter: Params,
    pub gain_db: f64,
}

impl Recipe {
    /// The recipe whose hash is the first golden (tests/golden/test-node.golden).
    pub const GOLDEN: Recipe = Recipe {
        seed: 42,
        rate: 48_000,
        length: 48_000,
        filter: Params { kind: Kind::Peaking, freq: 1_000.0, q: 0.707, gain_db: 6.0 },
        gain_db: -3.0,
    };
}

/// Render the node into `out`. Fills `min(recipe.length, out.len())` samples.
pub fn render(recipe: &Recipe, out: &mut [f32]) {
    let n = (recipe.length as usize).min(out.len());
    let out = &mut out[..n];
    let rate = recipe.rate as f64;
    signal::test_signal(out, rate, recipe.seed);
    let c = Coeffs::new(recipe.filter, rate);
    State::default().process(&c, out);
    gain::apply(out, recipe.gain_db);
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use dsp_core::hash::fnv1a_f32;
    use std::{format, string::String, vec};

    const GOLDEN_PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/golden/test-node.golden");

    fn golden_field(key: &str) -> String {
        let file = std::fs::read_to_string(GOLDEN_PATH)
            .unwrap_or_else(|_| panic!("{GOLDEN_PATH} is missing; it is written only with the owner's yes"));
        file.lines()
            .find_map(|l| l.strip_prefix(key))
            .unwrap_or_else(|| panic!("tests/golden/test-node.golden has no {key} line"))
            .trim()
            .into()
    }

    fn render_hash(r: &Recipe) -> String {
        let mut b = vec![0f32; r.length as usize];
        render(r, &mut b);
        format!("{:016x}", fnv1a_f32(&b))
    }

    #[test]
    fn same_hash_on_ten_runs() {
        let first = render_hash(&Recipe::GOLDEN);
        for _ in 0..9 {
            assert_eq!(render_hash(&Recipe::GOLDEN), first);
        }
    }

    #[test]
    #[ignore = "waiting for the owner to approve tests/golden/test-node.golden"]
    fn matches_the_golden_for_this_engine_version() {
        assert_eq!(
            golden_field("engine="),
            format!("{}", crate::ENGINE_VERSION),
            "the golden was recorded for another engine version; ask the owner before re-recording"
        );
        assert_eq!(
            render_hash(&Recipe::GOLDEN),
            golden_field("hash="),
            "the render changed: bump ENGINE_VERSION and ask the owner before re-recording"
        );
    }

    #[test]
    fn a_different_seed_changes_the_hash() {
        let r = Recipe { seed: 43, ..Recipe::GOLDEN };
        assert_ne!(render_hash(&r), render_hash(&Recipe::GOLDEN));
    }

    #[test]
    fn renders_whole_samples_at_44_1_and_48_khz() {
        for rate in [44_100, 48_000] {
            let r = Recipe { rate, length: rate, ..Recipe::GOLDEN };
            let mut b = vec![0f32; r.length as usize];
            render(&r, &mut b);
            assert!(b.iter().all(|s| s.is_finite() && s.abs() < 1.0));
        }
    }
}
