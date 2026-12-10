# Compressor (C)

**Status:** Phase 3, curve compressor built (live path) with momentary and short-term loudness input; a steady tone settles at the level the curve implies and a −20 dBFS 1 kHz tone reads −23 LUFS. Timing beyond attack and release, and sidechain, not built (gaps). Owner's notes, 2026-12-09: the detector also reads RMS over 10, 50 or 300 ms or peak over 1, 10 or 100 ms, in dBFS, beside loudness (`crates/modules/src/chain.rs` detector tests, `packages/project/src/file.test.ts` format 22, `tests/browser/comp-detectors.spec.ts`). Owner's notes, 2026-12-10: Auto-gain, on by default, holds the output as loud as the input with one gain per setting measured over the whole song, as the owner's LUFS compressor artifact does; the window shows it beside the switch (`crates/modules/src/chain.rs` auto-gain tests, `packages/graph/src/autogain.test.ts`, `tests/browser/owner-revision2.spec.ts`). Owner's notes, 2026-12-10, part two: a new Compressor is the owner's LUFS compressor and gate artifact ("Loom C"), sound and window: momentary loudness every millisecond, the compressor and the gate, lookahead, Dry/wet and gain-match, live on the channel and the same samples as the artifact once settled; its lanes, figures, transfer curve and controls; X, B and D (`crates/modules/src/loom_comp.rs`, `apps/web/src/session/comp-parity.test.ts`, `packages/graph/src/chains.test.ts`, `tests/browser/comp-loom.spec.ts`). Departures and what is left open: `docs/spec/gaps.md`, "The Compressor after the LUFS compressor and gate artifact".
**Sources:** draft pp. 48–50; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: none supplied.
**Context class:** Tailed (build prompt §12, the plan's suggestion). **Path:** Live (`docs/decisions.md`; game plan).

## Purpose
A compressor where the graph is the interface: one curve whose segment slopes decide compressor, gate or limiter, labelled in plain words, with measurement as a primary control on the graph (p. 48).

## Controls
As laid out on pp. 48–50, including Timing (attack, release with Auto, hold, lookahead in ms and samples) and Sidechain (internal or external, high-pass and tilt, Listen) (p. 50). Changes (build prompt §12): gear, More and Timing menus become Detail; B and D follow the shared keys; X is A/B; drop the host latency report; the curve's lift is a dotted fill, not hatching.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Clip, set and channel (build prompt §13).

## Version-one depth
Compression with momentary and short-term loudness as its input (game plan).

**Must connect to** (build prompt §12): Lookahead latency joins the latency account. The Leveler reads its output.

## Tests
- A steady tone settles at the output level the setting implies, and the loudness input reads reference signals correctly (game plan).
- Connection proof (build prompt §12): The lookahead shows in the latency account, and the Leveler reads the rendered Compressor output.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- Smart-rider downstream of a live Compressor needs testing; fallback renders the Compressor (`docs/decisions.md`; game plan risks).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | after EQ; feeds Smart-rider's Leveler analysis |
| Context class | Tailed |
| Runs on | Clip, set and channel |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | every control |
| Render behaviour | Live path |
| Format behaviour | to fill |
| Library roles | Presets/ |
| States | live; rendered once when the Leveler analyses it |
| Keys and exceptions | C stays the Compressor's letter; X is A/B, B hold, D difference |
| Guide and tour | to fill |
| Demo versus build | see below |
