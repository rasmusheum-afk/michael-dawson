import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, makeSet, placeClip, putTake, type Edit, type Project } from "@md/project";
import { EMPTY_VIEW } from "./geometry.ts";
import { ctxChips, ctxTarget } from "./context.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function setup() {
  let p = createProject(48_000);
  const s = addSource(p, { name: "A", fingerprint: "a", length: 96_000 as never, channels: 1 });
  p = ok(s);
  const ids: string[] = [];
  for (const n of ["Bass", "Keys"]) {
    const t = addTrack(p, n);
    p = ok(t);
    const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0);
    p = ok(c);
    ids.push(c.ok ? c.id! : "");
  }
  return { p, ids, src: s.ok ? s.id! : "" };
}

const ids = (cs: readonly (readonly [string, ...unknown[]])[]) => cs.map((c) => c[0]);

describe("the context strip (p. 22)", () => {
  it("is hidden with nothing selected, and offers Make set for two clips", () => {
    const { p, ids: c } = setup();
    expect(ctxTarget(p, EMPTY_VIEW).kind).toBe("none");
    // The playhead on the clips' first sample: nothing to split there.
    const v = { ...EMPTY_VIEW, selectedClips: c };
    expect(ids(ctxChips(ctxTarget(p, v), p, v, null))).toEqual(["fx", "snap", "quantize", "sync", "normalize", "set"]);
    // Inside the selected clips, Split at playhead joins them (owner's notes, 2026-12-10).
    const inside = { ...v, playhead: 24_000 as never };
    expect(ids(ctxChips(ctxTarget(p, inside), p, inside, null))).toEqual(["fx", "split", "snap", "quantize", "sync", "normalize", "set"]);
    expect(ids(ctxChips(ctxTarget(p, { ...inside, selectedClips: [c[0]!] }), p, inside, null))).toEqual(["fx", "split", "trim-start", "trim-end", "snap", "quantize", "sync", "normalize", "in-library", "all-uses"]);
  });
  it("offers the set's name and Break set in its tier, and a jump from another tier", () => {
    const { p: base, ids: c } = setup();
    const p = ok(makeSet(base, c, 1));
    const v = { ...EMPTY_VIEW, selectedClips: c, tier: 2, playhead: 24_000 as never };
    const chips = ctxChips(ctxTarget(p, v), p, v, null);
    expect(ids(chips)).toEqual(["fx", "split", "snap", "quantize", "sync", "normalize", "rename", "break"]);
    expect(chips[6]![1]).toBe("✎ Set 1");
    const v1 = { ...v, tier: 1 };
    expect(ctxChips(ctxTarget(p, v1), p, v1, null).map((x) => x[1])).toEqual(["FX", "Split at playhead", "Snap", "Quantize", "Sync", "Normalize", "Set 1 · tier 2"]);
  });
  it("offers Take and Original back on a take, and Take and Punch in on an armed channel's area", () => {
    const { p: base, src } = setup();
    let p: Project = { ...base, tracks: base.tracks.map((t) => ({ ...t, family: "f" })), pool: base.pool.map((s) => ({ ...s, family: "f" })) };
    p = ok(putTake(p, 0, 0, 24_000, src));
    const k = p.tracks[0]!.takes[0]!.id;
    const v = { ...EMPTY_VIEW, selectedClips: [k] };
    expect(ids(ctxChips(ctxTarget(p, v), p, v, null))).toEqual(["fx", "sync", "normalize", "take", "original"]);
    const a = { ...EMPTY_VIEW, area: { from: 0, to: 9_600, first: 0, last: 0 } };
    expect(ids(ctxChips(ctxTarget(p, a), p, a, 0))).toEqual(["snap", "normalize", "take", "split", "fx", "set", "punch"]);
    const across = { ...a, area: { ...a.area, last: 1 } };
    expect(ids(ctxChips(ctxTarget(p, across), p, across, 0))).toEqual(["split", "fx", "set"]);
  });
});
