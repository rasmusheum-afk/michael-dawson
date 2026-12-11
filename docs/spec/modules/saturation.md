# Saturation (S)

**Status:** Built, Phase 9 (live on channel, clip and set; latency compensated). Revised from the design chat (pp. 24–25): on a clip or a set the render is matched to the clip's loudness over 3 s windows or the whole clip, and Output trims after the match (`crates/modules/src/loudmatch.rs`, `packages/graph/src/sat-match.test.ts`). Proofs: `crates/modules/src/saturation.rs` and `chain.rs` tests, `packages/graph/src/sat.test.ts`, `tests/browser/sat.spec.ts`. Open items in `docs/spec/gaps.md`, Saturation. Revised after the Saturator demo (owner's notes, 2026-12-09): the Wave view is an oscilloscope of the channel at the playhead into and out of the engine's Saturation, auto-zoomed, with the Curve view's live dot; the demo's dials and its four starting points (`packages/graph/src/scope.test.ts`, `tests/browser/sat-scope.spec.ts`). The window laid out as the demo (owner's notes, 2026-12-10): Bypass and Hold for Delta beside the views (Delta on a channel is what Saturation adds), the Even/Odd bars beside the display, Match loudness and Quality under the dials, and the loudness line (short-term and integrated, in and out, measured in the background) with the peak warning; typed values under Detail (`packages/graph/src/satloud.test.ts`, `apps/web/src/session/listen.test.ts`, `tests/browser/sat.spec.ts`). Departures in `docs/spec/gaps.md`, "Saturation after the Saturator demo, the window".
**Sources:** draft pp. 50–52; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: `reference/demos/saturator-demo.html`.
**Context class:** Local (build prompt §12, the plan's suggestion). **Path:** Live (`docs/decisions.md`; game plan).

## Purpose
Saturation where Amount, Color and Odd/Even Balance do almost everything, and the display is a mirror, not an editor (p. 50).

## Controls
As laid out on pp. 50–52: Amount, Color, Balance, Mix, Output; Wave, Curve and Harmonics views; quality Eco to Max; auto-gain and Delta as part of the main design (p. 51). Changes (build prompt §12): A/B is X and Delta is D; the demo signal (T) is demo only; options go into Detail; Saturation's "Reference" input is called Calibration level.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Clip, set and channel (build prompt §13).

## Version-one depth
Hardness and oversampling from Eco to Max, with latency shown (game plan).

**Must connect to** (build prompt §12): Oversampling adds latency and pre-roll. Its stereo rule is stated against EQ's boundary.

## Tests
- A sine's harmonics match the curve's expected series, and aliasing falls as oversampling rises (game plan).
- Connection proof (build prompt §12): The added latency is compensated, and an edit shows no step.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
See `docs/spec/gaps.md`, Saturation (Phase 9).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | in the channel's default order (user may reorder) |
| Context class | Local |
| Runs on | Clip, set and channel |
| Controls and Detail | see Controls |
| Context strip | none: settings live in the window |
| Lanes | every control |
| Render behaviour | Live path |
| Format behaviour | runs before the pan, so every format hears it alike |
| Library roles | Presets/ |
| States | live |
| Keys and exceptions | 1/2/3 views from the demo must be checked against the key map |
| Guide and tour | tile:sat, sat-dials, sat-display, sat-meter, sat-status, sat-detail |
| Demo versus build | see below |
