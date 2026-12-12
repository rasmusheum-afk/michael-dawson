# Maximizer (MAX)

**Status:** Rebuilt after the owner's Maximizer artifact (owner's notes, 2026-12-10), sound and window. A new Maximizer is the artifact's. The sound: the artifact's Feel, Lift, Squeeze and Push or Target limiter, bit for bit with the artifact at 48 kHz (`apps/web/src/session/max-parity.test.ts`; cargo `maximizer_lufs` and `jsmath`; vitest `packages/graph/src/master.test.ts` and `packages/project/src/file.test.ts`, format 36). The window: the artifact's page, its maths and words checked against the page's own code (`apps/web/src/session/max-window-parity.test.ts`) and driven in the browser (`tests/browser/maximizer-edges.spec.ts`, `master.spec.ts`, `master-bounces-edges.spec.ts`). Version one (Phase 7: Lift, Squeeze and the true-peak limiter; cargo `maximizer`) stays for projects from before, with its own window, until switched over. Open parts in `../gaps.md` ("The Maximizer after the Maximizer artifact, the sound" and "The Maximizer's window after the Maximizer artifact").
**Sources:** draft pp. 75–76; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: `reference/demos/maximizer.html`.
**Context class:** Whole-mix (build prompt §12, the plan's suggestion). **Path:** Rendered (`docs/decisions.md`; game plan).

## Purpose
Three stages in a fixed order (Lift, Squeeze, then a soft limiter) with stereo-linked detection, safe to leave in the chain because only the ceiling is on when every stage is neutral (p. 75).

## Controls
As laid out on pp. 75–76: Lift, Squeeze (drag across for where, down for how much), Ceiling (drag up and down), level distributions with input along the bottom and output along the side (p. 76). Changes (build prompt §12): B is a hold and D is the difference; drop Presets and Undo/Redo; keep its deliberate omissions (p. 76) on its card.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

Since the owner's notes of 2026-12-10 ("All FX should closely match their corresponding artifacts both in processing and interface"), the layout is the owner's Maximizer artifact's, `reference/demos/maximizer.html`. Its Presets stay (All stages off, Clean, Glue, Loud), over the build prompt's "drop Presets"; its Undo and Redo buttons go (⌘Z and History).

## The window
The artifact's page in a big window, no wider than its 1 040 px column: the transport (Play, format, Original and Maximized, What changed, the heard line, time, status, the playhead bar); Link, Presets and Feel; the Loudness graph (Lift, Squeeze and push) and the Peaks graph (the soft limiter), with their readouts; the Lift, Squeeze and Limit panels; the strip; the tiles and Match; the keys line. Every handle moves by pointer and by keys, every edit is one named step, and what is heard (Original, Maximized matched or at full level, What changed) is playback only. The departures are listed in `../gaps.md`.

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
See `../gaps.md`: "The master strip and the Maximizer (Phase 7)", "The Maximizer after the Maximizer artifact, the sound" and "The Maximizer's window after the Maximizer artifact".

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
