# The Desk

**Status:** Revision 10: the module windows keep their dials and displays at full size and scroll inside; they open nearly as wide as the screen; their explanations are in H (`tests/browser/v10-windows.spec.ts`). Before that: Revision 9: a strip's tiles scroll inside the strip, so its fader, M, S and name are always in view (`v9-fit.spec.ts`). Before that: Rebuilt after the Desk artifact (owner's notes, 2026-12-10): only the channels scroll, one fader baseline, the artifact's tiles, add menu, master monitoring block, meters, fader gestures and keys, then the browser review's fixes (menus that keep their keys, the master's +12 dB scale, waiting fader changes settled first, the peak line at Stop, one baseline with classic scroll bars) (`tests/browser/desk-artifact.spec.ts`, `tests/browser/desk-scrollbars.spec.ts`). Not built: the master's Utility, M and S, and the listening setups other than Flat (`../gaps.md`, "The Desk after the Desk artifact"). Earlier: group buses with the blue-teal + and colour by strip kind built (owner's notes, 2026-12-10; `packages/graph/src/groups.test.ts`, `tests/browser/owner-revision2.spec.ts`). Earlier: Phase 3 in progress: channel strips (fader, pan, mute, solo, rename, add and remove), Utility, EQ and Compressor live with module windows, bypass, remove and drag to reorder are built and tested (`packages/ui/src/desk/`, `tests/browser/desk.spec.ts`). Aux with Reverb, the ridden fader lane and the master chain (Phase 7) are not built.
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

**Owner's decision** (`docs/decisions.md`, 2026-12-06): no fixed module order. Added modules can be dragged anywhere in a channel, bus, aux or master chain; a new module drops at the drawn default position (this replaces "modules drop into the fixed order rather than being draggable", p. 12). Utility, Send and Pan+ stay fixed tiles. A reorder is one named undo step and marks the chain out of date from the earlier of the two positions.

## Tests (owner's decision)
- Phase 3: dragging a module tile to a new position is one undo step, changes the render, and undo restores the exact previous chain.

## Gaps
- How the listening setups (Mix Cubes, NS10s, rooms) actually sound is not specified (build prompt §11).
