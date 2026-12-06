# Product

**Status:** Specified. Not a feature on its own; every phase answers to it.
**Sources:** draft pp. 1–8; build prompt §2–3; revision plan, "The short answer".

## Purpose
Michael Dawson is a browser-based DAW for people who edit and mix by ear and want heavier processing than a live plug-in chain allows (p. 1). It runs in Chrome or Edge, works offline, and keeps everything in a folder the user chooses (pp. 1–2; build prompt §2).

Its central idea is that processing is rendered, not live: each strip is a node in a render graph with a recipe, a cache and a history, and an edit re-renders only what it marks out of date (pp. 3–4; build prompt §2). The draft calls this the "destructive channel" (p. 1); the build never uses the word "destructive" (build prompt §12).

## Controls
The app has three rooms and five panels (build prompt §2, §8):

| Room | Job |
| --- | --- |
| The Deck | Edit: place, cut, join, time and compare audio (pp. 14–39) |
| The Desk | Mix: channel strips that are chains of modules (pp. 12–13) |
| Automation | Lanes on the Deck's time axis for everything that changes over time (pp. 78–79) |

Panels: Audio Library, History (Y), Guide (H), Export, Audio input. The Project Browser is the start screen, never a room (build prompt §8).

## Runs on
Chrome or Edge only; other browsers get a short plain message (p. 2). Offline from the first launch (p. 2).

## Principles (build prompt §3; p. 1)
1. A name with a wink: one tiny egg copies the footballer's Wikipedia link (p. 8).
2. Self-contained: one HTML file with everything inlined; no network, no accounts (pp. 1–2).
3. You choose where things go: file pickers instead of silent writes (pp. 2–3).
4. Rendered, per node: heavier processing, render states, recipes on disk (pp. 3–4).
5. Usability first: Nielsen's ten heuristics are the checklist (pp. 5–6).
6. A plum background: #271126, dark only (p. 6).
7. Flat 2.0 with glass: glass only on floating layers (p. 7).
8. Chic, inlined type: subsetted fonts as data, keyboard symbols as drawings (pp. 7–8).

Three rules sit on top (p. 6): a function earns a place only if a first-time user can find it without being told; a decision the user did not ask to make is made well by default; anything that cannot be undone asks first.

Owner's standing preferences (p. 6; build prompt §3): one unnamed smart tool; magnet on by default, ⌘/Ctrl off, Shift keeps time, Option copies; options on a temporary context strip or modifier plus input, no classic panels; never give options when they are not needed.

## Version-one depth
Every entry in the module table works at a first depth, in all three rooms, with recording, clip and set processing, and WAV export (build prompt §2). Out of scope: plug-in formats, accounts, cloud, collaboration, host sync, any network access, MP3/FLAC until tested, browsers other than Chrome and Edge (build prompt §2).

## Tests
- Browser check: a browser without `showDirectoryPicker` gets the plain message (`apps/web/src/browser.test.ts`).
- The one-file build loads with no outside request (`tests/browser/one-file.spec.ts`).

## Gaps
See `gaps.md`: owner-unconfirmed proposals (build prompt §3).
