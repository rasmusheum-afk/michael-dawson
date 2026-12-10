# Noise editor (N)

**Status:** Built as a clip and set tool (Phase 5): engine, window, tiles, areas in source time (a set's in timeline time, shown and rendered whole, owner's notes 2026-12-09). Proofs: `crates/modules/src/noise.rs` tests (hum down ≥18 dB, the note within 1 dB, at 44.1 and 48 kHz; untouched outside a treat area; same bits twice), `packages/graph/src/clipfx.test.ts` (moving the clip keeps its model), `tests/browser/noise.spec.ts`. What is left open is in `docs/spec/gaps.md`. Owner's notes, 2026-12-10: the wheel alone zooms time (`tests/browser/noise.spec.ts`).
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
| Keys and exceptions | no N or A keys (build prompt §12) |
| Guide and tour | to fill |
| Demo versus build | see below |
