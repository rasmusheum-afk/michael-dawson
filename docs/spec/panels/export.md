# Export panel

**Status:** Not started. WAV in Phase 3; three bounces Phase 7; Opus and others Phase 10.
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
