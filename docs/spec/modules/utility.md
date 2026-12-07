# Utility (U)

**Status:** Phase 3, gain built (live path, `crates/modules/src/chain.rs`); unity is bit-exact and +6 dB is 6 dB (cargo and vitest). Soft-limiter not built (gaps).
**Sources:** draft pp. 12–13, 40; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: none.
**Context class:** Local (build prompt §12, the plan's suggestion). **Path:** Live (`docs/decisions.md`; game plan).

## Purpose
The fixed first tile of every channel strip: the strip's input trim (pp. 12–13; build prompt §11–12).

## Controls
The draft gives only a gain block feeding a soft-limiter block and leaves the layout empty (p. 40). Write the layout from the module card (build prompt §11–12).

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Channel only (build prompt §13).

## Version-one depth
Gain, starting there (game plan). The soft-limiter block is in the draft's outline (build prompt §11) but has no specification.

**Must connect to** (build prompt §12): First node of every strip's graph, and the strip's input trim.

## Tests
- Unity gain is bit-exact, and a 6 dB step moves the level by 6 dB (game plan).
- Connection proof (build prompt §12): At 0 dB the output equals the input bit for bit.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- Utility's layout is empty in the draft (p. 40); the soft-limiter has no parameters specified.

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | first in the chain; feeds the added modules |
| Context class | Local |
| Runs on | Channel only |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | gain |
| Render behaviour | Live path |
| Format behaviour | to fill |
| Library roles | none |
| States | live: no render states unless rendered for analysis |
| Keys and exceptions | U opens the window from its strip |
| Guide and tour | to fill |
| Demo versus build | see below |
