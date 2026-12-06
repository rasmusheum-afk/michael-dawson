---
paths:
  - "packages/ui/**"
  - "apps/web/**"
---
# Interface rules

Spec: `docs/spec/systems/interface.md` (build prompt sections 8–9).

- One smart tool, no palette. The zone under the pointer decides the drag.
- Magnet on by default; ⌘/Ctrl turns it off, ⇧ keeps time, ⌥ copies (on an object) or fine-tunes (on a control). A arms automation.
- No classic panels. Options go on a temporary context strip or behind modifier plus input. Module settings live in windows.
- No Apply, no per-module Undo/Redo/History, no tool keys, no Simple/Advanced. One Detail control.
- B is always a hold, D the difference, X A/B compare, Y History, H the Guide.
- Background `#271126`; every colour derives from it. Dark only. Glass only on floating layers, with at least a 70% tint under text.
- Timeline, waveforms, meters and hero views are canvas painters. They read colours from CSS variables on every redraw, draw at the device pixel ratio, and redraw only when state changed, while playing, animating or recording (pp. 16, 38).
- One store. Project state is what undo snapshots; view state (selection, zoom, channel heights, set tier, playhead) never is (p. 34).
- Every action that changes the project records one named undo step before it takes effect. A drag is one step (p. 34).
- Refusals change nothing, shake a red outline for 0.5 s and show a toast; every toast also goes to the status pill (pp. 6, 16).
- Colour is never the only cue. Everything is keyboard-operable and named for screen readers. Every element gets a Guide entry.
- Use the vocabulary in `CLAUDE.md` in every label, comment and commit.
