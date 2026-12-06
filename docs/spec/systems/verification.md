# Verification

**Status:** Harness in place (Phase 0): cargo test, vitest, boundary check, Playwright. Golden audio from Phase 1.
**Sources:** draft pp. 38–39; build prompt §14; game plan, "What Claude cannot check", "How a Claude session works".

## Purpose
A feature is done only when a test that was run proves it, and the proof is named before the code is written (build prompt §14).

## Controls
`pnpm test`, `pnpm e2e` (see `CLAUDE.md`).

## Runs on
| Layer | Tool | Proves |
| --- | --- | --- |
| Unit and property | cargo test, vitest | pure behaviour: maths, resolve, grid, recipes, migrations |
| Golden audio | a recorded hash per render, recipe and engine version | a change to the sound is deliberate |
| Determinism | render twice, one worker and four, Chrome and Edge | same recipe, same audio everywhere |
| Browser loop | Playwright, Chromium, real pointer and key events | every gesture, then project data and rendered audio |

## Version-one depth
Properties from the draft (pp. 38–39):

| Property | Test |
| --- | --- |
| Clean joins | a healed cut renders bit-identical; after random edits no sample step above a threshold at a boundary |
| Fades | a long fade over a take shows no level dip |
| Magic crossfade | paths on the same pitch within 0.1 cent; weights sum to one; first and last samples match; three clips meet sample-exactly |
| Follow the music | 90% of beats within 15 ms; the hats-and-snare dropout marked doubtful |
| Sync | planted offsets (46 ms, up to 180 ms) recovered within 5 ms; weak case low confidence |
| Undo | exact round trips; switching an edit off and on returns the same project |
| Gestures | every pointer gesture produces its undo label and status message |

The fixture is the draft's synthetic session (drifting band against 100 bpm, comp takes, two chord takes a few cents apart, late parts), generated with a fixed seed, kept in a test folder, never shipped (p. 38).

Every module and room adds: determinism, formats (mono/stereo/binaural, 44.1/48 kHz), history, render states, keys against the key map, Guide entries.

**Owner-only checks** (game plan; build prompt §14): sound quality by ear; the audio interface and latency; second system and browser; real-time load; feel; screen reader.

## Tests
- Phase 0 harness: `pnpm test` (16 vitest tests, cargo, boundaries, tsc) and `pnpm e2e`. **Passing.**
- Hooks: PostToolUse type-checks and tests the touched package; PreToolUse asks before edits to `tests/golden/` and `docs/decisions.md` (`scripts/hooks.test.ts`). **Passing.**

## Gaps
- Playwright cannot download its browser in the cloud session; `CHROMIUM_PATH` points it at an installed Chromium.
