# Chorus

**Status:** Revision 10: the window at its artifact's full size again, larger dials, scrolling; its words in H (`tests/browser/v10-windows.spec.ts`). Before that: Built, Phase 9; the sound and the window after the owner's Quad Chorus artifact (owner's notes, 2026-12-10; project format 32): its four modules, territory and remix, proved against the artifact's own code (`apps/web/src/session/chorus-parity.test.ts`), and its page as the window. A Chorus from before format 32 keeps its engines and its window until switched. Proofs: `crates/modules/src/chorus_quad.rs` and `crates/modules/src/chorus.rs` tests, `crates/engine-wasm/src/lib.rs` (the boundary), `packages/graph/src/chorus.test.ts`, `packages/project/src/chorus.test.ts`, `tests/browser/chorus-quad.spec.ts`, `tests/browser/chorus.spec.ts`. Open items in `docs/spec/gaps.md`, Chorus.
**Sources:** draft pp. 61–63; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: `reference/demos/quad-chorus.html`.
**Context class:** Tailed (build prompt §12, the plan's suggestion). **Path:** Rendered (to decide) (`docs/decisions.md`; game plan).

## Purpose
A sibling of the Quad Reverb: four engines in quadrants that copy the signal and move it (Doubler, Choir, Chorus, Leslie), with one Mix (p. 61).

## Controls
As laid out on pp. 61–63: per-voice delay-versus-time trace; Rate (Hz or tempo note), Depth, Delay, Voices 1–4, Stereo phase (p. 62). Changes (build prompt §12): a new letter (C is the Compressor's), checked against the key map; B and D follow the shared keys; Simple and Detailed become Detail.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Clip, set and channel (build prompt §13).

## Version-one depth
Four engines (Doubler, Choir, Chorus, Leslie) and one Mix (game plan).

**Must connect to** (build prompt §12): Reuses Reverb's Blend puck and territory graph. Rate follows the tempo map. Its caching is the graph's node cache.

## Tests
- Each engine's delay and depth match its setting, and Mix at zero is a null (game plan).
- Connection proof (build prompt §12): Changing the tempo map changes the rate.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- Rendered path chosen (the draft's offline design, p. 63). See `docs/spec/gaps.md`, Chorus (Phase 9).
- Chorus needs a new letter (build prompt §16).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | tempo map |
| Context class | Tailed |
| Runs on | Clip, set and channel |
| Controls and Detail | see Controls |
| Context strip | none: settings live in the window |
| Lanes | every control |
| Render behaviour | Rendered path, tailed (120 ms plus feedback) |
| Format behaviour | stereo out from the mono sum; the channel's pan follows |
| Library roles | Presets/ |
| States | all four |
| Keys and exceptions | new letter to choose; R re-rolls the Choir in the draft (p. 63) and collides with Reverb's letter |
| Guide and tour | tile:chorus, chorus-mix, chorus-blend, chorus-doubler, chorus-choir, chorus-chorus, chorus-leslie, chorus-detail |
| Demo versus build | see below |
