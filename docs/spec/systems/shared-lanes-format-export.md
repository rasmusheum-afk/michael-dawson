# Shared systems: lanes, format switch and Export

**Status:** Lanes (Phases 3 and 6), the format switch (Phase 7) and the chord lane with typed chords and MIDI import (Phase 8; proof `packages/project/src/chords.test.ts`, `tests/browser/chords.spec.ts`, `tests/browser/chords-edges.spec.ts`) are built; Export beyond WAV waits for Phase 10. Open items: `docs/spec/gaps.md`. Revision 7 (2026-12-20): see gaps.md, "Revision 7".
**Sources:** draft pp. 3, 13, 68, 72–73, 78–79; build prompt §11 ("One lane system", "One format and one Export"); revision plan, "One lane system", "One format, one export", "One musical context".

## Purpose
Three systems sit between the rooms so every module uses them the same way: one lane system, one format switch and one Export (build prompt §11).

## Controls
- **Lanes**: Automation, EQ moves, pitch curves, Leveler gain, pan and the binaural stage are all lanes of one kind (build prompt §11).
- **Format switch**: mono / stereo / binaural, on the master's monitoring block (p. 13); a Link chip on each channel shows whether it follows the global format (build prompt §11–12).
- **Export panel** (p. 3): Mix, Stems, Channel or clip, Project bundle.

## Runs on
`packages/project` (lane data), `packages/graph` (bounces, export render), the Export panel (`../panels/export.md`).

## Version-one depth
**Lane layers** (build prompt §11; revision plan):

| Layer | Made by | Anchored to | When the audio above changes |
| --- | --- | --- | --- |
| Analysed | a module's analysis | source time | re-made, except inside pinned regions |
| Drawn | the user, smart tool | project time | stays |
| Ridden | the user, moving a control in playback | project time | stays |
| Pinned region | a hand edit to an analysed layer | the analysed layer's anchor | never overwritten by re-analysis (p. 68) |

A clip that moves keeps its analysed data and leaves its ridden data behind (decided in build prompt §11; the draft is silent).

**Shared musical lanes**: tempo map, key and chord lane are read by every module; no module keeps its own (build prompt §11, §13).

**Format**: every module states its behaviour in mono, stereo and binaural and at 44.1 and 48 kHz. The active format renders first, the other two in background; Export waits for all three (`docs/decisions.md`).

**Export** (p. 3; build prompt §11): always asks where (save dialog or folder picker starting in `Renders/`); remembers last choices per project; renders offline with progress and time left, keeps the app usable, cancels without a half-written file; shows Master Metrics loudness and true peak for the range and never changes loudness itself; names the file and folder on success; explains a refused write and offers another place; applies dither whenever it lowers bit depth.

| Format | Route | Standing |
| --- | --- | --- |
| WAV 16/24/32f | written by the app | v1 |
| Opus | WebCodecs AudioEncoder | v1, Phase 10 |
| AAC | WebCodecs AudioEncoder | depends on platform; test first |
| MP3, FLAC | not confirmed | test before promising |

## Tests
- Phase 6: a moved clip keeps its analysed lane and leaves its ridden lane in place.
- Phase 6: a hand edit inside a pinned region survives re-analysis.
- Phase 3: WAV export hash matches the render; a cancelled export leaves no file.
- Phase 7: all three bounces render; switching formats keeps time alignment.

## Gaps
- Export formats beyond WAV and Opus (build prompt §16).
