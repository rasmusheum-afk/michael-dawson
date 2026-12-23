# Reverb (R)

**Status:** Revision 10: the window at its artifact's full size again, larger dials, scrolling; its words in H (`tests/browser/v10-windows.spec.ts`). Before that: After the owner's Quad Reverb artifact (owner's notes, 2026-12-10; format 33), the sound and the window. The sound: its four engines (Room, Hall, Plate or Spring, Space with five spaces or an impulse response from `Impulses/`), the age and frequency territories, Carve, Align, Clarity, the cuts, Width, Pre-delay and Mix, 64-bit, ported in `crates/modules/src/reverb_quad.rs`, with its five presets; proved against the artifact's own code within 10⁻⁵ of the peak in 24 cases at 44.1 and 48 kHz (`apps/web/src/session/reverb-parity.test.ts`). The window: the artifact's page (`packages/ui/src/desk/ReverbQuadBody.tsx`): presets, the stage (Song and Impulse), the transport, the four engine cards with their views, Balance, Territory with the priority, Negotiate, the macros and the output; proved by `tests/browser/reverb-artifact.spec.ts`. A new Reverb is the Quad Reverb (all reverb on an aux, 30 % on a clip). Departures and what is open are in `../gaps.md`. Before it: four engines blended by a puck (`crates/modules/src/quad.rs`, format 17), and the Hall alone before that; older projects keep theirs until "Use the Quad Reverb".
**Sources:** draft pp. 63–67; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: `reference/demos/quad-reverb.html`.
**Context class:** Tailed (build prompt §12, the plan's suggestion). **Path:** Rendered (`docs/decisions.md`; game plan).

## Purpose
A compound reverb with four engines, each doing what it is best at: Room places the source, Hall supplies the tail, Plate adds sheen, Space brings a real space (p. 63).

## Controls
As laid out on pp. 63–67, including the dials (p. 65), quadrants and right-click Focus, Solo, Copy as IR (p. 66). Changes (build prompt §12): drop Apply, History, the P and V keys and the impulse drop target; impulses come from `Impulses/`; the 250 ms debounce and 40 ms crossfade become the graph's draft-then-final rule.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Clip, set and channel; usually on an aux (build prompt §13; game plan P3).

## Version-one depth
Four engines, a 250 ms debounce, a 40 ms crossfade to the new render and a tail of up to 20 s (p. 67; game plan). Phase 3 builds one engine.

**Must connect to** (build prompt §12): A tail of up to 20 s, the longest the graph must carry. Impulses come from the Library. Aux sends feed it.

## Tests
- The tail never exceeds 20 s and ends without a click, and a looping preview folds it seamlessly (p. 67; game plan).
- 64-bit processing where the draft says so, with a decorrelation seed in the recipe (p. 67; engine rules 4–5).
- Connection proof (build prompt §12): The tail survives past the clip's end, and a new impulse re-renders only what the tail touches.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
None logged.

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | aux sends or the channel chain |
| Context class | Tailed |
| Runs on | Clip, set and channel; usually on an aux |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | every control |
| Render behaviour | Rendered path |
| Format behaviour | to fill |
| Library roles | Impulses/, Presets/ |
| States | all four |
| Keys and exceptions | no P, V |
| Guide and tour | to fill |
| Demo versus build | see below |
