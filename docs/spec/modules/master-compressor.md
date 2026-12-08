# Master Compressor (MC)

**Status:** Partly built (Phase 7): the Compressor's engine on the master bus, rendered with the master chain; L/R only. See `docs/spec/gaps.md`, "The Master Compressor".
**Sources:** draft pp. 72–73; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: none supplied.
**Context class:** Whole-mix (build prompt §12, the plan's suggestion). **Path:** Rendered (`docs/decisions.md`; game plan).

## Purpose
The master bus compressor: the Compressor's layout plus a format and channel row, Mid/Side curves and a strip comparing the three bounces (p. 72).

## Controls
As laid out on pp. 72–73: format tabs (keys 1, 2, 3; hold M for mono), Link on by default so one curve set drives all three bounces (pp. 72–73). Changes (build prompt §12): add it to the master's list and fix its place in the master order.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Master only (build prompt §13).

## Version-one depth
The master bus compressor (game plan).

**Must connect to** (build prompt §12): Three bounces and Link, as in PAN+.

## Tests
- As the Compressor, on a stereo bus (game plan).
- Connection proof (build prompt §12): It renders in all three formats, and its place in the master order is logged.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- Its place in the master order (Master EQ, Master Compressor, Maximizer, Metering) is provisional (build prompt §16).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | the mix after Master EQ |
| Context class | Whole-mix |
| Runs on | Master only |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | every control |
| Render behaviour | Rendered path |
| Format behaviour | to fill |
| Library roles | Presets/ |
| States | all four |
| Keys and exceptions | 1/2/3 and M from the draft must be checked against the key map |
| Guide and tour | to fill |
| Demo versus build | see below |
