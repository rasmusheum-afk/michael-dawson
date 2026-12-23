# Spectral Attenuator (SA)

**Status:** Revision 10: the window at its artifact's full size again, larger dials, scrolling; its words in H (`tests/browser/v10-windows.spec.ts`). Before that: Rebuilt after the owner's High-End Tamer artifact (owner's notes, 2026-12-10): its sound (Print and Live, project format 34; older modules keep version one bit for bit) and its window. Proof: `apps/web/src/session/tamer-parity.test.ts` (identical to the artifact in 4 cases), `cargo test -p modules spectral` (12 tests), `packages/graph/src/spectral.test.ts` (9), `packages/project/src/spectral.test.ts` (4), `tests/browser/spectral.spec.ts` (4). Open items in `docs/spec/gaps.md`.
**Sources:** draft pp. 47–48; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: `reference/demos/high-end-tamer.html`.
**Context class:** Tailed (build prompt §12, the plan's suggestion). **Path:** Rendered (to decide) (`docs/decisions.md`; game plan).

## Purpose
One display and three knobs with one job: find harshness above roughly 2 kHz and quietly turn it down (p. 47). The draft also calls it the Spectral Tamer (p. 1); log the alias (build prompt §12).

## Controls
As laid out on pp. 47–48: a log axis from about 1 to 20 kHz, the cut as a filled area hanging from 0 dB, the range set by draggable edges on the display, three knobs (p. 47); Sharpness, Stereo, Mix, Output trim and a Source menu were under Advanced (p. 48). Changes (build prompt §12): Advanced becomes Detail; the stereo option reads Coupled or Independent; say how it relates to EQ's Placement.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Clip, set and channel (build prompt §13).

## Version-one depth
The attenuation the draft specifies (game plan).

**Must connect to** (build prompt §12): EQ's frequency axis and loudness-matched A/B. Its attenuation is an analysed lane.

## Tests
- A swept tone is attenuated as the set curve says, and off is a null (game plan).
- Connection proof (build prompt §12): Coupled mode on two identical channels equals the mono result.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- Live or rendered path still to decide (game plan, module table; build prompt §12 lists it as rendered).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | EQ's frequency axis |
| Context class | Tailed |
| Runs on | Clip and set (channel not yet) |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | attenuation as an analysed lane |
| Render behaviour | Rendered path, no tail, same length as the clip |
| Format behaviour | to fill |
| Library roles | Presets/ |
| States | all four |
| Keys and exceptions | none beyond the shared map |
| Guide and tour | tile:spectral, spectral-about, -recording, -transport, -hear, -heard, -match, -status, -display, -range, -legend, -readout, -marks, -knobs, -tiles, -mode, -detail, -keys, -use-tamer |
| Demo versus build | see below |
