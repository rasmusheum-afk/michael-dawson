---
name: new-module
description: Add or extend one entry of the module table (Utility, EQ, Compressor, Reverb and so on) as a Rust module with recipe, render function, tests and Guide entry. Use when a session starts work on a module.
---
# New module

1. Read `docs/state.md` and the module's spec in `docs/spec/modules/`. Note its path (live or rendered), version-one depth and listed tests.
2. Write the spec's tests first in `crates/modules/src/<module>/` and watch them fail. Generate reference signals in code; never check in audio except approved golden renders.
3. Add the recipe type (all settings, plus any seed) and a pure render function using only `dsp-core` maths. No allocation or panic in the render path.
4. Live modules: run in 128-frame blocks, smooth every parameter, and prove bypass is bit-exact.
5. Every module also proves: the recipe renders the same hash twice; mono, stereo and binaural; 44.1 and 48 kHz; every edit is one named undo step.
6. Use the `golden-test` skill for its golden hash. Ask the owner before writing to `tests/golden/`.
7. Spawn `dsp-reviewer` on the diff. Fix what it finds.
8. Commit one feature, set the spec's status line, add a listening item to `docs/to-try.md` with the `listening-checklist` skill.
