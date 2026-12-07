# State of the build

Read at the start of every session; update at the end. Keep it short.

**Phase:** 2, Recording spike (passed on the owner's Mac; Windows open). **Updated:** 2026-12-07.

## Done
- Repository layout, pnpm workspace, Cargo workspace.
- `CLAUDE.md`, `.claude/` rules, five skills, three subagents, two hooks.
- Package-boundary check, proved to fail on a planted bad import.
- One-file build (`apps/web/dist/michael-dawson.html`) and the local script with the
  isolation headers; a Playwright test loads it with `crossOriginIsolated` true.
- `reference/` holds the draft, revision plan, build prompt, game plan and 14 demos.
- The spec cut: 35 files in `docs/spec/`, the draft's open questions in `docs/spec/gaps.md`.

- Phase 1: libm gain and biquad (`crates/dsp-core`), the test node and first golden
  (`tests/golden/test-node.golden`, 9c7604b34e946e2e, approved by the owner), the
  WebAssembly engine compiled once and shared, the render graph with cache keys and
  marking, a render worker caching in OPFS, the player worklet (shared memory and
  message transfer), the CSP hashed after inlining. Browser gate tests pass.

- Phase 2 (spike): arm with echo, noise and gain processing off and read back what opened;
  raw input meter; loopback calibration and a stored round trip per interface and rate;
  takes written to a WAV in pieces by a disk worker (shared ring, or pooled batches without
  isolation), placed earlier by the round trip with 5 ms fades and named "Take N (punch 2.1)";
  an unplugged input keeps the take; diagnostics file. Proved headless with a fake microphone
  in both modes, sample-continuous (`tests/browser/recording.spec.ts`). Reviewed by dsp-reviewer.

## Next
- Phase 3 after the owner's recording checks.

## Waiting on the owner
- Phase 2 checks with the Scarlett (docs/to-try.md): 44.1 and 48 kHz, calibrate, record,
  unplug mid-take, send the diagnostics file. macOS now; Windows when convenient.
- Phase 1 checks still open: Edge, and Windows.

## Owner's results
- 2026-12-07, Mac, Chrome: hash 9c7604b34e946e2e (matches), 60 s play 0 underruns 0 dropped,
  no clicks in the play or the tone; installed as a Chrome app with the same results.
- 2026-12-07, Mac, Chrome, Scarlett Solo 4th Gen at 48 kHz (build aaf6982): mono take from
  input 2 plays in both ears; USB pulled mid-take keeps the take (0 lost); calibration
  867 samples (18.1 ms) on input 2 through the Scarlett's output. At 44.1 kHz (converted to the
  48 kHz project) calibration measured 1448 samples (30.2 ms). A 24 s mono take at 44.1 kHz was written
  at 48 kHz with 0 lost and placed at 94552 (96000 − 1448). Still open: Windows.
