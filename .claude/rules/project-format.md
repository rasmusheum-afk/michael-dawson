---
paths:
  - "packages/project/**"
---
# Project format rules

Spec: `docs/spec/systems/project.md` (build prompt section 6).

- The project file is versioned and holds recipes, never audio. Originals are never changed.
- Each project records the engine version it was made with. A newer engine is offered, never applied silently (p. 2).
- Every change to the format adds a migration and a test that loads the previous version.
- Anything read from disk is narrowed at the boundary into discriminated unions; no `any`.
- Positions are integer samples (`Samples`). The sample rate is stored with the project.
- The cache is disposable and never the only copy: deleting it loses nothing.
- Never write silently. Every export asks where it goes; autosave writes a few seconds after each change (pp. 2–3).
