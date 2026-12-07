// The context strip (draft p. 22; build prompt "The context strip"): the only place options
// appear. One function reads the selection and returns a target, another returns that target's
// chips as [id, label, key, tooltip]. Chips for features not built yet (Snap, Quantize, Sync,
// Normalize, Magic crossfade) arrive with them (docs/spec/gaps.md).
import { findTake, selectionSet, takeEntries, type ClipSet, type Project } from "@md/project";
import type { DeckView } from "./geometry.ts";

export type CtxTarget =
  | { readonly kind: "none" }
  | { readonly kind: "clips"; readonly ids: readonly string[]; readonly rows: readonly number[]; readonly from: number; readonly to: number; readonly set: ClipSet | null }
  | { readonly kind: "take"; readonly id: string; readonly row: number; readonly from: number; readonly to: number }
  | { readonly kind: "area"; readonly first: number; readonly last: number; readonly from: number; readonly to: number };

export type Chip = readonly [id: string, label: string, key: string, tooltip: string];

export function ctxTarget(p: Project, v: DeckView): CtxTarget {
  if (v.area) return { kind: "area", first: v.area.first, last: v.area.last, from: v.area.from, to: v.area.to };
  if (v.selectedClips.length === 0) return { kind: "none" };
  if (v.selectedClips.length === 1) {
    const k = findTake(p, v.selectedClips[0]!);
    if (k) return { kind: "take", id: k.take.id, row: k.ti, from: k.take.start, to: k.take.start + k.take.length };
  }
  const rows: number[] = [];
  let from = Infinity;
  let to = -Infinity;
  p.tracks.forEach((t, i) => {
    for (const c of t.clips) {
      if (!v.selectedClips.includes(c.id)) continue;
      if (!rows.includes(i)) rows.push(i);
      from = Math.min(from, c.start);
      to = Math.max(to, c.start + c.length);
    }
  });
  if (rows.length === 0) return { kind: "none" };
  return { kind: "clips", ids: v.selectedClips, rows, from, to, set: selectionSet(p, v.selectedClips, v.tier) };
}

const hasTakes = (p: Project, row: number): boolean => (takeEntries(p, row)?.length ?? 0) > 1;

export function ctxChips(t: CtxTarget, p: Project, v: DeckView, armedRow: number | null): Chip[] {
  const chips: Chip[] = [];
  if (t.kind === "clips") {
    chips.push(["snap", "Snap", "G", "Moves the clips so the first one's hit lands on the nearest grid line. Hold G to see where first."]);
    chips.push(["quantize", "Quantize", "Q", "Moves each note onto the grid by cutting the clip into its notes; nothing is stretched."]);
    chips.push(["sync", "Sync", "T", "Lines the channel up with the band: works out how late or early it was played and moves it. ⇧T moves only the selection."]);
    if (t.rows.length === 1 && t.ids.length === 1 && hasTakes(p, t.rows[0]!)) chips.push(["take", "Take ↑↓", "↑ ↓", "Tries the channel's other takes for this clip's stretch, then Original."]);
    if (t.set && t.set.tier === v.tier) {
      chips.push(["rename", `✎ ${t.set.name}`, "", "Renames the set."]);
      chips.push(["break", "Break set", "⇧⌘G", "Breaks the set; its clips stay where they are."]);
    } else if (t.set) {
      chips.push(["jump", `${t.set.name} · tier ${t.set.tier}`, String(t.set.tier), "Switches to the tier this set is in."]);
    } else if (t.ids.length >= 2) {
      chips.push(["set", "Make set", "⌘G", "Makes these clips a set, so they are picked up as one in its tier."]);
    }
  } else if (t.kind === "take") {
    chips.push(["sync", "Sync", "T", "Lines this take up with the band, wherever it is used."]);
    if (hasTakes(p, t.row)) chips.push(["take", "Take ↑↓", "↑ ↓", "Tries the channel's other takes for this take's stretch, then Original."]);
    chips.push(["original", "Original back", "", "Puts the original back for the stretch this take went in for."]);
  } else if (t.kind === "area") {
    if (t.first === t.last) chips.push(["snap", "Snap", "G", "Makes the strongest hit in the highlighted part the clip's hit, and snaps the clip by it."]);
    if (t.first === t.last && hasTakes(p, t.first)) chips.push(["take", "Take ↑↓", "↑ ↓", "Tries the channel's other takes for the highlighted stretch, then Original."]);
    chips.push(["set", "Make set", "⌘G", "Cuts the clips at the area's edges and makes the pieces inside a set. It plays exactly as before."]);
    if (t.first === t.last && armedRow === t.first) chips.push(["punch", "Punch in", "⇧R", "Records over the highlighted area on the armed channel."]);
  }
  return chips;
}
