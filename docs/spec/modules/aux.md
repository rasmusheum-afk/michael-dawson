# Aux sends (AUX)

**Status:** Revision 10: the Send window has one size and draws every aux's settings and Compensation at all times, at rest until they apply; the strip keeps one line for the aux names (`tests/browser/v10-windows.spec.ts`). Before that: Phase 3, marking built: aux strips, the Send tile with a level per aux, the aux rendered in a worker, and a changed aux marks every feeding channel's send out of date (vitest `aux.test.ts`, Playwright `desk.spec.ts`). Phase 6: send compensation (Off, Tone, Tone + Level, Strength, Lock) built (cargo `sendcomp`, vitest `packages/graph/src/sendcomp.test.ts`, Playwright `sendcomp.spec.ts`); open parts in `gaps.md`.
**Sources:** draft pp. 69–71; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: none supplied.
**Context class:** Whole-mix (build prompt §12, the plan's suggestion). **Path:** Rendered (to decide) (`docs/decisions.md`; game plan).

## Purpose
A send is a rendered stem with its own processing, and level and tone compensation are measured from two renders instead of predicted (p. 69).

## Controls
As laid out on pp. 69–71: the tap (raw clip or after inserts, before the fader), a send chain of up to four slots, compensation for level and tone solved jointly across sends, and a Lock (pp. 69–71). Changes (build prompt §12): the tile on a strip is called Send; Aux means the strip; each send-chain slot holds a module with its own card; say where the Send tile sits in the strip order (p. 13).

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Channel and group bus (Send tile); the aux strip on the Desk.

## Version-one depth
Send compensation for level and tone, solved jointly across sends, with a Lock (game plan).

**Must connect to** (build prompt §12): A changed aux marks every feeding channel out of date.

## Tests
- Two sends on one channel solve within their caps, and a shared aux marks every feeder out of date (game plan).
- Connection proof (build prompt §12): Changing an aux hatches every channel that feeds it.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- Live or rendered path still to decide (game plan).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | channel tap |
| Context class | Whole-mix |
| Runs on | Channel and group bus |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | send level |
| Render behaviour | Rendered (to decide) path |
| Format behaviour | to fill |
| Library roles | none |
| States | all four |
| Keys and exceptions | none |
| Guide and tour | to fill |
| Demo versus build | see below |
