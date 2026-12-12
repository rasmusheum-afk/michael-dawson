# Metering (METER)

**Status:** Built after the owner's Metrics artifact (owner's notes, 2026-12-10). Step one, the measures: the artifact's reading and every number its window shows, for any scope (`docs/spec/gaps.md`, "Master Metrics after the Metrics artifact, the measures"). Step two, the window: the artifact's page with its vocal feed (format 37), its reference from `References/`, Hear Reference and its keys (`docs/spec/gaps.md`, "Master Metrics after the Metrics artifact, the window"). Not built: the draft's editable profile table and swappable lanes (the artifact has neither).
**Sources:** draft pp. 76–78; build prompt §12 (module tables); revision plan, "Module and pages"; game plan, "Module by module". Demo: `reference/demos/master-metrics.html`.
**Context class:** Whole-mix (build prompt §12, the plan's suggestion). **Path:** Rendered (`docs/decisions.md`; game plan).

## Purpose
Master metering that reads from "how loud" to "how balanced" to "what sticks out" and never judges: a dot on a track turns hollow outside a profile's typical range (p. 76).

## Controls
As laid out on pp. 76–78: one scope control (Live, Selection or Whole song) and a shared timeline (p. 77); loudness, true peak, DC offset and mono-fold loss in LU (p. 78). Changes (build prompt §12): mark the plug-in-only notes (p. 77) as demo versus build; check the shipped target values against current platform specs; the reference is a Library track.

The draft's pages hold the layout; this spec does not paraphrase them (build prompt §12). Read them before building.

## Runs on
Master only (build prompt §13). The Desk calls this list "Master Metrics" (p. 1).

## Version-one depth
Loudness, true peak, DC offset and mono-fold loss in LU (game plan).

**Must connect to** (build prompt §12): Its whole-song pre-render is a read-only whole-mix node. Its reference is a Library track. Vocal − rest needs a sidechain from the vocal bus.

## Tests
- Reference tones read their known values (game plan).
- Loudness is the gated measure (build prompt §7).
- Connection proof (build prompt §12): Pre-rendering changes no sample of the mix, and the reference reads from `References/`.
- Common to every module (build prompt §12): the recipe renders bit-identically twice; behaviour as stated in mono, stereo and binaural; works at 44.1 and 48 kHz; every edit is one named undo step.

## Gaps
- Platform target values must be checked against current specs (build prompt §12).

## Module card (build prompt §12)
Filled in when the module is built; a card that runs long means the module is not yet fitted into the chain.

| Field | Answer |
| --- | --- |
| Reads / Feeds | the final mix, read-only |
| Context class | Whole-mix |
| Runs on | Master only |
| Controls and Detail | see Controls |
| Context strip | to fill |
| Lanes | none |
| Render behaviour | Rendered path |
| Format behaviour | to fill |
| Library roles | References/ |
| States | all four |
| Keys and exceptions | none |
| Guide and tour | to fill |
| Demo versus build | see below |
