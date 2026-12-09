# Audio Library panel

**Status:** The panel, the clip manager, is built (owner's notes, 2026-12-09): I or Library opens AudioLibrary/ as it is on disk with folders, totals, uses, Go →, filters, sort, search, drag onto channels and files made takes of a channel (`packages/project/src/library.test.ts`, `tests/browser/library.spec.ts`); relink and the count across other projects follow (`../gaps.md`). Phase 10: role folders `References/`, `Impulses/`, `Presets/` made; module presets save to and load from `Presets/<Module>/` (`tests/browser/presets.spec.ts`); impulses and references wait for their modules (`../gaps.md`). Phase 3 in progress: import copies a file into `AudioLibrary/` once and reuses it by fingerprint (`apps/web/src/workspace/workspace.ts`; proof in `tests/browser/deck.spec.ts`). The panel itself, use counts and relink follow. Phase 10 (roles).
**Sources:** draft pp. 9–12; build prompt §6 (Audio Library rules), §12 (Library roles); revision plan, "Library roles".

## Purpose
A view of the real `AudioLibrary/` folder, where originals live once each and edits are recorded on uses (pp. 10–12).

## Controls
Folder tree exactly `AudioLibrary/` (renames and moves change the real folder and vice versa); per-file use count ("3 uses" or "unused") and a second count for other projects; per-folder totals ("4 files · 6 uses"); filters All / Used in this project / Unused; sort by name, date, length or uses; search across the library; Go → scrolls and zooms to a use. On a clip: Show in library, Select all uses, Replace source; hover reads "kick.wav · use 2 of 3" (pp. 10–12).

## Runs on
Panel over any room in the module window's frame (build prompt §8); disk worker for reads.

## Version-one depth
- Files and uses are separate; an edit never creates a library entry (p. 10).
- A dropped-in file is placed once; audio already there is recognised by fingerprint and reused.
- A missing file marks its clips red and opens Relink, which finds renamed files by fingerprint; a file changed on disk is marked.
- Folder roles replace per-module file pickers: `References/` (Master EQ, Metering), `Impulses/` (Reverb), `Presets/` (one subfolder per module) (build prompt §6, §12).
- Recorded takes are written here as new sources (build prompt §13).

## Tests
- Phase 3: importing the same audio twice creates one file and two uses.
- Phase 3: a renamed file is relinked by fingerprint.
- Phase 10: Reverb lists impulses only from `Impulses/`.

## Gaps
None logged.
