---
name: port-from-demo
description: Port a behaviour proved in the Deck or Desk demo (reference/demos) into the real build, fixing what the demo faked. Use when a spec says a feature exists in the demo.
---
# Port from demo

1. Find the behaviour in `reference/demos/` and the spec that covers it. The spec and build prompt win where they differ from the demo; the build prompt lists what the demos faked (sections 10 and 12, "Demo versus build").
2. Write down what the demo does, in the spec's words, and the tests that pin it (the draft's tests on p. 39 where they apply).
3. Replace demo shortcuts: seconds become integer samples; ungated loudness becomes gated; anything faked on the page becomes an engine or feature function.
4. Keep engine code pure (rules in `.claude/rules/dsp.md`); keep interface code to the rules in `.claude/rules/ui.md`.
5. Prove it with unit tests, then with `browser-verifier` driving the gesture with real pointer and key events.
6. Log any demo behaviour the sources do not cover in `docs/spec/gaps.md` instead of copying it silently.
