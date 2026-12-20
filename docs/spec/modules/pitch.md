# Pitch (P)

**Status:** Rebuilt as the owner's Pitch guide (owner's notes, 2026-12-19): Auto-Dip, Auto-Wow and Pivot against the melody lane, which takes fine pitch and glides; Tune by ear per clip. Its window is the guide's own, ported (owner's note, 2026-12-20): the roll edits the melody (Select and Draw, cents, glides), Melody tone, Original and Processed, Alignment with Match melody to audio, the melody bank, MIDI tracks with pitch bend as fine pitch. Proof: `crates/modules/src/pitch_guide.rs` tests, `packages/graph/src/clipfx.test.ts` ("the Pitch guide"), `packages/project/src/musical.test.ts`, `packages/project/src/chords.test.ts` (MIDI as a melody), `packages/ui/src/desk/pitchRoll.test.ts`, `tests/browser/pitch.spec.ts`. Open items: `docs/spec/gaps.md`, "Revision 5" (the port's readings under "The Pitch guide's window and MIDI, ported"). The pitch graph before it is retired.
**Sources:** draft pp. 52–56; build prompt §12 (module tables), §13; revision plan, "Module and pages"; game plan, "Module by module". Demo: `reference/demos/ipa-pitch-studio.html`.
**Context class:** Whole-clip (build prompt §12, the plan's suggestion). **Path:** Rendered (`docs/decisions.md`; game plan).

## Purpose
Pitch correction where every note has a target from the highest-priority source that applies: manual, melody, chords or 12TET (p. 52).

## Controls
As laid out on pp. 52–56: raw and average pitch traces, note targets, corrections in cents, Strength and Natural feel (pp. 53, 56). Changes (build prompt §12): a clip and set tool only, with no Desk tile; drop Apply, History, Simple/Detailed and the V, P, S, G keys; Draft and Final become the render states.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building. Since the owner's notes of 2026-12-10 the window follows the owner's pitch graph artifact instead (`docs/spec/gaps.md`, "Pitch after the pitch graph artifact").

## Runs on
Clip and set only (build prompt §13). Second in the clip chain after the Noise editor.

## Version-one depth
Raw and average pitch traces, note targets from chords, MIDI or a tuning, corrections in cents (game plan).

**Must connect to** (build prompt §12): Chord input moves to the shared chord lane. The pitch curve is an analysed lane. Bloom reads its tuning from the clip's pitch data.

## Tests
- A planted 14-cent drift is corrected within tolerance (game plan), and unvoiced stretches are never shifted (p. 53).
- Connection proof (build prompt §12): A moved clip keeps its pitch curve.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- Host sync as a chord source (p. 55) is out of scope (build prompt §13).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | clip source after the Noise editor; reads the chord lane |
| Context class | Whole-clip |
| Runs on | Clip and set only |
| Controls and Detail | see Controls |
| Context strip | none: the Effects card opens it |
| Lanes | pitch curve as analysed layer; the graph's chord strip edits the shared chord lane |
| Render behaviour | Rendered path |
| Format behaviour | mono and stereo clips; one analysis on the mono sum drives both channels; binaural follows on the channel |
| Library roles | none |
| States | all four |
| Keys and exceptions | no V, S, G and no tool keys; in the graph P puts a point at the playhead and C places the chosen chord (actions, not tools) |
| Guide and tour | pitch-graph, pitch-controls, pitch-legend, pitch-pop |
| Demo versus build | see below |
