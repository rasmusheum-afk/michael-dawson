---
paths:
  - "crates/**"
  - "packages/graph/**"
  - "packages/audio/**"
  - "packages/features/**"
---
# DSP and engine rules

Numbered as in the build prompt (section 5) so reviews can cite them. Spec: `docs/spec/systems/engine.md`.

1. **Samples.** Every position, length and offset is an integer number of samples. The sample rate is a parameter. Every window and hop is written in milliseconds and rescaled per rate (p. 38).
2. **Pure engine.** Engine and feature functions read the project and the audio and nothing else. Only the interface reads and writes the store (p. 38).
3. **Exactness.** A piece starts at `round(t × rate)` and has length `round(end × rate) − start`. Joins touch exactly: no gap, no doubled sample, no half-sample step (pp. 23–24).
4. **Determinism.** Same recipe + same engine version = identical bits. DSP uses `dsp-core` maths (libm) in WebAssembly, never JavaScript `Math`. No clock, no unseeded randomness, fixed summation order. Seeds live in the recipe (p. 67).
5. **Precision.** 64-bit float where the draft says so (the Reverb), oversampled modulation, linear-phase filters for every split (p. 67).
6. **Audio path.** The worklet never allocates or waits. Parameter changes are smoothed; joins and edits are click-free. Blocks are 128 frames, with a ring buffer where a module needs more.
7. **Mono, stereo, binaural.** Analysis on a mono sum, except loudness, which sums K-weighted channel powers. MXF's read paths, phase offset and blend run identically on every channel (p. 38).

Rust: no `unsafe` outside the thin WebAssembly boundary. No panic and no allocation in the render path; size buffers at setup.

Any change that can alter a render bumps `ENGINE_VERSION` in `crates/dsp-core` and needs new golden hashes, which the owner approves.
