# Smart-rider (SR)

**Status:** Phase 6 built; its Leveler rebuilt after the owner's loudness leveler artifact (2026-12-10, format 28): the artifact's analysis in `crates/modules/src/leveler.rs`, its curve in the ride with the three detectors' events and pinned regions (`packages/project/src/rider.ts`, `packages/graph/src/ride.ts`), and the window laid out as the artifact with the events to review, X, B and D; the ride row in the Automation room. Proofs: `apps/web/src/session/leveler-parity.test.ts` (the artifact's own code, the same curve to the bit), `crates/modules/src/rider.rs` and `leveler.rs` tests, `packages/graph/src/ride.test.ts`, `tests/browser/rider.spec.ts`. Open items in `../gaps.md` ("Smart-rider's Leveler after the loudness leveler artifact"). Revision 7 (2026-12-20): see gaps.md, "Revision 7".
**Sources:** draft pp. 67–69; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: none supplied.
**Context class:** Whole-clip (build prompt §12, the plan's suggestion). **Path:** Rendered (`docs/decisions.md`; game plan).

## Purpose
A curve-maker, not an audio processor: it reads the signal at its slot and writes a relative gain curve into a lane applied at the fader, with event detection and the Leveler (p. 67).

## Controls
As laid out on pp. 67–69: event detection (pops, clicks, sibilants, breaths, phrases), the events list with N/P stepping, Enter to accept (pin) and Delete to dismiss (p. 69), pinned regions (p. 68). Changes (build prompt §12): the draft's "LUFS Compressor+" is the Leveler, a Smart-rider function, not a second compressor; Simple/Advanced and gear become Detail.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Clip, set and channel; on a clip its lane is a clip gain lane (build prompt §13).

## Version-one depth
Event detection, rides and the Leveler (game plan).

**Must connect to** (build prompt §12): Its fader lane with pinned regions is the model for the lane system. Its analysis runs over the whole take.

## Tests
- Planted pops and clicks are found within a set time tolerance, and dry minus ridden equals what Hold D plays (game plan).
- Connection proof (build prompt §12): A hand edit in a pinned region survives re-analysis.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- Reading a live Compressor's output needs the exception in `../systems/engine.md` (`docs/decisions.md`).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | after the Compressor (Leveler reads its rendered output) |
| Context class | Whole-clip |
| Runs on | Clip, set and channel; on a clip its lane is a clip gain lane |
| Controls and Detail | see Controls |
| Context strip | none yet (the window holds the controls) |
| Lanes | fader lane: analysed layer with pinned regions |
| Render behaviour | Rendered path |
| Format behaviour | analysis on a mono sum; the Leveler sums K-weighted channel powers, gated |
| Library roles | none |
| States | all four |
| Keys and exceptions | N and P step events inside its window; check against the Deck's N |
| Guide and tour | entries tile:rider, smart-rider, ride-lane |
| Demo versus build | see below |
