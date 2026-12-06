# State of the build

Read at the start of every session; update at the end. Keep it short.

**Phase:** 0, Ground. **Updated:** 2026-12-06.

## Done
- Repository layout, pnpm workspace, Cargo workspace.
- `CLAUDE.md`, `.claude/` rules, five skills, three subagents, two hooks.
- Package-boundary check, proved to fail on a planted bad import.
- One-file build (`apps/web/dist/michael-dawson.html`) and the local script with the
  isolation headers; a Playwright test loads it with `crossOriginIsolated` true.

## Next
- Session 1, the spec cut: 35 files in `docs/spec/`, once `reference/` holds the draft,
  the revision plan and the demos.
- Then Phase 1, the engine spike (game plan, sessions 3 to 5).

## Waiting on the owner
- `reference/draft.pdf`, `reference/revision-plan.pdf`, `reference/demos/`.
