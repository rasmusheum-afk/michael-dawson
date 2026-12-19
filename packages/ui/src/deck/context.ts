// The context strip (draft p. 22; build prompt "The context strip"): the only place options
// appear. One function reads the selection and returns a target, another returns that target's
// chips as [id, label, key, tooltip]. Chips for features not built yet (Normalize) arrive with
// them (docs/spec/gaps.md).
import { clipEnd, findClip, findTake, selectionSet, takeEntries, type ClipSet, type Project } from "@md/project";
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

/** Whether an area on one channel holds a seam between clips of different sources (p. 22). */
function hasSeam(p: Project, row: number, from: number, to: number): boolean {
  const cl = (p.tracks[row]?.clips ?? []).filter((c) => clipEnd(c) > from && c.start < to && !c.magic).sort((x, y) => x.start - y.start);
  return cl.some((c, i) => i > 0 && c.source !== cl[i - 1]!.source);
}

export function ctxChips(t: CtxTarget, p: Project, v: DeckView, armedRow: number | null, o: { readonly stepsOpen?: boolean } = {}): Chip[] {
  const chips: Chip[] = [];
  if (t.kind === "clips") {
    const magic = t.ids.length === 1 ? findClip(p, t.ids[0]!)?.clip.magic : null;
    if (magic) {
      // The label becomes Hide steps while the card is open (p. 22).
      chips.push(o.stepsOpen ? ["how", "Hide steps", "", "Closes the steps card."] : ["how", "✦ How it worked", "", "Opens the steps the magic crossfade took under this strip, each with a switch to hear what it adds."]);
      return chips;
    }
    // The FX bracket (owner's notes, 2026-12-09): every effect, Tape start/stop, Reverse and
    // Polarity among them, works on the selection: one clip, a set, or several clips made a set.
    const host = t.set && t.set.tier === v.tier ? t.set : t.ids.length === 1 ? findClip(p, t.ids[0]!)?.clip : null;
    chips.push(["fx", host?.effects.length ? `FX · ${host.effects.length}` : "FX", "F", host ? (t.set && t.set.tier === v.tier ? "Effects for the set: try one, then Render puts the processed audio in over each clip of the set; the originals stay underneath as takes." : "Effects for this clip: try one, then Render puts the processed audio in its place; the original stays underneath as a take.") : "Makes these clips a set and opens the effects, so one render covers all of them."]);
    // Split is a chip, not a key (owner's notes, 2026-12-10: ⌘E read as E, which expands a
    // channel): offered when the playhead is inside the selected clip, or one of the set's clips.
    const inside = t.ids.some((id) => {
      const c = findClip(p, id)?.clip;
      return !!c && v.playhead > c.start && v.playhead < clipEnd(c);
    });
    if (inside) chips.push(["split", "Split at playhead", "", t.set && t.set.tier === v.tier ? "Cuts the set's clips in two where the playhead is. The pieces meet exactly, so it plays as before." : "Cuts the selected clip in two where the playhead is. The pieces meet exactly, so it plays as before."]);
    // Trim start here, Trim end here (the editing research): one clip, the playhead inside it.
    if (inside && t.ids.length === 1 && !(t.set && t.set.tier === v.tier)) {
      chips.push(["trim-start", "Trim start here", "", "Moves the clip's start to the playhead. The audio stays in time; ⌘Z undoes."]);
      chips.push(["trim-end", "Trim end here", "", "Moves the clip's end to the playhead. The audio stays in time; ⌘Z undoes."]);
    }
    if (t.ids.length >= 2 && t.rows.length === 1 && new Set(t.ids.map((id) => findClip(p, id)?.clip.source)).size === 1) chips.push(["merge", "Merge", "⌘J", "Makes the selected pieces of one recording one clip again; a gap between them is filled from the recording."]);
    chips.push(["snap", "Snap", "G", "Moves the clips so the first one's hit lands on the nearest grid line. Hold G to see where first."]);
    chips.push(["quantize", "Quantize", "Q", "Moves each note onto the grid by cutting the clip into its notes; nothing is stretched."]);
    chips.push(["sync", "Sync", "T", "Lines the channel up with the band: works out how late or early it was played and moves it. ⇧T moves only the selection."]);
    chips.push(["normalize", "Normalize", "L", "Sets how loud this is by clip gain only: −23 LUFS. ⇧ (⇧L): peak to −3 dBFS. ⌥ (⌥L): every channel."]);
    if (t.rows.length === 1 && t.ids.length === 1 && hasTakes(p, t.rows[0]!)) chips.push(["take", "Take", "↑ ↓", "Tries the channel's other takes for this clip's stretch, then Original; ⌥↑ ↓ also the other channels' folders."]);
    if (t.set && t.set.tier === v.tier) {
      chips.push(["rename", `✎ ${t.set.name}`, "", "Renames the set."]);
      chips.push(["break", "Break set", "⇧⌘G", "Breaks the set; its clips stay where they are."]);
    } else if (t.set) {
      chips.push(["jump", `${t.set.name} · tier ${t.set.tier}`, String(t.set.tier), "Switches to the tier this set is in."]);
    } else if (t.ids.length >= 2) {
      chips.push(["set", "Make set", "⌘G", "Makes these clips a set, so they are picked up as one in its tier."]);
    }
  } else if (t.kind === "take") {
    const k = findTake(p, t.id)?.take;
    chips.push(["fx", k?.effects.length ? `FX · ${k.effects.length}` : "FX", "F", "Effects for this take: try one, then Render puts the processed audio in its place; this take stays underneath."]);
    chips.push(["sync", "Sync", "T", "Lines this take up with the band, wherever it is used."]);
    chips.push(["normalize", "Normalize", "L", "Sets how loud this is by clip gain only: −23 LUFS. ⇧ (⇧L): peak to −3 dBFS. ⌥ (⌥L): every channel."]);
    if (hasTakes(p, t.row)) chips.push(["take", "Take", "↑ ↓", "Tries the channel's other takes for this take's stretch, then Original; ⌥↑ ↓ also the other channels' folders."]);
    chips.push(["original", "Original back", "", "Puts the original back for the stretch this take went in for."]);
  } else if (t.kind === "area") {
    if (t.first === t.last) chips.push(["snap", "Snap", "G", "Makes the strongest hit in the highlighted part the clip's hit, and snaps the clip by it."]);
    if (t.first === t.last && hasSeam(p, t.first, t.from, t.to)) chips.push(["magic", "Magic crossfade", "⌥X", "Joins the two takes in the area into one sound: matches pitch and phase, then blends them."]);
    if (t.first === t.last) chips.push(["normalize", "Normalize", "L", "Sets how loud each clip the area touches is by clip gain only: −23 LUFS. ⇧ (⇧L): peak to −3 dBFS. ⌥ (⌥L): every channel."]);
    if (t.first === t.last && hasTakes(p, t.first)) chips.push(["take", "Take", "↑ ↓", "Tries the channel's other takes for the highlighted stretch, then Original; ⌥↑ ↓ also the other channels' folders."]);
    chips.push(["split", "Split", "", "Makes the highlighted audio a clip of its own: cuts the clips at the area's two edges and selects what lies inside. It plays exactly as before."]);
    chips.push(["fx", "FX", "F", "Cuts the clips at the area's edges and opens the effects: Render puts the processed audio in over exactly the area; the original stays underneath as a take."]);
    chips.push(["set", "Make set", "⌘G", "Cuts the clips at the area's edges and makes the pieces inside a set. It plays exactly as before."]);
    if (t.first === t.last && armedRow === t.first) chips.push(["punch", "Punch in", "⇧R", "Records over the highlighted area on the armed channel."]);
  }
  // The way back to the Library (p. 11): last, so the editing chips keep their places.
  if (t.kind === "clips" && t.ids.length === 1) {
    chips.push(["in-library", "In library", "", "Opens the Audio Library at this clip's file, picked (Show in library)."]);
    chips.push(["all-uses", "All uses", "", "Selects every clip that plays the same file, for example to move or mute them all."]);
  }
  return chips;
}
