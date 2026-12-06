# State of the build

Read at the start of every session; update at the end. Keep it short.

**Phase:** 2, Recording spike (starting). Phase 1 gate passed on the owner's Mac. **Updated:** 2026-12-06.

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

## Next
- Phase 2, the recording spike (docs/spec/systems/recording-clips-notes.md, panels/audio-input.md).

## Waiting on the owner
- Phase 1 checks still open: Edge, and Windows.

## Owner's results
- 2026-12-07, Mac, Chrome: hash 9c7604b34e946e2e (matches), 60 s play 0 underruns 0 dropped,
  no clicks in the play or the tone; installed as a Chrome app with the same results.
