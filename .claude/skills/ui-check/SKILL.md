---
name: ui-check
description: Verify an interface change in the running app with Playwright and real pointer and key events, against the spec's layout notes and the interface rules. Use before committing any change to packages/ui or apps/web.
---
# UI check

1. `pnpm build`, then write or extend a spec in `tests/browser/` that performs the gesture with real pointer and key events (no direct store calls).
2. Assert the project data, the undo label and the status message the gesture should produce.
3. Take screenshots at the key moments and compare them with the spec's layout notes. Check: plum tokens only, focus visible, colour never the only cue, every control named for screen readers.
4. Check keys against the key map (build prompt section 9) and the rule that B holds, D is difference, X compares, Y is History, H is the Guide.
5. Check the canvas does not redraw while idle.
6. Or spawn `browser-verifier` with the feature and spec path to do steps 1–5 in a fresh context.
