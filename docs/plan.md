# Plan

From the game plan (`reference/game-plan.pdf`). Each phase ends with a test Claude runs and a check only the owner can make. Stop at each gate and check in with the owner.

| Phase | Built | Claude proves | Owner checks |
| --- | --- | --- | --- |
| P0 Ground | Repo, CLAUDE.md, rules, skills, subagents, hooks; 35 spec files; test harness | Hooks fire on an edit; every spec cites its pages; the build writes one HTML file | Put the draft, revision plan and demos in `reference/`; read three module specs |
| P1 Engine spike | Deterministic Rust maths, one rendered node, OPFS cache, worklet playback, one-file build with CSP hashes, local script with headers | Same hash on ten runs and after cache delete; zero underruns; both memory modes | Hash suite in Edge and on a second OS; listen to a test tone for clicks |
| P2 Recording spike | One armed channel: permission, inputs, meter, loopback calibration, chunked write | Fake-mic take lands at the right position and survives a lost device | Scarlett at 44.1/48 kHz on macOS and Windows; unplug mid-take; send diagnostics |
| P3 Vertical slice | Deck core, Desk core (Utility, EQ, Compressor live, Reverb on an aux), one fader lane, WAV export, notes card | Draft's healed-cut, fade and undo tests (p. 39); correct node marking; export hash | Mix a short session; judge latency; first usability notes |
| P4 Deck depth | Snap, Quantize, Sync, Follow the music, takes and comping, MXF, sets with tiers | Draft's MXF, Follow, Sync and undo tests (p. 39) | Edit a real multitrack session by ear |
| P5 Clip layer | Effects chip, clip/set EQ and Reverb, Noise editor, clip cache | Clip edit marks only its span; set effect per member | Judge the Noise editor |
| P6 Lanes | Automation room, Smart-rider + Leveler, pinned regions, PAN+ | Live upstream of rendered works; pinned regions survive | Judge rides and the Leveler |
| P7 Master chain | Master EQ, Master Compressor, Maximizer, Metering, three bounces | True peak under ceiling; bounces finish | Match loudness against references |
| P8 Musical context | Pitch, Bloom, chord lane, tempo map, MIDI import | Planted drift corrected; Bloom partials on target | Judge Pitch and Bloom |
| P9 The rest | Saturation, Chorus, Spectral Attenuator, Delay, tape stop/start, polarity, dither | Each module's tests on clip, set and channel | Module-by-module listening |
| P10 Hardening | Opus and other exports, Library roles, cache budgets, more inputs, keyboard and screen-reader pass | Long session within memory and storage ceilings | A day of real use; screen-reader pass |

## First five sessions

1. **Spec cut**: 35 spec files, each citing pages; gaps in `docs/spec/gaps.md`. *(Done 2026-12-06.)*
2. **Scaffold and gates**: layout, CLAUDE.md, rules, skills, subagents, hooks, boundary test. *(Done 2026-12-06.)*
3. **One-file build and local script**: inline workers, worklet and WebAssembly; CSP hashes; isolation headers. *(Done 2026-12-07.)*
4. **Deterministic DSP crate**: gain and biquad with libm; first golden hash. *(Done 2026-12-07.)*
5. **Render, cache, play**: worker render into OPFS, worklet playback, out-of-date marking. *(Done 2026-12-07.)*
