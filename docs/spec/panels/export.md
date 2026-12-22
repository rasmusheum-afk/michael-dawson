# Export panel

**Status:** Revision 9: MP3 (320 kbps, LAME) beside WAV and Opus (`v9-clips.spec.ts`). Before that: Version 8: Stems built (one WAV per channel, group bus and aux, one pass; vitest `stems.test.ts`, Playwright `v8-stems.spec.ts`). Phase 3, Mix WAV built: offline render in a worker with progress, time left and cancel; loudness and true peak before writing; the file's audio hash equals the render's; 16 and 24 bit are dithered (cargo, vitest `export.test.ts`, Playwright `export.spec.ts`). Phase 10: Opus through the browser's WebCodecs AudioEncoder, packed into Ogg Opus by the app (`packages/audio/src/ogg.ts`; Playwright `export.spec.ts` decodes it back to the rendered length). Stems, bundle and the other formats are later.
**Sources:** draft p. 3; build prompt §11 ("One format and one Export"); revision plan, "One format, one export".

## Purpose
The one place anything leaves the app, and only where the user sends it (p. 3).

## Controls
One dialog with what, format, range and destination, remembering the last choices per project (build prompt §11):

| Export | What you get |
| --- | --- |
| Mix | one WAV of the master, 16-bit, 24-bit or 32-bit float; whole project, loop range or selection; mono, stereo or binaural |
| Stems | one WAV per channel, group bus or aux, into a picked folder |
| Channel or clip | the rendered audio of one channel or clip |
| Project bundle | the project file plus the audio it uses, as a folder or one uncompressed zip |

## Runs on
Panel over any room; render workers for the offline render; disk worker for writes.

## Version-one depth
Always asks (save dialog or folder picker starting in `Renders/`, any folder allowed); offline render with progress and time left, app stays usable, cancel leaves no half-written file; shows Master Metrics loudness (LUFS) and true peak for the range and never changes loudness; plain confirmation naming file and folder; a refused write says why and offers another place; dither whenever bit depth is lowered; waits for all three format renders (build prompt §11).

## Tests
- Phase 3: Mix WAV export hash matches the master render.
- Phase 3: cancelling leaves no file.
- Phase 7: Export waits for all three bounces.

## Gaps
- AAC, MP3, FLAC unconfirmed; WAV and Opus first (build prompt §16).
