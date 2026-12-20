# PAN+

**Status:** Built, version-one depth (Phase P6): format tabs (global), Link and Reset, binaural scene with angle, distance and height, Motion recording thinned to breakpoints, background binaural render with a named stand-in (time and level differences with head shadow, darker behind, design chat p. 80, revised 2026-12-09 and 2026-12-10). Revised 2026-12-10 after the owner's notes: moving sources render without clicks (half-overlapping blocks), distance keeps the level, stereo channels are two virtual speakers 60° apart, and the stand-in and the render pass into each other over 20 ms. Revised 2026-12-10 after the owner's PAN+ artifact, step one of three, the sound: the render is the artifact's (KEMAR or sphere head, the ear and head settings, the room's image sources and seeded tail, a stereo channel as two speakers Spread apart, the bass anchor), matching the artifact's own code to −130 dB, with distance keeping the level, one room for the mix, every rate, and moving sources; Revised 2026-12-10 after the same artifact, step two of three, the mix per format: the artifact's pan laws, stereo balance and Mid/Side, fold with Keep level, Binaural amount and three-corner blend, the Stereo bounce's width, Link for position and width within the pan range, and Match loudness, matching the artifact's own bus code to −120 dB, stored in the project (format 30); older channels unchanged. Revised 2026-12-11 after the same artifact, step three of three, the window: header, format bar with Hold for mono and Match, timeline with the fold row, channel chips, the Mono, Stereo and Binaural cards with the artifact's dials and readouts, and the bridge with the width and the polar view; a switch of format while playing crossfades, and Match, Keep level and Width glide when changed while playing; the binaural render is now heard in playback (it was the stand-in only). Proofs: `packages/graph/src/format-switch.test.ts`, `packages/graph/src/panplus-mix.test.ts`, `crates/dsp-core/src/panner.rs`, `packages/project/src/panplus.test.ts`, `packages/graph/src/binaural.test.ts`, `apps/web/src/session/panplus-parity.test.ts`, `crates/modules/src/binaural.rs`, `tests/browser/pan.spec.ts`. Stand-in gap measured and logged in `docs/spec/gaps.md` for the owner; departures from the artifact in "PAN+ after the PAN+ artifact, the sound", "…, the mix per format" and "…, the window". Revision 7 (2026-12-20): see gaps.md, "Revision 7".
**Sources:** draft pp. 71–72; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module"; the owner's PAN+ artifact (`pan-plus-panner.html`, owner's notes 2026-12-10). Demo: `reference/demos/pan-channel-panner.html` (the artifact's sound engine, byte for byte).
**Context class:** Whole-clip (build prompt §12, the plan's suggestion). **Path:** Rendered (`docs/decisions.md`; game plan).

## Purpose
Advanced panning and a binaural processor: mono, stereo and binaural panners chosen by format tabs, with live recording of the binaural position (pp. 71–72).

## Controls
As laid out on pp. 71–72: format tabs with loudness matched across them (p. 71); the scene for angle and distance, with height on its own strip, and the Motion button (p. 72). Changes (build prompt §12): its live position recording is shared with Automation's stage; Motion and Link become the global format Link.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Channel only, as the fixed Pan+ tile (build prompt §11, §13).

## Version-one depth
Binaural angle, distance and height, with recorded motion thinned to breakpoints (game plan).

**Must connect to** (build prompt §12): Three bounces follow the global format. Height stays on its own strip.

## Tests
- A recorded path thins within an error bound, and the same recipe renders identical bits (game plan).
- Connection proof (build prompt §12): All three bounces render, and the gap between stand-in and final is measured.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- The stand-in gap during riding must be accepted or rejected by the owner (game plan P6).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | end of the channel chain |
| Context class | Whole-clip |
| Runs on | Channel only, as the fixed Pan+ tile |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | position on the stage and as a ribbon of sublanes (azimuth, elevation, distance) |
| Render behaviour | Rendered path |
| Format behaviour | to fill |
| Library roles | none |
| States | all four |
| Keys and exceptions | none |
| Guide and tour | to fill |
| Demo versus build | see below |
