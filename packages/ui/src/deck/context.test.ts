import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, makeSet, placeClip, type Edit, type Project } from "@md/project";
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
  it("offers Swap where another file has audio, and Punch in on an armed channel's area", () => {
    const { p: base, ids: c } = setup();
    const p = ok(addSource(base, { name: "B", fingerprint: "b", length: 96_000 as never, channels: 1 }));
    const v = { ...EMPTY_VIEW, selectedClips: [c[0]!] };
    expect(ids(ctxChips(ctxTarget(p, v), p, v, null))).toContain("swap");
    expect(ids(ctxChips(ctxTarget(base, v), base, v, null))).not.toContain("swap");
    const a = { ...EMPTY_VIEW, area: { from: 0, to: 9_600, first: 0, last: 0 } };
    expect(ids(ctxChips(ctxTarget(p, a), p, a, 0))).toEqual(["snap", "normalize", "swap", "split", "fx", "set", "punch"]);
    const across = { ...a, area: { ...a.area, last: 1 } };
    expect(ids(ctxChips(ctxTarget(p, across), p, across, 0))).toEqual(["split", "fx", "set"]);
  });
  it("offers Meet previous and Meet next, with their keys, where there is a clip to meet", () => {
    const { p: base, src } = setup();
    const two = placeClip(base, base.tracks[0]!.id, src, 240_000);
    const p = ok(two);
    const at = (id: string) => {
      const v = { ...EMPTY_VIEW, selectedClips: [id] };
      return ctxChips(ctxTarget(p, v), p, v, null).filter((x) => x[0].startsWith("meet")).map((x) => [x[1], x[2]]);
    };
    expect(at(two.ok ? two.id! : "")).toEqual([["Meet previous", "["]]);
    expect(at(p.tracks[0]!.clips[0]!.id)).toEqual([["Meet next", "]"]]);
  });
});
