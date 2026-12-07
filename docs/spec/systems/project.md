# Project and workspace

**Status:** Phase 3 in progress: the model (sources, channels, clips), Deck edits with refusals, and the undo model with History and the three-way merge are built and tested (`packages/project/src/{model,edits,history,merge}.ts`). Files are built too: versions (⌘S, ⇧⌘S with a note), autosave 3 s after a change with restore after a crash, `.history.json`, the Projects panel (⌘O, ⌘N, Reopen last session), the remembered workspace folder, and the format 1 → 2 migration (`packages/project/src/file.ts`, `file.test.ts`; `tests/browser/projects.spec.ts`).
**Sources:** draft pp. 2–3, 9–12, 23–24, 38; build prompt §6; revision plan, "Library roles".

## Purpose
A project file holds instructions, never audio and never app code; the workspace folder holds everything the user owns (p. 2). The app, the workspace folder and the project files inside it are three separate parts, none ever duplicated (build prompt §6).

## Controls
Workspace layout (build prompt §6; pp. 9–10): `AudioLibrary/` (with `References/`, `Impulses/`, `Presets/`), `Projects/<name>/<name> — vN.json`, `.autosave.json`, `.history.json`, `Renders/`, `Notes/usability.md`.

Lifecycle (pp. 2–3, 11; build prompt §6):
- Project Browser lists name, last edited, number of versions; New Project (⌘N), Open (⌘O), Show Audio Library, Reopen last session.
- Top bar: project name, version, and Saved / Unsaved changes / Autosaved 12 s ago.
- ⌘S updates the current version; ⇧⌘S saves a new version with an optional note. Versions are never overwritten; Version History opens or restores any of them.
- Switching projects saves first (no "save changes?" prompt). Duplicate Project copies only the project file. After a crash, reopening offers the autosave.

## Runs on
`packages/project` (model, migrations, resolve), the disk worker (files), the page (pickers).

## Version-one depth
Model fields (build prompt §6):

| Part | Fields |
| --- | --- |
| Project | format version, engine version, sample rate, format switch, tracks, pool, grid, sets, switched-off history ids, version counter, length, latency account |
| Source | id, fingerprint, name, take family, sync offset (samples), synced flag. Peaks and onsets are cache |
| Track | id, name, colour, gain, pan, mute, solo, arm, take family, clips, takes, module chain with recipes, lanes |
| Clip | id, source, source start, timeline position, length, gain, fade-in/out lengths and offsets, anchor, badges, name, effects recipe, MXF recipe and tags |
| Take | clip fields plus label, source window offset, fence |
| Grid | beat times, swing 0.5–0.75, sub-division, feel offset, pinned beats, tempo marks, conformed flag, doubtful beats, confidence, start tempo, time signature |
| Set | id, tier, name, member ids; fewer than two clips is no set |
| Shared lanes | tempo map, key, chord lane, every automation lane with its layers |

- Every position is an integer number of samples; the demo's seconds-rounded-at-render must not be copied (p. 38).
- Every format change ships with a migration and a test (build prompt §6).
- The fingerprint is a content hash; the choice is recorded in `docs/decisions.md` (build prompt §6).
- Resolve: everything heard is derived from the project by one function, resolve, and one renderer, so what is drawn and what is played cannot disagree (p. 23).

## Tests
- Integer samples and exact joins at 44.1 and 48 kHz (`packages/project/src/samples.test.ts`). **Passing.**
- Phase 3: an old-format project opens through its migration; autosave restores after a simulated crash; ⇧⌘S never overwrites a version. **Passing** (`file.test.ts`, `tests/browser/projects.spec.ts`).

## Gaps
- Sample rate of a project: set at creation, stored, imports converted once (build prompt §16, provisional).
- Fingerprint hash choice not yet made (Phase 3).
