//! Prints the test node's hash for a proposed golden. Writing it into tests/golden/ is the
//! owner's call (golden-test skill). Run: cargo run -q -p modules --example golden_hash
use dsp_core::hash::fnv1a_f32;
use modules::test_node::{render, Recipe};

fn main() {
    let r = Recipe::GOLDEN;
    let mut b = vec![0f32; r.length as usize];
    render(&r, &mut b);
    println!("engine={}", modules::ENGINE_VERSION);
    println!("hash={:016x}", fnv1a_f32(&b));
}
