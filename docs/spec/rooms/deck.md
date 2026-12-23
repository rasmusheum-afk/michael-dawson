# The Deck

**Status:** Revision 10: a click on a highlighted clip lets the highlight go and playback follows the timeline (`tests/browser/v9-clips.spec.ts`). Before that: Revision 9 (owner's notes, 2026-12-21, which come first where they differ from what follows): takes are clips. ↑ ↓ on a highlighted stretch or a whole clip swaps in the same moment from another file (`swap.ts`), by the files' time stamps; a clip laid over another covers it (`cover.ts`); a crossfade is made only from the bottom of a seam and moves at both ends; [ and ] meet the neighbours, C cuts; every click on a timeline places the playhead and Space has its four forms; project format 42 lays older takes into clips (`bake.ts`). Proof: `swap.test.ts`, `bake.test.ts`, `v9-clips.spec.ts`, `v9-playhead.spec.ts`, `punch.spec.ts`. Before that: Phase 4 in progress: magnet on clip edges with the ghost line (`packages/ui/src/deck/edges.ts`, `edges.test.ts`); fades pulled either way, three parts per fade with an ms readout (`pullFade`, project format 3; proof `edits.test.ts`, `mix.test.ts`, `zones.test.ts`, `tests/browser/deck.spec.ts`); takes and comping, ↑↓ on a strip, takes over clips, project format 4 (`packages/project/src/comping.ts`; proof `comping.test.ts`, `mix.test.ts` takes, `tests/browser/punch.spec.ts`); sets with tiers and the context strip (`packages/project/src/sets.ts`, `packages/ui/src/deck/context.ts`; proof `sets.test.ts`, `context.test.ts`, `mix.test.ts` set from an area, `tests/browser/deck.spec.ts` sets); Snap and Quantize (`crates/dsp-core/src/onsets.rs`, `packages/features`; proof `onsets` cargo tests, `snap.test.ts`, `tests/browser/timing.spec.ts`); Follow the music with the click (`crates/dsp-core/src/follow.rs`, `packages/project/src/grid.ts`, `packages/features/src/follow.ts`; proof `follow` cargo tests on the drifting band at 44.1 and 48 kHz, `grid.test.ts`, `follow.test.ts`, `mix.test.ts` click, `tests/browser/follow.spec.ts`: 90 % of beats within 15 ms, dropout doubtful); Sync with T, ⇧T and ⌥T tapping (`crates/dsp-core/src/sync.rs`, `packages/features/src/sync.ts`; proof `sync` cargo tests, `sync.test.ts`, `tests/browser/follow.spec.ts`: parts 30, 46 and 180 ms late recovered within 5 ms at 48 and 44.1 kHz, a part with no beat refused); Magic crossfade with ⌥X and the steps card, project format 5 (`crates/dsp-core/src/mxf.rs`, `packages/features/src/mxf.ts`; proof `mxf` cargo tests: pitch paths within 0.1 cent at 44.1 and 48 kHz, weights sum to one, first and last samples match; `mxf.test.ts`; `mix.test.ts` three tied clips bit-identical to one; `zones.test.ts`; `tests/browser/mxf.spec.ts`: takes 16 cents apart joined, steps card, undo, no shared note refused). Phase 3: import into the Audio Library, waveforms from peaks, the canvas (ruler, fixed grid, clips, fades, gain pill, area, playhead), the smart-tool zones (area edge, fade, clip gain, trim, select, grab), magnet on eighths with ⌘ to free, ⇧ keep time, ⌥ copy, ⌘X cut area, Delete, Space, ⌘Z/⇧⌘Z, + − 0, E, Esc. Proof: `tests/browser/deck.spec.ts`. Core in Phase 3 (import, waveforms, playback, cut, move, trim, fades, magnet, smart tool, undo, History); depth in Phase 4 (Snap, Quantize, Sync, Follow the music, takes and comping, MXF, sets). Owner's notes, 2026-12-10: Split as a chip; a paste keeps the copy's place against the grid and plays the same audio (`packages/graph/src/paste.test.ts`, `tests/browser/clipboard.spec.ts`); the magic crossfade renders what the Clip Desk artifact renders (`apps/web/src/session/mxf-parity.test.ts`), its steps card opens under the strip in the artifact's words, the seam chip asks how overlapping clips should meet, and the join glitters (`tests/browser/mxf.spec.ts`). Owner's notes, 2026-12-10, the lanes: tempo, time signature, swing, key, chords and melody lanes above the channels, slim until opened, with their starting values; K and ⌘K pin a beat or a subdivision of the grid to a highlighted hit (nodes that shift, stretch and bend it); ⌥K follows the selection; Grid to beat reads the swing beat by beat; project format 38 (`packages/project/src/musical.ts`, `packages/ui/src/deck/lanes/`; proof `musical.test.ts`, the `follow` cargo tests, `chorus.test.ts` tempo nodes, `tests/browser/musical-lanes.spec.ts`). Revision 7 (2026-12-20): see gaps.md, "Revision 7".
**Sources:** draft pp. 14–39 (the full recipe; read before building); build prompt §9–10; demo: `reference/demos/clip-desk.html`, the Deck demo (owner, 2026-12-06; the draft describes it as "Clip Desk" from p. 15); revision plan.

## Purpose
The tape machine: where audio is placed, cut, moved, faded, joined, compared and timed (p. 14). A rebuild that breaks one of its six principles is not the Deck: one tool; options only when they apply; modifier plus input instead of dialogs; automatic first, manual as fallback; audio is exact; everything reversible and visible (p. 14).

## Controls
**Canvas** (pp. 16–19): ruler 24 px, then the lanes (14 px each until one is opened; see Lanes), one row per channel (66 px default, 40–420 px). Channels column 118 px: the tier buttons beside the ruler, then each lane's name. `rowH(i)`/`rowY(i)` give every y. `X(t) = (t − t0) × pps`, pps from fit to 900. Grid: beats < 170 pps, eighths from 170, sixteenths from 520, at the swing fraction. Peaks per 64 samples. Fixed paint order (pp. 17–18). Fades drawn from 36 pps; fades ≤ 12.1 ms heard but not drawn.

**Lanes** (owner's notes, 2026-12-10; readings and choices in `../gaps.md`, "The lanes above the channels"): Tempo, Time signature, Swing, Key, Chords, then the melody lanes, always shown, each in its palette colour. A click opens one (tempo 112 px, swing 84, melody 196, the block lanes 34); a click elsewhere or Esc closes it; one at a time, as view state. Their names hold the starting values (tempo at bar 1, time signature, swing, key). Tempo: a smoothed curve with a bpm reading under the pointer, beat ticks to drag, nodes. K pins the nearest beat to a highlighted hit (a flag names it; ← → another; Enter or a click elsewhere sets it; Esc cancels); ⌘K counts the hit as a subdivision on a card (bar, note symbol, which, tuplet). Time signature and key: typed blocks. Swing: straight and swung lines, a % reading, nodes by click. Melody: a piano roll from a MIDI file; more lanes, each labelled.

**Channel header** (p. 19): identity-hue edge, name, M S R; "3 takes · ↑ ↓"; click selects the channel as target; E steps 66/132/220 px, ⇧E resets, bottom 7 px drags height (view state).

**Smart-tool zones**, first match wins (pp. 19–21):

| Zone | Where | Drag |
| --- | --- | --- |
| Area edge | within 5 px of the area's edge | moves the edge; ≥ 20 ms |
| Area grabber | inside the area, lower half | lifts and moves the area's audio |
| Crossfade | bottom 26 px, 9 px either side of a seam | crossfade length, centred |
| Fade handle | top 24 px of a clip ≥ 60 px, not MXF | fade length, start, position |
| Clip gain | lower 22 px, 8–46 px from left, clip ≥ 100 px | 0.12 dB/px, snap to 0 dB within 0.5 dB, −24 to +12 dB |
| Trim | within 7 px of a clip edge | moves the edge, audio stays in time |
| Select | upper half of a clip or empty lane | click selects and places playhead; drag highlights an area |
| Grab | lower half of a clip | moves the selection; > 36 px vertical changes channel |

Magnet (pp. 19–21): snaps the clip's anchor (first clear transient or user point) to the grid at one resolution (eighths), same delta for every selected clip, nothing before zero.

**Context strip** (p. 22): glass bar 4 px above the selected row; hidden during drags; `ctxTarget` and `ctxChips` → `[id, label, key, tooltip]`. Chips per target as in build prompt §10 (clips: Snap G, Quantize Q, Sync T, Normalize L, Take ↑↓, Make set ⌘G / Break set ⇧⌘G; MXF clip adds ✦ How it worked; area on one channel adds Magic crossfade ⌥X at a seam of different sources and Punch in ⇧R when armed; area across channels: none; a put-in take: Sync, Normalize, Take, Original back). Modifiers relabel chips. Mode strips: Recording, Sync by tapping, How should they meet?, set name field. Follow the music has its own bar top right.

**Keys** (p. 35): Space; + − 0; ⌘+wheel; hold G (⇧G earlier, ⌥G later); Q (⇧Q halfway); T (⇧T selection, ⌥T tapping, ⌥⇧T both); L (⇧L peak −3 dBFS, ⌥L every channel, ⌥⇧L every channel by peak); ⌥K (Grid to beat on the selected clips, set or channel); K and ⌘K (a tempo node on a highlighted hit; owner's notes, 2026-12-10); N; ⌥X; ↑↓ takes; 1…9 tiers; ⌘G/⇧⌘G; ⌘C ⌘X ⌘V (⇧⌘X ⇧⌘V ripple); ⌘D; ⌘A; Delete; ⌘Z ⇧⌘Z ⌘Y; E ⇧E; ⇧R; Return; Tab; Esc (snap preview, recording, proposal, playback, then selection).

## Runs on
Page (canvas, grammar); render workers (Follow the music, Sync, MXF, with cancel); `packages/features` (pure feature functions).

## Version-one depth
| Feature | Key | Pages | Proof |
| --- | --- | --- | --- |
| Follow the music | ⌥K | 24–25 | 90% of beats within 15 ms on the fixture; dropout flagged doubtful (< 0.3 confidence or smoothing moves > 22 ms) |
| Snap | hold G | 25–26 | anchor lands on the grid line at every resolution |
| Quantize | Q | 26 | a healed cut renders bit-identical |
| Sync | T | 26–28 | planted offsets within 5 ms; weak case low confidence |
| Magic crossfade | ⌥X | 28–30 | pitch within 0.1 cent; weights sum to one; three clips meet sample-exactly; area ≥ 0.2 s; first clip < 5 ms removed |
| Takes and comping | ↑↓ | 30–31 | a long fade over a take shows no level dip; neighbours join with 10 ms fades |
| Punch-in | ⇧R | 31–32 | see `../systems/recording-clips-notes.md` |
| Sets and tiers | ⌘G, 1–9 | 32–33 | a set of fewer than two clips dissolves |
| Normalize | L | 34 | reads −23 LUFS or −3 dBFS peak; one undo step on the gain pill |
| History | Y | 34–35 | undo and redo exact round trips |

Specified but not in the demo, build as written (p. 39): magnet on clip edges (⌘ frees; stops at source limit or 50 ms); fades pulled either way (outwards grows the clip; crossfade left/right/body; status shows ms); sets of sections (⌘G on an area cuts at its edges, inner pieces become a set; joins are bit-exact; dissolving does not heal).

Demo versus build (build prompt §10): inside the app frame, not its own header; dark plum tokens; Manrope and DM Mono; integer samples; "groups/tiers" are sets and set tiers; real recording instead of a virtual performer; analysis on workers; the synthetic session becomes a test fixture only.

## Tests
As in the table, plus the draft's healed-cut, fade and undo tests (p. 39) at the Phase 3 gate, and MXF, Follow, Sync and undo tests at the Phase 4 gate (game plan).

**Owner's decisions** (`docs/decisions.md`, 2026-12-06):
- **Fade behaviours as chips.** While a fade is selected, the context strip offers the alternatives: the draft's reading (default) and passing through the clip it fades. Choosing one is one named undo step.
- **Snap to neighbouring clips with a key.** Trimming snaps to grid lines; holding S (provisional) while trimming adds neighbouring clip edges as targets. ⌘ still frees the edge.

## Gaps
- The snap-to-clips key S is provisional; check it against the key map.
- Placements for controls with no layout (Follow source, resolution, anchor reset, pinned-beat list, tempo-change drawing, ride-with-grid, sync context, consolidate): log each in `docs/decisions.md` when built (build prompt §10, p. 39).
