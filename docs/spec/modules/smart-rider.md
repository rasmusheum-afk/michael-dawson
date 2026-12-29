# Smart-rider (SR)

**Status:** Revision 12 (owner's notes, 2026-12-29: the dip engine "works perfectly" and stays; the page's chains, Before / With rider, flags, notes, saves and texts go; "reintroduce the LUFS-based lever upstream from the dipper with it's own dial"; "three dials"; and keep "the user's ability to add, remove, and correct gain-curve nodes", emphasised, as clip gain is in other DAWs). See "The fitted rider"; it comes first where it differs from everything below. Proofs: `apps/web/src/session/fitted-parity.test.ts` (the dips against the owner's page's own code, Leveler at 0 and on), `crates/modules/src/fitted.rs`, `packages/project/src/fitted.test.ts`, `packages/graph/src/fitted.test.ts`, `tests/browser/fitted.spec.ts`. Smart-riders from older projects keep the sound they were saved with, below, until "Use the new Smart-rider".

**Before it:** Revision 11 (owner's file `vocal-rider-fitted-rider-code.md`, 2026-12-28) brought in the page whole, with its two sliders, four chains, flags, notes and saves (project format 44).

**Before it:** Revision 10 (owner's notes, 2026-12-23, with a plug-in description; it comes first where it differs from what follows): the owner's Smart-Rider. It runs at its place in the chain, not at the fader. It reads the whole channel ahead of time and makes a ride and four dips (ess above 5.5 kHz, breath, click, pop below 120 Hz) every half millisecond (`crates/modules/src/smart.rs`, `packages/graph/src/smart.ts`), played by `chain.rs`. Write follows the audio and the dials; Read plays the written lanes (`packages/project/src/smart.ts`, project format 43); the net gain lane is edited in the window (`SmartBody.tsx`) and in Automation. Four dials (Ride, Speed, Dips, Sensitivity), five stage switches, the 42 settings under Details, Under a dip, Loudness swing and Peak. Proofs: `smart-parity.test.ts` (the owner's preview code run unchanged beside the engine, 44.1 and 48 kHz, mono and stereo), `smart.test.ts` in `packages/graph` and `packages/project`, `tests/browser/smart.spec.ts`. A Smart-rider in an older project keeps its sound and window (all that follows here) until Use the new Smart-rider is pressed. Before that: Phase 6 built; its Leveler rebuilt after the owner's loudness leveler artifact (2026-12-10, format 28): the artifact's analysis in `crates/modules/src/leveler.rs`, its curve in the ride with the three detectors' events and pinned regions (`packages/project/src/rider.ts`, `packages/graph/src/ride.ts`), and the window laid out as the artifact with the events to review, X, B and D; the ride row in the Automation room. Proofs: `apps/web/src/session/leveler-parity.test.ts` (the artifact's own code, the same curve to the bit), `crates/modules/src/rider.rs` and `leveler.rs` tests, `packages/graph/src/ride.test.ts`, `tests/browser/rider.spec.ts`. Open items in `../gaps.md` ("Smart-rider's Leveler after the loudness leveler artifact"). Revision 7 (2026-12-20): see gaps.md, "Revision 7".
**Sources:** draft pp. 67–69; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: none supplied.
**Context class:** Whole-clip (build prompt §12, the plan's suggestion). **Path:** Rendered (`docs/decisions.md`; game plan).

## The fitted rider
The dips come from the owner's page, kept in `reference/fitted-rider/` with the file it came in.

- **Leveler** (`crates/modules/src/smart.rs` `loudness`, `leveling`): revision 10's Ride at its own settings, on the channel at the rider's slot. K-weighted momentary loudness (400 ms) read 150 ms ahead, against the channel's gated average less 1.4 LU; 1.9 dB of dead zone; at most 9 dB up and 10.5 dB down; no boost 24 to 30 LU under the average. The dial is the share of the distance that is corrected, 0 to 100 %, 68 % on a new one.
- **Dips** (`crates/modules/src/fitted.rs`): read from the levelled channel, in mono at 48 kHz and brought to −23 LUFS (peak at most −1 dBFS): 67 features for every 5 ms, the 400-tree model `rider-1`, a median over five frames. Long channels are read in windows of 3 s, silent ones skipped. Then Depth and Threshold, and the page's gain curve (10 ms Hann). At Leveler 0 they are the page's for "No chain".
- **By hand** (`packages/project/src/fitted.ts`): the two together are one gain curve in dB. Moving, adding or removing a point sets the curve by hand between the points on either side: there the hand's points are the gain, in straight lines, whatever the dials say, and both ends join the rider's own curve. A stretch is held against its file, so it follows the audio. Reset gives it back.
- **At its slot:** the curve is the gain on the channel's own two sides. The −23 LUFS is only for the reading and is not heard.
- **Settings** (project format 45): Leveler, Depth 40 to 160 %, Threshold 0.5 to 8 dB, and the stretches set by hand. Leveler changes what the dips are read from, so the channel is read again; until then it is heard with the dips it had. The rest acts at once.
- **Window** (`packages/ui/src/desk/FittedBody.tsx`): the gain curve over the waveform (+12 to −36 dB, 300 px, less on a low screen so that the dials stay in view), the rider's part white with rings, the hand's blue with full points on a band; the dips in a lane under it. On the curve: click the line adds, drag moves (⌥ fine), right-click removes, a drag beside it selects. On the dip lane: a click takes a whole dip, a drag moves the view. The points are where straight lines keep within 1.5 dB of the rider's curve, 10 ms apart at least. Three dials below. X, B and D as in every window.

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
