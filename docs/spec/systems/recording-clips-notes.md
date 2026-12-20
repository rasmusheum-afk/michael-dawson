# Recording, clip processing and the notes card

**Status:** Recording spike built and proved headless (Phase 2: takes, placement, fades, chunked WAV, lost device; `tests/browser/recording.spec.ts`); owner checks on real interfaces open. Punch-in on the Deck built (Phase 3: arm, Audio input panel, ⇧R over an area, one "Record take" step; `tests/browser/punch.spec.ts`). Notes card built (Phase 3; `tests/browser/notes.spec.ts`). Clip layer in progress (Phase 5: the Effects chip with EQ and Reverb on clips, takes and sets, the clip cache; `packages/project/src/effects.ts`, `packages/graph/src/clipfx.ts`; proof `clipfx.test.ts`: a clip edit marks only its cache, a set effect runs on each member with one setting, bypass is bit-identical to dry, the tail rings past the clip; `tests/browser/clipfx.spec.ts`); tape stop and start, polarity and dither built in Phase 9 (chips and clip chain; `crates/modules/src/tools.rs`, `packages/graph/src/tools.test.ts`, `tests/browser/tools.spec.ts`). FX are renders since the owner's notes of 2026-12-10: one effect is tried, then rendered into a new file put in over exactly the selection as a take, tail included, the original underneath (`packages/graph/src/fxrender.ts`, `packages/project/src/fxrender.ts`; proof `fxrender.test.ts`, `tests/browser/fx-selection.spec.ts`). Revision 7 (2026-12-20): see gaps.md, "Revision 7".
**Sources:** draft pp. 10, 31–32, 61; build prompt §13; revision plan, recording section; game plan, P2 and "What Claude cannot check".

## Purpose
Build the four things the demos faked: recording from an audio interface, effects on single clips and sets, a general Delay (see `../modules/delay.md`), and a way to capture the owner's usability ideas (build prompt §13).

## Controls
- Audio input panel: see `../panels/audio-input.md`.
- Effects chip on the context strip for a selected clip or set; opens the same module windows, titled with the clip or set (build prompt §13).
- Notes card: a key chord (⌥⌘N, provisional) opens a one-line card over any room; Enter saves; Esc closes. No button, menu item or shortcut-sheet entry (build prompt §13).

## Runs on
AudioWorklet (input frames) → disk worker (chunked writes); clip nodes in the graph; the page for the notes card.

## Version-one depth
**Recording handshake** (build prompt §13, intended design; untested on hardware):
1. First arm asks for input permission with echo cancellation, noise suppression and AGC off.
2. List inputs by name, reading back the channel count and rate actually opened.
3. Warn when interface and project rates differ; convert the take once.
4. Live meter on the raw input.
5. One-time loopback calibration per interface and rate; stored; added to the latency account.
6. Direct monitoring by default; software monitoring off with a note that it adds delay.
7. Punch-in as in the Deck; write to a Library file in small pieces; place the take earlier by the measured round trip.
8. On unplug or lost permission: stop, keep what was written, toast.

Punch-in rules (pp. 31–32): 5 ms fade at each end; new source "Take N (punch bar.beat)" in the channel's take family, marked synced; put in as a take for exactly the captured stretch; undo step "Record take".

Limits: build for the first two inputs; latency comes only from calibration.

**Clip and set effects** (build prompt §13):

| Runs on | Modules |
| --- | --- |
| Clip and set only | Noise editor, Pitch; tape stop/start, polarity, dither |
| Clip, set and channel | EQ, Spectral Attenuator, Compressor, Saturation, Bloom, Chorus, Reverb, Delay, Smart-rider |
| Channel only | Utility, Send, PAN+ |
| Master only | Master Compressor, Master EQ, Maximizer, Metering |

A clip's effects belong to its recipe and render into the clip's own cache; an edit re-renders that span and marks the channel chain out of date over the same span. Clip chain order: Noise editor and Pitch, then tape and polarity, then the channel's order. A set effect applies to each member with one linked setting. A clip edit belongs to the clip's channel's history.

**Small tools**: tape stop/start (edge treatment beside fades; shares the Chorus Tape engine, p. 61); polarity inversion (a chip; reversing already exists, p. 10); dither (clip bounce to a lower depth; Export applies it whenever it lowers depth).

**Notes bank** (owner, 2026-12-07: "not tied to the timeline, a bank outside the main views"): ⌥⌘N opens a window of its own at the left over any room, listing every note so far, newest first, with the line to write the next; Return saves and keeps the window open; Esc closes. Each note still captures room and selection, open module and settings, the Guide's name for the element under the pointer, the last few history steps, app and engine version, date and time. Appends a dated entry to `Notes/usability.md`. No screenshot.

## Tests
- Phase 2: with the fake-microphone file, a take lands in the Library at the stored round-trip position and survives a simulated lost device; memory stays under a ceiling for a long take (game plan).
- Phase 5: a clip edit marks only its span; a set effect applies per member with one linked setting.
- Phase 3: a note is appended with its context fields.
- Owner: Scarlett at 44.1 and 48 kHz on macOS and Windows, one and two inputs, unplug mid-take, diagnostics file (build prompt §13).

## Gaps
- How many inputs the browser can deliver (build prompt §16).
- Set effect semantics, clip chain order, clip history ownership, dither as a clip tool, the notes chord: all provisional (build prompt §16).
