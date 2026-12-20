# Bloom (B)

**Status:** Built for version one on clips and sets (Phase 8): the pedal vocabulary, the piano zone, Partials, Weight, Q and Decay, chords from the shared lane. Proof: `crates/modules/src/bloom.rs` tests (the just third over C rings C2 × 5 at 327.03 Hz; the pedal clears within 10 ms; bit-identical renders), `packages/graph/src/clipfx.test.ts` ("Bloom on a clip"), `tests/browser/bloom.spec.ts` (hatched then solid), `tests/browser/bloom-edges.spec.ts`. Open items: `docs/spec/gaps.md`, "Bloom". Rebuilt after the owner's Loom B artifact (2026-12-10, format 29): the artifact's 88 strings and lanes in `crates/modules/src/bloom_loom.rs`, a clip's lanes on its recording and a set's on the timeline, and the window laid out as the artifact with Original, Blend and Resonance only on X, B and D; a Bloom from before keeps its window until switched. Proofs: `apps/web/src/session/bloom-parity.test.ts` (the artifact's own code, the same samples at 48 kHz), `crates/modules/src/bloom_loom.rs` tests, `packages/graph/src/clipfx.test.ts`, `packages/project/src/bloom.test.ts`, `tests/browser/bloom.spec.ts`. Open items in `../gaps.md` ("Bloom after the Loom B artifact"). Revision 7 (2026-12-20): see gaps.md, "Revision 7".
**Sources:** draft pp. 56–61; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: `reference/demos/bloom-demo.html`.
**Context class:** Tailed (build prompt §12, the plan's suggestion). **Path:** Rendered (`docs/decisions.md`; game plan).

## Purpose
Sympathetic string resonance: the pedal works as a pianist expects, strings ring through their harmonics, and four controls plus a piano zone are the main view (p. 56).

## Controls
As laid out on pp. 56–61: pedal vocabulary, piano zone, partial count, zone strength, narrowness and ring length (p. 56); the Detailed view's extras (p. 61). Changes (build prompt §12): drop Simple and Detailed, More, Apply, History and the V, P keys; state the plug-in-only behaviour (pp. 59–60) once as demo versus build; Bloom's "Reference" is called A4 tuning.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Clip, set and channel (build prompt §13).

## Version-one depth
The pedal vocabulary, a piano zone, partial count and ring length (game plan).

**Must connect to** (build prompt §12): Its hatched Pending region is the render-state vocabulary in embryo. Chords come from the shared lane.

## Tests
- A just-intoned major third over a C root excites the C strings' fifth partial at 327.03 Hz (p. 56; game plan).
- Connection proof (build prompt §12): A pending region draws hatched, and a finished one draws solid.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
See `docs/spec/gaps.md`, "Bloom".

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | clip pitch data (tuning) and the chord lane |
| Context class | Tailed |
| Runs on | Clip and set (channel later) |
| Controls and Detail | see Controls |
| Context strip | none: the Effects card opens it |
| Lanes | every control |
| Render behaviour | Rendered path |
| Format behaviour | the ring of the mono sum is added to each channel; mono stays mono; binaural follows on the channel |
| Library roles | Presets/ |
| States | all four |
| Keys and exceptions | B in the shared map is a hold; Bloom's own letter must be checked |
| Guide and tour | bloom-graph, bloom-zone, bloom-dials, bloom-mix |
| Demo versus build | see below |
