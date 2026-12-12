import { describe, expect, it } from "vitest";
import { addSource, addTrack, placeClip, trimEnd, trimStart } from "./edits.ts";
import { originalBack, putTake, removeTake, slipTake, stepTake, takeAt, takeEntries } from "./comping.ts";
import { createProject, type Edit, type Project } from "./model.ts";
import { parseProject } from "./file.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

// A 4 s original on "Lead" and two takes of its family: one from 0, one recorded from 1 s.
function setup() {
  let p = createProject(48_000);
  const o = addSource(p, { name: "Lead", fingerprint: "o", length: 192_000 as never, channels: 1 });
  p = ok(o);
  const t = addTrack(p, "Lead");
  p = ok(t);
  p = ok(placeClip(p, t.ok ? t.id! : "", o.ok ? o.id! : "", 0));
  p = { ...p, tracks: p.tracks.map((x) => ({ ...x, family: "lead" })) };
  const a = addSource(p, { name: "Lead take 1", fingerprint: "a", length: 192_000 as never, channels: 1, family: "lead", synced: true });
  p = ok(a);
  const b = addSource(p, { name: "Lead take 2", fingerprint: "b", length: 96_000 as never, channels: 1, family: "lead", synced: true, origin: 48_000 });
  p = ok(b);
  return { p, a: a.ok ? a.id! : "", b: b.ok ? b.id! : "" };
}

describe("takes and comping (pp. 30–31)", () => {
  it("lists Original and then the family's takes in pool order", () => {
    const { p } = setup();
    expect(takeEntries(p, 0)!.map((e) => e.name)).toEqual(["Original", "Lead take 1", "Lead take 2"]);
  });

  it("↓ and ↑ step through the entries, wrapping, and each names its undo step", () => {
    const { p } = setup();
    const s1 = stepTake(p, 0, 48_000, 96_000, 1);
    expect(s1.label).toBe("Take: Lead take 1");
    const q1 = ok(s1.edit);
    expect(takeAt(q1, 0, 48_000, 96_000)).toBe(1);
    const s2 = stepTake(q1, 0, 48_000, 96_000, 1);
    expect(s2.label).toBe("Take: Lead take 2");
    const q2 = ok(s2.edit);
    expect(q2.tracks[0]!.takes).toHaveLength(1); // the first take was taken out of the strip
    const s3 = stepTake(q2, 0, 48_000, 96_000, 1);
    expect(s3.label).toBe("Back to the original");
    expect(ok(s3.edit).tracks[0]!.takes).toHaveLength(0);
    expect(stepTake(p, 0, 48_000, 96_000, -1).label).toBe("Take: Lead take 2");
  });

  it("puts a take in for exactly the strip, its window lined up with where it was recorded", () => {
    const { p, b } = setup();
    const q = ok(putTake(p, 0, 60_000, 90_000, b));
    const k = q.tracks[0]!.takes[0]!;
    expect([k.start, k.length, k.sourceStart, k.fence.from, k.fence.to]).toEqual([60_000, 30_000, 12_000, 60_000, 90_000]);
    // Where the take has no audio, it goes in for the part it has, and refuses when it has none.
    const r = ok(putTake(p, 0, 0, 96_000, b)).tracks[0]!.takes[0]!;
    expect([r.start, r.length, r.sourceStart]).toEqual([48_000, 48_000, 0]);
    const none = putTake(p, 0, 0, 24_000, b);
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.reason).toBe("Lead take 2 has no audio for that stretch.");
  });

  it("a strip of mixed takes goes to the first take on ↓ and to Original on ↑", () => {
    const { p, a, b } = setup();
    let q = ok(putTake(p, 0, 48_000, 72_000, a));
    q = ok(putTake(q, 0, 72_000, 96_000, b));
    expect(takeAt(q, 0, 48_000, 96_000)).toBe(-1);
    expect(stepTake(q, 0, 48_000, 96_000, 1).label).toBe("Take: Lead take 1");
    expect(stepTake(q, 0, 48_000, 96_000, -1).label).toBe("Back to the original");
  });

  it("a take reaching beyond a new strip is cut at its edges and kept outside it", () => {
    const { p, a, b } = setup();
    let q = ok(putTake(p, 0, 0, 192_000, a));
    q = ok(putTake(q, 0, 60_000, 90_000, b));
    const ks = q.tracks[0]!.takes.map((k) => [k.name, k.start, k.length, k.sourceStart]);
    expect(ks).toEqual([
      ["Lead take 1", 0, 60_000, 0],
      ["Lead take 1", 90_000, 102_000, 90_000],
      ["Lead take 2", 60_000, 30_000, 12_000],
    ]);
  });

  it("Original back removes every take inside the fence; Delete removes one", () => {
    const { p, a, b } = setup();
    let q = ok(putTake(p, 0, 0, 96_000, a));
    q = ok(putTake(q, 0, 60_000, 90_000, b));
    const first = q.tracks[0]!.takes[0]!.id;
    const back = ok(originalBack(q, first));
    expect(back.tracks[0]!.takes).toHaveLength(0);
    expect(ok(removeTake(q, first)).tracks[0]!.takes.map((k) => k.name)).toEqual(["Lead take 1", "Lead take 2"]);
  });

  it("resizing a take pushes the others out of the way, and slipping moves its audio, not the take", () => {
    const { p, a, b } = setup();
    let q = ok(putTake(p, 0, 48_000, 72_000, a));
    q = ok(putTake(q, 0, 72_000, 96_000, b));
    const second = q.tracks[0]!.takes[1]!.id;
    q = ok(trimStart(q, second, 60_000));
    expect(q.tracks[0]!.takes.map((k) => [k.name, k.start, k.length])).toEqual([
      ["Lead take 1", 48_000, 12_000],
      ["Lead take 2", 60_000, 36_000],
    ]);
    // Shrinking it again uncovers the original, not the cut-away take.
    q = ok(trimEnd(q, second, 90_000));
    const s = ok(slipTake(q, second, 480)).tracks[0]!.takes.find((k) => k.id === second)!;
    expect([s.start, s.sourceStart, s.win]).toEqual([60_000, 12_000 - 480, -480]);
    const refused = slipTake(q, second, 20_000);
    expect(refused.ok).toBe(false);
  });

  it("refuses on a channel with no family, and keeps takes through a save", () => {
    const { p } = setup();
    const lone = { ...p, tracks: p.tracks.map((x) => ({ ...x, family: null })) };
    const r = stepTake(lone, 0, 0, 48_000, 1);
    expect(r.edit.ok).toBe(false);
    if (!r.edit.ok) expect(r.edit.reason).toBe("Lead has no other takes for this stretch. Recording over it with ⇧R, or rendering an effect on it with F, makes one; ⌥↑ ↓ tries the other channels' folders.");
    const q = ok(stepTake(p, 0, 48_000, 96_000, 1).edit);
    const back = parseProject(JSON.parse(JSON.stringify(q)));
    if (!back.ok) throw new Error(back.reason);
    expect(back.value).toEqual(q);
  });

  it("keeps a recorded take's origin below zero through a save", () => {
    const { p } = setup();
    const s = addSource(p, { name: "Early", fingerprint: "e", length: 48_000 as never, channels: 1, family: "lead", synced: true, origin: -480 });
    const q = ok(s);
    const back = parseProject(JSON.parse(JSON.stringify(q)));
    if (!back.ok) throw new Error(back.reason);
    expect(back.value.pool.at(-1)!.origin).toBe(-480);
    expect(ok(putTake(q, 0, 0, 4_800, s.ok ? s.id! : "")).tracks[0]!.takes[0]!.sourceStart).toBe(480);
  });
});

describe("importing a file as a take (owner, Phase 4 notes)", () => {
  it("joins the channel's family, is not placed, and ↓ puts it in", async () => {
    const { addSource, addTrack, createProject, placeClip } = await import("./index.ts");
    const { joinFamily, stepTake } = await import("./comping.ts");
    let p = createProject(48_000);
    const a = addSource(p, { name: "Vox 1", fingerprint: "a", length: 96_000 as never, channels: 1 });
    p = a.ok ? a.project : p;
    const t = addTrack(p, "Vox");
    p = t.ok ? t.project : p;
    // The original sits on bar 1 after the pre-roll: the take lines up with it there.
    const c = placeClip(p, p.tracks[0]!.id, a.ok ? a.id! : "", 230_400);
    p = c.ok ? c.project : p;
    const b = addSource(p, { name: "Vox 2", fingerprint: "b", length: 96_000 as never, channels: 1 });
    p = b.ok ? b.project : p;
    const j = joinFamily(p, 0, b.ok ? b.id! : "");
    if (!j.ok) throw new Error(j.reason);
    expect(j.project.tracks[0]!.family).toBe(p.tracks[0]!.id);
    expect(j.project.tracks[0]!.takes).toEqual([]);
    expect(joinFamily(j.project, 0, b.ok ? b.id! : "")).toEqual({ ok: false, reason: "Vox 2 is already one of Vox's takes." });
    expect(j.project.pool.at(-1)!.origin).toBe(230_400);
    const s = stepTake(j.project, 0, 230_400, 230_400 + 48_000, 1);
    if (!s.edit.ok) throw new Error(s.edit.reason);
    expect(s.edit.project.tracks[0]!.takes[0]).toMatchObject({ source: b.ok ? b.id : "", start: 230_400, sourceStart: 0, length: 48_000 });
  });
});
