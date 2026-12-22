# Michael Dawson

A browser DAW delivered as one HTML file. Three rooms: the Deck (edit), the
Desk (mix) and Automation (lanes).
Dark only, offline, and it never touches a network.

## Read first
- `docs/state.md` at the start of every session, then the one `docs/spec/`
  file for the task.
- `reference/` holds the 79-page draft (cite as "p. N"), the revision plan
  and the Deck and Desk demos, plus the build prompt and the game plan.
- Source priority: the owner's instruction, then `docs/decisions.md`, then
  the build prompt, then the draft and plan.
- Never invent behaviour. If the sources are silent, log it in
  `docs/spec/gaps.md` and build the smallest thing the grammar allows.
- Do not offer options. Build the suggested default, log it in
  `docs/decisions.md`, and let the owner overturn it.

## Commands
- `pnpm install` once, then:
- `pnpm test` runs every test: cargo, the package-boundary check, tsc and vitest.
- `pnpm e2e` builds, then drives the app in Chromium with real pointer and key
  events. Set `CHROMIUM_PATH` if Playwright cannot download its own Chromium.
- `pnpm dev` serves the development build with the isolation headers and
  source maps.
- `pnpm build` writes `apps/web/dist/michael-dawson.html` and prints its size.
- `pnpm serve` runs the local script that serves the built file with the headers.

## Layout
- `crates/dsp-core`, `crates/modules`, `packages/project`,
  `packages/features`, `packages/graph`, `packages/audio`, `packages/ui`,
  `apps/web` (entry point, one-file build, local script).
- Each package imports only what the package table allows
  (`scripts/boundaries.mjs`). `pnpm test` fails otherwise.
- The engine never imports the interface. A test breaks the build if it does.

## Engine rules
- Times and lengths are integer samples. The sample rate is a parameter.
  Windows are rescaled in milliseconds.
- Rendering is pure and deterministic: own maths in WebAssembly, no JS
  `Math`, no clock, no unseeded randomness, fixed summation order, seeds in the
  recipe.
- `start = round(t x rate)` and `length = round(end x rate) - start`, so
  joins touch exactly.
- The AudioWorklet never allocates, waits or calls the page. Blocks are 128
  frames.
- Analysis runs on a mono sum. Loudness sums K-weighted channel powers and
  uses the gated measure.
- Every refusal says why in plain words and changes nothing. Every action is
  one named undo step. Nothing is written silently.
- The project file holds recipes, never audio. Originals are never changed.
  The cache is disposable and never the only copy.

## Interface rules
- One smart tool, no tool palette. The zone under the pointer decides the
  drag.
- Modifiers everywhere: ⌘ turns the magnet off, ⇧ keeps, ⌥ copies or fine-
  tunes, A arms automation.
- Options live on the temporary context strip or as modifier plus input.
  Module settings live in windows.
- No Apply, no per-module Undo, Redo or History, no tool keys, no Simple or
  Advanced. One Detail control.
- B is always a hold, D is always the difference, X is A/B compare, Y is
  History, H is the Guide.
- Dark plum tokens only. Glass only on floating layers, with at least a 70%
  tint under text.
- Colour is never the only cue. Everything is keyboard-operable and named for
  screen readers.
- Canvas painters read colours from CSS variables on every redraw and redraw
  only when state changed.

## Vocabulary
- **Set**: clips grouped on the Deck, in tiers 1 to 9. **Group bus**: a Desk
  strip that sums channels.
- **Live path** and **rendered path**: how a module runs. Never call them
  tiers.
- **Leveler**: the Smart-rider's loudness leveling, not a second compressor.
- **MXF**: Magic crossfade. **Send**: the tile that feeds an aux. **Flat**:
  the neutral listening setup.
- **Take**: only the act of swapping a clip for audio from another file at the
  same place on the same channel (↑ ↓). What goes in is an ordinary clip.
- **Time stamp**: where a file's first sample sits in the song, set by its
  first use or in the Library.
- **Hatched**: out of date. Progress, outlined and solid mean rendering,
  draft and final.

## Process
- Each session: one spec file, one feature, one proof. Plan, write the failing
  tests, implement, run `browser-verifier` and `dsp-reviewer`, commit, update
  the spec's status line and `docs/to-try.md`.
- One feature per commit, written as an imperative sentence. The body names
  the spec file and the proof.
- A feature is done when a test you ran proves it, the Guide has its entry,
  and `docs/spec/gaps.md` holds what was left open.
- Do not edit `tests/golden/` or `docs/decisions.md` without asking the
  owner. A hook asks before any such edit.
- Never write into the owner's workspace folder. Use a temporary folder and
  the fixture.
- End each session with what was proved, what is logged, and what only the
  owner can check. Update `docs/state.md`.
