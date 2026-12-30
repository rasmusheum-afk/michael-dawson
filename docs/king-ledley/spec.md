# King Ledley

Status: first build, 2026-12-30. Proved by `cargo test -p ledley`, `packages/ledley` and
`apps/ledley` (vitest) and `tests/ledley` (Chromium). Not yet heard on real recordings.

A second application beside Michael Dawson: it builds stems out of hundreds or thousands of
recordings of the same pieces. MIDI is the reference by which recordings are recognised, lined up,
sorted, processed and summed. Source: the owner's plan and answers of 2026-12-30, cited here as
"plan" and "answer N".

## Where it lives
- `crates/ledley` (engine), `crates/ledley-wasm` (its boundary), `packages/ledley` (session,
  sorting, plans, engine calls) and `apps/ledley` (window, workers, one-file build, local script).
- It uses Michael Dawson's `dsp-core` and `modules` crates and his WAV and MP3 code as they are.
  Nothing of Michael Dawson's was changed.
- `pnpm build:ledley`, `pnpm serve:ledley` (port 4183), `pnpm e2e:ledley`.

## Songs
- A session holds songs, and a song holds parts: MIDI tracks, each a single line, polyphonic,
  chords or percussion (plan 1). The kind is guessed on import and can be changed.
- Parts lie on one timeline as on the Deck. Notes opens a part on the grammar of the Pitch window
  (answer 20): move, stretch, velocity, cents, just intonation over a tonic, and glides with Bézier
  handles. The other parts lie behind as ghosts that fade in and out. A plain synthesizer plays it.

## Sort
- Recordings are read where they are, never copied or changed. WAV and AIFF are read by the workers;
  FLAC, MP3, M4A, OGG and Opus by the browser.
- **Match.** Pitch classes and rises are compared with every part at every place, then read note by
  note: heard or not, early or late, cents off, level. A recording below the fit set in Sort is
  uncategorized (0.50; true matches in the tests lie at 0.62 to 0.97, wrong ones at most 0.46).
- **Split by notes** (plan 2.3, answer 4): only the upper or lower halves of chords, one stretch of
  the song, or some of the drums. More than 10 % of the part's recordings, and at least two.
- **Split by name** (plan 2.4, answer 6): a bank in English, Norwegian, Swedish, Danish, German,
  French and Spanish with abbreviations, compounds and misspellings. Small groups join their family.
- **Tiers** (plan 2.5, answers 7 and 8): 5, 10, 15, 15, 15 and 40 % within each category. The score is
  audio 50, timing 25 and pitch 25 (percussion: audio 65, timing 35), and the sliders change it.
  Audio is half noise floor, a quarter clipping, a quarter content over 12 kHz that follows the notes.
- **To check** (answers 3 and 9): too clean a floor, evenly spaced spectral peaks, a near tie between
  two parts, or another repeat that fits as well. Nothing is left out by itself.

## Lead
- A category made a lead opens as one channel. M sets marks; ↑ and ↓ go through tier 1 in the stretch
  under the playhead; ⌥ ↑ and ⌥ ↓ through the other tiers, tier 2 first (answer 10).
- Takes are rendered to the end of step five before they are comped (answer 12). The result is the
  lead composite: the master lead unless another is chosen, with a box of its own in Export.

## Chain
In order, each with a switch, settings for all, and settings for one category:
1. **Low cut**, a semitone below the part's lowest note; percussion 20 Hz.
2. **Noise editor**, Michael Dawson's, taught by the recording's own pauses. Skipped without pauses.
3. **Pitch**, the Pitch guide on single lines: auto-wow in tier 1, pivot in 2 and 3, auto-dip in 4 to
   6. Chords and polyphony only dip, note by note.
4. **Quantize**, phrase by phrase (hits one by one), to where the rhythm reference plays: the
   percussion's master lead unless another is chosen (answer 13), else the MIDI.
5. **Smart-rider** on single lines (answer 12).
6. **Match lead**: 3 to 10 bells that only cut, gliding every 10 ms, toward the master lead's Bark
   spectrum. The aim is a spread of ±4 dB; freedom from artifacts comes first (answer 14).
7. **Phase**: each phrase moves up to ±8 ms, percussion ±2 ms (answer 15).
8. **Level** between steps and at the end: −23 LUFS with a soft limiter.

## Export
- Categories down, tiers across, master leads beside them, coloured as the parts. Ticked boxes become
  a stem per category, per box or per song.
- Every stem is levelled again to its target (−18 LUFS, −1 dBTP), whatever is ticked (answer 16).
- Stems of a song start at its first sample and are equally long: the last note and four seconds.
- Mono, or stereo with shares left and right, how far, and a graph. Drawn once for the whole piece
  (answer 18), evenly within every tier. Master leads stay in the middle.
- Uncategorized files make one stem of their own, only levelled (answer 17).

## Decided on the way
- **AI detection is left out** (answer 3). Published detectors were tested on full mixes, not stems,
  and their authors advise a human check. Only the two hints above remain.
- One sample rate, 48 kHz. Recordings are read as a mono sum.
- Renders are named by everything that shapes them, engine included, so an old one is never used
  after a change. They are kept as 24-bit mono in the browser's storage and can be freed at any time.
- Sessions are kept in the browser as you work, and saved to a `.ledley` file on request.
- A mark, a take, a note and a setting are each one named undo step.
- An export never writes over a file: the same boxes exported again get a number after the name.
- A recording sent to another part and back returns to what the matching had found, without being read again.
- The Coda stands where Michael Dawson has the Dal Segno (answer 19). Background #1C1D22.

## Gaps
- A recording must play at the MIDI's tempo: its place is matched, not its speed. Drift within it is
  corrected phrase by phrase up to the furthest move.
- The Pitch guide moves sound by at most 50 ms, so a long phrase that is far off is only partly tuned.
- Chords are never retuned, only dipped.
- Phase never flips polarity.
- Whole parts cannot be dragged along the timeline, only their notes.
- A finished stem cannot be played inside the app.
- The engine has no golden test yet; adding one needs the owner's word.
- Nothing has been tried on real recordings. The thresholds for fit, splits and hints come from
  generated ones and are the first thing to adjust.
