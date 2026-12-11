# Maximizer (MAX)

**Status:** Being rebuilt after the owner's Maximizer artifact (owner's notes, 2026-12-10). Step one, the sound, is built: the artifact's Feel, Lift, Squeeze and Push or Target limiter, bit for bit with the artifact at 48 kHz (`apps/web/src/session/max-parity.test.ts`; cargo `maximizer_lufs` and `jsmath`; vitest `packages/graph/src/master.test.ts` and `packages/project/src/file.test.ts`, format 36). Step two, the window after the artifact, is next; until then a new Maximizer is version one. Version one (Phase 7: Lift, Squeeze and the true-peak limiter; cargo `maximizer`; Playwright `master.spec.ts`) stays for projects from before. Open parts in `../gaps.md` ("The Maximizer after the Maximizer artifact, the sound").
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
