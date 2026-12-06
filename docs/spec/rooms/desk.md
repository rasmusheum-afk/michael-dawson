# The Desk

**Status:** Not started. Core in Phase 3 (strips, Utility, EQ and Compressor live, Reverb on an aux, one ridden fader lane); master chain Phase 7.
**Sources:** draft pp. 12–14; build prompt §11 ("The Desk"); demo: `reference/demos/the-desk.html`; revision plan, "One app frame".

## Purpose
Where audio is shaped and balanced: one full-height console under the top bar (pp. 12–13).

## Controls
Left to right: channels, the master, then group buses and auxiliaries; the channels block scrolls sideways alone so the master and right side stay in view (build prompt §11).

| Strip | Number | Knob | Notes |
| --- | --- | --- | --- |
| Channel | 1, 2, 3… | white | has the Send tile |
| Master | M | amber | no Send, no Pan+; monitoring block between chain and fader; larger knob and meters |
| Group bus | G1, G2… | teal | sums channels; has Send |
| Auxiliary | A1, A2… | green | send destination; no Send |

Each section ends in a dashed ghost strip with +; the right side has teal (group) and green (aux) ghosts. All strips share one fader baseline.

Inside a strip, top down (p. 13): head (number, × on hover); chain on a thin wire (fixed Utility tile, added modules in fixed order, dashed + slot opening Main and Extra lists, open wire, fixed Send tile, fixed Pan+ tile); fader block (dB readout, scale left, track and knob, two meters, 0 dB about four-fifths up); M and S, name at the bottom (double-click renames).

Master plate (graphite and amber): Master EQ, Master Compressor, Maximizer, Metering. Monitoring block: green display; mono/stereo/binaural buttons (the project's one format switch); 2×3 listening setups: Flat, Mix Cubes, NS10s, bedroom, kitchen, stairwell (p. 13).

Module tiles: logo, livery, pattern; LED hollow when bypassed; blue ring while its window is open. Click opens a floating draggable window beside the strip; ⌥-click bypasses; Delete removes. Header: logo, name, strip chip, bypass, remove, close. An automated control shows a ring and moves in playback; overriding leaves a ghost at the recorded value.

## Runs on
Page (strips, windows); graph nodes for channel, group bus, aux and master (`../systems/engine.md`).

## Version-one depth
Phase 3: channel strips with Utility, EQ and Compressor live; Reverb on an aux; one ridden fader lane; a shared aux marks its feeders out of date. Phase 7: the master chain and format switch.

Demo versus build: the demo follows the system light/dark setting (p. 14); the build is dark only. "Reference" listening setup is renamed Flat (build prompt §11–12). The demo's listening setups only changed a display and the master meter.

## Tests
- Phase 3: a shared aux marks every feeding channel out of date (build prompt §12).
- Phase 3: Utility at 0 dB is bit-exact; bypass via ⌥-click is one undo step.
- Phase 3: browser test adds a strip from the ghost, opens a module window, bypasses and removes it.

## Gaps
- Master order and the fixed order of channel modules: built as drawn, owner to confirm (build prompt §11, §16).
- How the listening setups (Mix Cubes, NS10s, rooms) actually sound is not specified (build prompt §11).
