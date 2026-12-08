# Automation (room and lanes)

**Status:** Phase 6 built, lane sets included (vitest `laneset.test.ts`, Playwright `laneset.spec.ts`). Phase 3: one ridden fader lane (A-click arms, a pass while playing becomes a take with Detail, Return keeps and Esc discards; vitest `lanes.test.ts`, Playwright `desk.spec.ts`). Phase 6 so far: the Automation room (tap A, or the Automation tab) with fader lanes on the Deck's time axis and playhead, a lane head with the channel's colour, the parameter, the channel and the value at the playhead, typing to filter, adding a lane for a channel, and the smart tool on a lane (click adds, drag moves, ⌥ copies, ⇧ keeps time, ⌘ magnet off, marquee picks, Delete removes), each one step (Playwright `automation.spec.ts`). Then pan and send lanes, riding any of them with A, the ring and ghost on automated Desk controls, and A on the Deck showing a channel's lanes beneath it (vitest `packages/graph/src/lanes.test.ts`, Playwright `lanes.spec.ts`).
**Sources:** draft pp. 78–79; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: none supplied.
**Context class:** Lane (build prompt §12, the plan's suggestion). **Path:** n/a (`docs/decisions.md`; game plan).

## Purpose
The Deck's timeline and the Desk's controls joined: lanes for everything that changes over time, sharing the Deck's time axis, zoom and playhead (p. 78).

## Controls
Hold A and click any control in any room to create and arm its lane; tapping A alone goes to the room. Riding, takes per pass, Detail for point count, Return keeps, Esc discards. The stage for position (puck for azimuth and distance, slider for elevation) and the ribbon of sublanes. Selecting lanes and pressing a number makes a set with an overlay strip; typing filters; in the Deck, A shows a channel's lanes (pp. 78–79; build prompt §11). Changes (build prompt §12): A belongs to automation only; lane groups (1–9) become sets.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
A room, and lanes under the Deck's channels.

## Version-one depth
Lanes on the Deck's time axis, zoom and playhead; points, drag, magnet; sets (game plan).

**Must connect to** (build prompt §12): Its stage is PAN+'s scene. Ridden passes are takes. A re-render starts from the ridden module.

## Tests
- A point added, moved and copied by real pointer events replays identically (game plan).
- Recorded timing is shifted by the output latency (build prompt §11).
- Connection proof (build prompt §12): A ridden pass becomes a take, and only its channel re-renders.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- Lane groups called sets is an unconfirmed proposal (build prompt §3).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | any control |
| Context class | Lane |
| Runs on | A room, and lanes under the Deck's channels. |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | all |
| Render behaviour | n/a path |
| Format behaviour | to fill |
| Library roles | none |
| States | hatched band under unrendered stretches |
| Keys and exceptions | A, 1–9 for lane sets |
| Guide and tour | to fill |
| Demo versus build | see below |
