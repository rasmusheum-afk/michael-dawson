# Engine and render graph

**Status:** Phase 10: Settings shows cache size and Clear cache; only current renders are kept (`tests/browser/cache.spec.ts`). Phase 1 spike built (2026-12-07): libm gain and biquad, test node, golden hash, WebAssembly engine shared by page, worker and worklet, cache keys and marking (`packages/graph`), OPFS cache in a render worker, player worklet in both memory modes. Proofs in `tests/browser/engine-spike.spec.ts`. Phase 3: resolve (`packages/project/src/resolve.ts`) and the mix render (`crates/dsp-core/src/mix.rs`, `packages/graph/src/mix.ts`): whole-sample pieces, raised-cosine fades, root-cosine crossfade fade-ins, equal-power pan, mute and solo. A healed cut renders bit-identical; random edits leave no click (`packages/graph/src/mix.test.ts`).
**Sources:** draft pp. 3–4, 23–24, 38–39, 67–68, 78; build prompt §5 (engine rules), §7; revision plan, "Where the features must meet", "One render-state vocabulary"; game plan, "The engine".

## Purpose
Turn recipes into sound as pure functions of the project and the audio, testable without a browser (p. 38; build prompt §7).

## Controls
None directly. The four render states show everywhere (build prompt §7; revision plan):

| State | Looks like | Means |
| --- | --- | --- |
| Hatched | diagonal hatching | out of date |
| Progress | a bar along the foot | rendering now |
| Outlined | an outline only | draft: heard, not final |
| Solid | filled | final and cached |

## Runs on
Render workers (rendered path), the AudioWorklet (live path), `packages/graph` (graph, keys, scheduler).

## Version-one depth
**Render graph** (pp. 3–4; build prompt §7): every strip is a node with recipe, cache and history. An edit marks its node and everything downstream out of date; only marked nodes re-render, in order.

| Node | Reads | Edit reaches |
| --- | --- | --- |
| Clip effects | one source window | that clip's span, then downstream |
| Channel | its clips and chain | that channel |
| Group bus | its members' renders | the bus and master |
| Aux | sends | the aux and master |
| Master | every bus and aux | the master only |

**Context classes** (p. 4): Local (edited span only), Tailed (span plus tail, needs pre-roll), Whole-clip, Whole-mix.

**Two paths** (`docs/decisions.md`): Utility, EQ, Compressor, Saturation run live from the cache of the node before them; everything else renders. A live module renders once into the cache when something downstream analyses it (the Leveler reads the Compressor). Pinned regions are never overwritten by a re-render (p. 68). Stand-ins are named in the status line (p. 78).

**Determinism** (build prompt §7): own maths in WebAssembly (libm); no clock, unseeded randomness or thread timing; seeds in recipes; fixed summation order. A recipe rendered on one worker and on four is bit-identical.

**Numerical promises** (pp. 23–24, 38–39): whole samples (`start = round(t × rate)`, `length = round(end × rate) − start`); fade offsets; mixing with channel gain, equal-power pan, mute and solo, and the click at 1180 Hz / accented 1760 Hz; every window rescaled in milliseconds.

**Analysis** (p. 38): on a mono sum except loudness (sum of K-weighted channel powers, gated). Peaks per source per 64 samples; onsets once per source. Follow the music, Sync and MXF run on workers with a cancel.

**Account-wide** (build prompt §7): one latency account (lookahead, oversampling, linear-phase, binaural stage, measured round trip) shown in the status line; binaural is a bounce (active format first, the other two in background, Export waits for all three); the cache lives in OPFS, is evictable and never the only copy; Settings shows cache size and Clear cache.

**Live path** (game plan): the worklet reads precomputed audio, runs live modules in 128-frame blocks with ring buffers for larger blocks, and never waits. Shared memory when cross-origin isolated, message transfer otherwise.

## Tests (game plan, Phase 1 gate)
- Same golden hash on ten runs and after deleting the cache.
- Same hash on one worker and on four; in Chrome and Edge on two OSes (owner).
- Zero underruns in a scripted ten-minute play.
- Editing one clip changes exactly the expected nodes' states.
- A 48 kHz project passes the onset and sync tests that pass at 44.1 kHz.
- Whole suite passes with and without SharedArrayBuffer.

## Gaps
- Cache budget per channel and eviction policy: measure in Phase 3 (build prompt §16).
- Live module upstream of a rendered one (Smart-rider after Compressor): fallback is rendering the Compressor too (game plan risks).
