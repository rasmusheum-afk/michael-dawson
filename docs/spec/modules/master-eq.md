# Master EQ (MEQ)

**Status:** Built (Phase 7; owner's revision list of 2026-12-10). The sound and the window are the Master EQ artifact's: zero-phase bands on Both, Mid or Side with cut slopes, the artifact's analysis-led dynamic bands, Process, Amount, Match loudness and Output, rendered with the master chain and proved bit for bit against the artifact's code (format 35); the artifact's page as the window, with reference tracks from the Library's `References/` folder and Original, EQ and What changed heard as the master renders them. An older Master EQ keeps version one and its window until "Use the linear-phase EQ". See `docs/spec/gaps.md`, "The Master EQ after the Master EQ artifact, the sound" and "…, the window", and "The Master EQ" for version one. Owner's notes, 2026-12-10: a band double-clicked below 100 Hz is a low shelf and above 5 kHz a high shelf, and the number keys pick bands while the window is open (`packages/project/src/desk.test.ts`; `tests/browser/master-eq-edges.spec.ts`).
**Sources:** draft pp. 73–75; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: `reference/demos/master-eq.html`.
**Context class:** Whole-mix (build prompt §12, the plan's suggestion). **Path:** Rendered (`docs/decisions.md`; game plan).

## Purpose
One page for shaping the finished mix: one set of bands drives the mono, stereo and binaural bounces, with soft gradients showing where the mix, a genre average and reference tracks put their peaks (p. 74).

## Controls
As laid out on pp. 73–75: band panel with Type, Acts on (Both, Mid or Side), Frequency, Gain, Q, Slope; Static or Dynamic with Louder/Quieter, Threshold, Range; dynamic bands show "active x% of the loop" (p. 75). Changes (build prompt §12): drop its Undo/Redo bar; its reference uploads (up to three) move to the Library's `References/`. The build prompt also dropped its Presets; the owner's later instruction to match the artifact in processing and interface (2026-12-10) brings them back.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Master only (build prompt §13).

## Version-one depth
Bands acting on Both, Mid or Side, static or dynamic (game plan).

**Must connect to** (build prompt §12): One band set drives all three bounces. It shares the channel EQ's engine.

## Tests
- A static Mid band leaves Side untouched, and a dynamic band reports its active percentage (game plan).
- Connection proof (build prompt §12): The same band set gives the same curve in all three.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
In `docs/spec/gaps.md`: "The Master EQ" (version one) and "The Master EQ after the Master EQ artifact", the sound and the window.

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | the master sum |
| Context class | Whole-mix |
| Runs on | Master only |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | every control |
| Render behaviour | Rendered path |
| Format behaviour | to fill |
| Library roles | References/ |
| States | all four |
| Keys and exceptions | none |
| Guide and tour | to fill |
| Demo versus build | see below |
