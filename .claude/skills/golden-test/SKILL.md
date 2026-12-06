---
name: golden-test
description: Create or check a golden-audio test: render a recipe from a generated signal, hash it, and compare across runs, worker counts and browsers. Use for any change that can alter rendered sound.
---
# Golden test

1. Generate the input in code with a fixed seed (no audio files as input).
2. Render the recipe in Rust (`cargo test`) and, from Phase 1, in the browser worker. Hash the output samples' raw bytes (little-endian f32 or f64 as the node stores them).
3. Check determinism: same hash twice, on one worker and on four, and after the cache is deleted.
4. A golden lives in `tests/golden/<node>.hash` with the recipe, engine version and date. **Ask the owner before writing or changing any file there**; a hook enforces this.
5. A changed hash is only acceptable with a new `ENGINE_VERSION`. Say so in the commit body.
6. Add a null test (bypass or Mix 0 equals input) and a measured property (spectrum, loudness or timing) where the spec names one, because a hash proves sameness, not quality.
