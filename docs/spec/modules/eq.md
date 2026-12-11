# EQ

**Status:** Phase 3, bands built (live path): add, drag, widen, delete, shape; bands match their analytic magnitude and bypass is bit-exact. Revised 2026-12-09 from the owner's design chat (pp. 109–110, `reference/whole-chat.pdf`): Mid/Side and Left/Right points as strictly complementary pairs on every strip, dynamic points, Room for a region, and the Sweep in place of a resonance list. Proofs: `crates/modules/src/chain.rs` (pairs at 44.1 and 48 kHz, one-image cuts, mono, dynamic move, block-size independence, plain path bit-exact), `packages/project/src/eq-pairs.test.ts`, `packages/graph/src/eq-pairs.test.ts`, `tests/browser/eq-pairs.spec.ts`. Rebuilt after the Graph EQ demo (owner's notes, 2026-12-09): the large graph with the channel's spectrum behind the curve, ±6 to ±36, the regions strip under the graph, and the Sweep's ‹ Peak, Peak › and its reading (`packages/ui/src/desk/geq.test.ts`, `tests/browser/eq-graph.spec.ts`). Owner's notes, 2026-12-10: Auto-gain, on by default, as on the Compressor (`packages/graph/src/autogain.test.ts`, `packages/graph/src/chains.test.ts`). Owner's notes, 2026-12-10: a new point below 100 Hz is a low shelf and above 5 kHz a high shelf, and the number keys pick points while the EQ is open (`packages/project/src/desk.test.ts`, `tests/browser/owner-revision2.spec.ts`). Revised 2026-12-11 after the owner's Graph EQ artifact (owner's notes, 2026-12-10), step one of two, the sound and what the project stores: a cut's slope of 12, 24 or 48 dB per octave (Butterworth sections, fading in while playing); the artifact's dynamics (ratio, knee, attack, release, peak or RMS, a listen frequency, the automatic threshold) beside the older switch, which older points keep; A/B settings, the artifact's limits and its seven presets (format 31); the stereo readouts (`crates/modules/src/chain.rs`, `packages/project/src/file.test.ts`, `packages/project/src/eq-pairs.test.ts`, `apps/web/src/session/eq-parity.test.ts`, `packages/engine-wasm/src/index.test.ts`). Older projects render bit for bit as before. Departures in gaps.md ("The EQ after the Graph EQ artifact, the sound"). Step two, 2026-12-11, the window after the artifact: Presets with preview, A|B, Bypass, Match level, Delta and the range; View and Listen; Tighten the low end; the artifact's analyser, handles, pairs and right-click menus; Room for; the numbered chips; the point panel with Mute, Solo, Placement and the dynamics (Reacts, Range, the threshold meter with Auto, More); the readouts; the Sweep. Its analyser, the points' levels and the readouts are measured in the background at what the EQ hears (after Utility and the modules before it), and Solo and Mute fade a point in and out over 10 ms, as Bypass, B and X fade the whole EQ (`crates/modules/src/chain.rs`, `crates/modules/src/noise.rs`, `packages/graph/src/eqview.test.ts`, `packages/ui/src/desk/geq.test.ts`, `apps/web/src/session/listen.test.ts`, `tests/browser/eq-window.spec.ts`, `tests/browser/eq-pairs.spec.ts`, `tests/browser/eq-graph.spec.ts`). Departures and what is left (the artifact's phase modes, Bark options, peak hold, band boundaries, palette and reduced motion) in gaps.md ("The EQ after the Graph EQ artifact, the window").
**Sources:** draft pp. 42–47; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: `reference/demos/graph-eq.html`.
**Context class:** Tailed (build prompt §12, the plan's suggestion). **Path:** Live (`docs/decisions.md`; game plan).

## Purpose
A graph EQ on every channel type where you add a point and drag it, and everything else appears only when a point is selected (p. 42).

## Controls
As laid out on pp. 42–47: bands on a frequency or Bark axis, Mid/Side and Left/Right placement, dynamic nodes, resonance finding (Sweep), snap, A/B, Delta and loudness-matched comparison (pp. 42–47). Changes (build prompt §12): the toolbar moves into the window header and context strip; the dynamic option moves to the context strip because D is the difference; drop the host pass-through, private top bar, A/B, Delta, Match-level, Undo, Redo, History buttons and Advanced.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Clip, set and channel (build prompt §13).

## Version-one depth
Bands on a frequency or Bark axis, A/B, Delta and loudness-matched comparison (game plan).

**Must connect to** (build prompt §12): One band engine shared with Master EQ. Node moves are drawn lanes. Mid/Side placement follows the global format.

## Tests
- Each band type matches its analytic magnitude response, and bypass is bit-exact (game plan).
- Connection proof (build prompt §12): One band set gives identical output in the channel EQ and the Master EQ.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
None logged.

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | after Utility in the default order (user may reorder) |
| Context class | Tailed |
| Runs on | Clip, set and channel |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | node moves as drawn and ridden lanes |
| Render behaviour | Live path |
| Format behaviour | to fill |
| Library roles | Presets/ |
| States | live |
| Keys and exceptions | D is the difference, not dynamic on/off |
| Guide and tour | to fill |
| Demo versus build | see below |
