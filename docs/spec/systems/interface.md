# Interface system

**Status:** Phase 0: background token only (`apps/web/src/tokens.css`). Phase 1 builds the tokens and a specimen sheet for the owner, before any room. Owner's notes, 2026-12-10: one menu at a time, opening large and below the top bar, moved by the header or ⌥⇧ and the arrows; the EQ and the Noise editor over 75 % of the screen (`tests/browser/owner-revision2.spec.ts`; choices and departures in gaps, "One menu at a time"). Type: Instrument Serif, Manrope and DM Mono inlined as subsetted WOFF2 (2026-12-10; the serif on the wordmark, project title, window titles and opening card; licences in Settings, not an About card yet; gaps, "Fonts").
**Sources:** draft pp. 5–8, 16; build prompt §8; revision plan, "Three colour layers", "One app frame".

## Purpose
Every room and module sits in one frame and follows one visual system, so the app reads as one world (pp. 6–8; build prompt §8).

## Controls
| Part | Holds | Rule |
| --- | --- | --- |
| Top bar | transport, project name, format switch, render summary, Export | persistent in every room |
| Rooms | Deck, Desk, Automation | one at a time, switched from the top bar |
| Module windows | one module each | float above a room; any can expand to fill it |
| Panels | Library, History (Y), Guide (H), Export, Audio input | open over any room in the module window's frame |
| Project Browser | projects, versions, New, Open, Library, Reopen | the start screen, never a room |

Module window header: name, bypass, presets, Detail, close; nothing else. The status pill shows save state, what is rendering, and out-of-date nodes (pressing one jumps to it) (build prompt §8).

## Runs on
`packages/ui` (tokens, painters, windows) and `apps/web`.

## Version-one depth
**Colour** (p. 6–7; build prompt §8). Base `#271126`, dark only.

| Token | Hex | | Accent | Hex | Role |
| --- | --- | --- | --- | --- | --- |
| bg | #271126 | | Orange | #F0A45A | Compressor family, warnings |
| surface-1 | #321D31 | | Blue | #77A1FF | EQ family, selection |
| surface-2 | #3A263A | | Teal | #3FD1B0 | Reverb, group faders |
| surface-3 | #453244 | | Pink | #F07CBA | Pitch and Bloom family |
| line | #4A3749 | | Purple | #B39BFF | Spectrogram and Chorus family |
| text | #F5EEF4 | | Gold | #E0C050 | Highlights |
| text-2 | #C3B3C1 | | Red | #FF6B5E | Mute, clipping, errors |
| text-3 | #9C8A9B | | Green | #3FD18A | Meters, aux faders, success |
| control outline | #7D707D | | Amber | #F2C33B | Solo, hot meter (the master fader is crimson since 2026-12-10; see `gaps.md`, "Group buses and strip colours") |

Rules: text ≥ 4.5:1; text-3 only on bg; one strong accent per view; plum-tinted shadows; a hue carries one of identity, status or data; colour is never the only cue (p. 6).

**Surface** (p. 7): flat, three tonal steps, 1 px hairline; 8 px control and 12 px panel corners; 4 px grid; 1.7 px icon stroke. Glass only on module windows, add-module menu, context strip, History, Guide bar, toasts, tooltips: plum tint, 16–24 px blur, 1 px light border; ≥ 70% tint under text; solid surface-2 fallback for no blur or reduced transparency. Motion 120–180 ms, none under reduced motion.

**Type** (pp. 7–8): Instrument Serif (display), Manrope variable (interface), DM Mono (numbers), as subsetted WOFF2 data URIs (Basic Latin, Latin-1, Latin Ext-A, − ∞ arrows). ⌘ ⌥ ⇧ ⌫ drawn as icons. Scale 11.5 / 13 / 15 / 20 / 32 px, tabular figures. Licences travel in About.

**Help and messages** (pp. 6, 37): plain words saying what happened and the next step; a toast after every action and an Undo after every removal; failures offer Undo or Relink.

**The egg** (p. 8): ~16 px striped egg (pink and teal) in the Project Browser footer and the About card only; wobbles once on hover (brightens under reduced motion); pressing copies `https://en.wikipedia.org/wiki/Michael_Dawson_(footballer)` and toasts "Link copied."; never opens the page; if the clipboard is refused the toast shows the link as selectable text; Guide says "An egg. Press it."; a real button "Egg, copies a link", last in tab order.

**Canvas painters** (pp. 16, 38): read colours from CSS variables on every redraw, draw at device pixel ratio, redraw only when state changed, while playing, animating or recording.

## Tests
- Phase 1: a contrast test computes every text/background pair in the token table and fails under 4.5:1.
- Phase 1: the specimen sheet renders all tokens, three fonts and the drawn key symbols with no network request.
- Phase 3: egg copies the link, never navigates, and is absent from the Deck and Desk.
- Phase 3: an idle canvas does not redraw.

## Gaps
- Orange (Compressor and warnings) and green (aux faders and success) each carry two meanings; settle with the owner at the Phase 1 specimen sheet (build prompt §8).
- Font choice is a proposal to settle by eye (p. 7). DM Mono's licence file to confirm.
