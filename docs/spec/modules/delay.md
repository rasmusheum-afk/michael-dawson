# Delay (new)

**Status:** Built (version one) in Phase 9: rendered path on clips and sets. Proof: `cargo test -p modules delay`, `packages/graph/src/delay.test.ts` (first echo on the set sample, decay by the feedback at 44.1 and 48 kHz, ping-pong, Mix 0, a tempo note following a tempo-map change, two identical renders, refusals, the file), `tests/browser/delay.spec.ts`. Open items in `docs/spec/gaps.md`.
**Sources:** draft: none (the draft has delay only inside Chorus and as Reverb pre-delay, pp. 61, 63); build prompt §12 (module tables), §13; revision plan, "Module and pages"; game plan, "Module by module". Demo: none.
**Context class:** Tailed (build prompt §12, the plan's suggestion). **Path:** Rendered (to decide) (`docs/decisions.md`; game plan).

## Purpose
A general delay, added because the draft lacks one (build prompt §13).

## Controls
Outline only (build prompt §13): Time in ms or a tempo note per side; Feedback with low and high cuts inside the loop; Mono, stereo or ping-pong (binaural follows the global format); a hero view of the repeats over time; Mix loudness-matched with a duck option.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Clip, set, channel and send (build prompt §13). After the Chorus and before the Reverb in the default order (the user may reorder; `docs/decisions.md`).

## Version-one depth
Time or tempo note, feedback with cuts, mono, stereo or ping-pong (game plan).

**Must connect to** (build prompt §12): The tempo map for time, one shared hero view, and the clip, set, channel and send hosts.

## Tests
- The first echo lands on the set sample, and each repeat decays by the feedback (game plan).
- Connection proof (build prompt §12): A tempo-note time follows a tempo-map change.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- The whole layout is provisional (build prompt §13).
- Live or rendered path still to decide (game plan).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | tempo map; after Chorus, before Reverb |
| Context class | Tailed |
| Runs on | Clip and set (channel and send not yet) |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | every control |
| Render behaviour | Rendered path, tailed to −60 dB |
| Format behaviour | to fill |
| Library roles | Presets/ |
| States | all four |
| Keys and exceptions | none assigned |
| Guide and tour | tile:delay, delay-mode, -mix, -view, -time, -feedback |
| Demo versus build | see below |
