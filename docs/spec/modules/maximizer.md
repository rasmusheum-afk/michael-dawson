# Maximizer (MAX)

**Status:** Phase 7, first part built: Lift, Squeeze and the true-peak limiter on the master, rendered over the whole song (cargo `maximizer`: true peak ≤ ceiling at 44.1 and 48 kHz for four settings, linked sides, same bits twice; vitest `packages/graph/src/master.test.ts`, stereo and mono; Playwright `master.spec.ts`). Open parts in `../gaps.md`.
**Sources:** draft pp. 75–76; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: `reference/demos/maximizer.html`.
**Context class:** Whole-mix (build prompt §12, the plan's suggestion). **Path:** Rendered (`docs/decisions.md`; game plan).

## Purpose
Three stages in a fixed order (Lift, Squeeze, then a soft limiter) with stereo-linked detection, safe to leave in the chain because only the ceiling is on when every stage is neutral (p. 75).

## Controls
As laid out on pp. 75–76: Lift, Squeeze (drag across for where, down for how much), Ceiling (drag up and down), level distributions with input along the bottom and output along the side (p. 76). Changes (build prompt §12): B is a hold and D is the difference; drop Presets and Undo/Redo; keep its deliberate omissions (p. 76) on its card.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Master only (build prompt §13).

## Version-one depth
Lift, Squeeze and Limit stages with a ceiling (game plan).

**Must connect to** (build prompt §12): The same three-bounce master chain as the compressor and EQ.

## Tests
- True peak never exceeds the ceiling on the test signals (game plan).
- Connection proof (build prompt §12): B holds and D differences, as in every module.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
None logged.

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | after the Master Compressor |
| Context class | Whole-mix |
| Runs on | Master only |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | every control |
| Render behaviour | Rendered path |
| Format behaviour | to fill |
| Library roles | none |
| States | all four |
| Keys and exceptions | B hold, D difference |
| Guide and tour | to fill |
| Demo versus build | see below |
