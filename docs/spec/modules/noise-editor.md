# Noise editor (N)

**Status:** Revision 10 (owner's notes, 2026-12-23, first where they differ from what follows): the spectrogram fills the window, laid out after RX: one bar, the overview always shown, the picture at least 320 px and otherwise all the height left, Floor, Ceiling, legend and readout on the line under it; settings, results and areas below by scrolling. The trackpad moves along time and with ⇧ along pitch: along the axis scrolls, across it or a pinch zooms. The words are in H (`tests/browser/noise.spec.ts`, `tests/browser/v10-windows.spec.ts`). Before that: Rebuilt after the owner's Spectrogram Noise Editor artifact (owner's notes, 2026-12-10): its measures, model rows and three pictures (the sound itself is held bit for bit until ENGINE_VERSION 2) and its window, laid out as the artifact's three cards. Built in Phase 5 as a clip and set tool, areas in source time (a set's in timeline time, shown and rendered whole, owner's notes 2026-12-09). Proof: `apps/web/src/session/noise-parity.test.ts` (the artifact's code beside the engine in 5 cases), `cargo test -p modules noise` (17 tests: hum down ≥18 dB with the note within 1 dB at 44.1 and 48 kHz, untouched outside a Treat area, the sound before the rebuild pinned in 20 cases), `packages/ui/src/desk/noisePaint.test.ts` (7), `packages/project/src/noise.test.ts` (2), `packages/graph/src/clipfx.test.ts` (moving the clip keeps its model; the window's pictures do not change the sound), `tests/browser/noise.spec.ts` (9). Open items in `docs/spec/gaps.md`.
**Sources:** draft pp. 40–42; build prompt §12 (module tables), §13; revision plan, "Module and pages"; game plan, "Module by module". Demo: `reference/demos/spectrogram-noise-editor.html`.
**Context class:** Whole-clip (build prompt §12, the plan's suggestion). **Path:** Rendered (`docs/decisions.md`; game plan).

## Purpose
A spectrogram editor that learns a noise model from a sample region and removes noise, as a clip and set repair tool (pp. 40–42). The draft also calls it the Spectrogram Editor (p. 1); log the old name as an alias (build prompt §12).

## Controls
As laid out on pp. 40–42. Changes (build prompt §12): a clip and set tool only, with no Desk tile; drop Apply, the N and A keys and the area-only undo; per-area Reduction and fades go on the context strip; add the time zoom and overview strip the draft asks for. The "Apply to" area kind is renamed Treat area; the freshness dot becomes the four render states.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Clip and set only (build prompt §13). First in the clip chain.

## Version-one depth
The draft's spectrogram editor as a clip and set tool (game plan).

**Must connect to** (build prompt §12): The noise model is analysis data in source time. A Noise sample is a region of the clip, never a file.

## Tests
- A planted tone inside noise is selected and removed, and audio outside the region stays within tolerance (game plan).
- Connection proof (build prompt §12): Moving a clip moves its noise model with it.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- The signal-to-noise tile stays demo-only (p. 42).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | clip source; feeds Pitch, then the rest of the clip chain |
| Context class | Whole-clip |
| Runs on | Clip and set only |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | analysed layer (noise model, spectral areas) in source time |
| Render behaviour | Rendered path |
| Format behaviour | to fill |
| Library roles | none |
| States | all four |
| Keys and exceptions | no N or A keys (build prompt §12); 1 to 3, X, B and D held, Enter adds an area, the arrows, + − 0 |
| Guide and tour | an entry for every part of the window (`noise-about` to `noise-keys`); no tour step |
| Demo versus build | see below |
