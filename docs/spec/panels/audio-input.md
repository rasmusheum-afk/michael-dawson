# Audio input panel

**Status:** Phase 10: more than two inputs proved with a four-input stand-in (`tests/browser/inputs.spec.ts`): listed, metered, and Inputs 3 + 4 record a stereo take of exactly those inputs. Spike only (Phase 2): input choice, processing off, raw meter, calibration and the round-trip field live on a temporary panel. The real panel is Phase 3.
**Sources:** build prompt §13 ("Recording from an audio interface"); revision plan, recording; game plan, P2. The draft has no audio-input page; punch-in is pp. 31–32.

## Purpose
Hold everything about the recording input: the input list, the rate, the level meter, Calibrate and the monitoring note (build prompt §13).

## Controls
Input list by name with the channel count and rate the browser actually opened; rate mismatch warning; live raw-input meter; Calibrate (one-time loopback per interface and rate); monitoring note (direct monitoring default; software monitoring off, adds delay). A one-click diagnostics file with the device list, channel count and measured round trip (game plan).

## Runs on
Panel over any room. Input via AudioWorklet; writes via disk worker.

## Version-one depth
The handshake in `../systems/recording-clips-notes.md`, steps 1–6. Permission is asked on the first arm, never at launch, with echo cancellation, noise suppression and AGC off. First two inputs only.

## Tests
- Phase 2: the opened-settings readback is shown, not the requested settings (fake device).
- Phase 2: calibration with a simulated loopback stores the round trip and adds it to the latency account.
- Owner: the Scarlett tests (build prompt §13).

## Gaps
- More than two inputs: proved in the app past the browser (four-input stand-in); a real interface with more than two inputs is for the owner to check (`../gaps.md`).
- The diagnostics file is a game-plan addition, not in the draft or build prompt.
