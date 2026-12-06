# Specs

One file per shared system, room, panel and module entry: 9 systems, the Deck and the Desk,
5 panels and 19 module entries, 35 in all (game plan, session 1).

Each file has these headings: **Purpose**, **Controls**, **Runs on**, **Version-one depth**,
**Tests**, **Status**. Every claim cites its source: a draft page "(p. N)", the revision plan,
or "build prompt §N". Gaps go to `gaps.md`, never into a spec as invention.

Status: **cut 2026-12-06** from the draft, the build prompt, the revision plan, the game plan and the demos.

| Folder | Files |
| --- | --- |
| `systems/` (9) | product, architecture, project, engine, interface, grammar, shared-lanes-format-export, recording-clips-notes, verification |
| `rooms/` (2) | deck, desk (Automation is a module entry) |
| `panels/` (5) | audio-library, history, guide, export, audio-input |
| `modules/` (19) | utility, noise-editor, eq, spectral-attenuator, compressor, saturation, pitch, bloom, chorus, delay, reverb, smart-rider, aux, pan-plus, master-compressor, master-eq, maximizer, metering, automation |

Module specs point to the draft's pages for layout and controls rather than paraphrasing them (build prompt §12). Each module carries the common card, filled in when it is built.
