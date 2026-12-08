import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, cutClip, placeClip, removeTake, resolveTrack, type Edit, type Project } from "./index.ts";
import { clipsExtent, copyArea, pasteAt } from "./clipboard.ts";

function ok<T extends Edit>(e: T): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

const R = 48_000;
function setup(): Project {
  let p = createProject(R);
  const a = addSource(p, { name: "Vox", fingerprint: "a", length: 10 * R as never, channels: 1 });
  p = ok(a);
  const b = addSource(p, { name: "Gtr", fingerprint: "b", length: 10 * R as never, channels: 1 });
  p = ok(b);
  for (const n of ["Vox", "Gtr", "Keys"]) p = ok(addTrack(p, n));
  p = ok(placeClip(p, p.tracks[0]!.id, (a as { id: string }).id, 0));
  p = ok(placeClip(p, p.tracks[1]!.id, (b as { id: string }).id, R));
  return p;
}

describe("copy and paste (p. 32)", () => {
  it("a healed cut copies as one piece; the paste plays the same window", () => {
    let p = setup();
    p = ok(cutClip(p, p.tracks[0]!.clips[0]!.id, 2 * R));
    const c = copyArea(p, 0, 0, R, 3 * R);
    if (!c.ok) throw new Error(c.reason);
    expect(c.clipboard.rows[0]).toHaveLength(1);
    expect(c.clipboard.rows[0]![0]).toMatchObject({ sourceStart: R, start: 0, length: 2 * R, fadeIn: null, fadeOut: null });
    const e = pasteAt(p, c.clipboard, 0, 6 * R);
    const q = ok(e);
    const k = q.tracks[0]!.takes[0]!;
    expect(k).toMatchObject({ start: 6 * R, sourceStart: R, length: 2 * R, fence: { from: 6 * R, to: 8 * R } });
    expect(e.ok && e.area).toEqual({ from: 6 * R, to: 8 * R, first: 0, last: 0 });
    // The clips under the paste are untouched; removing the take gives the original back.
    expect(q.tracks[0]!.clips).toEqual(p.tracks[0]!.clips);
    expect(resolveTrack(ok(removeTake(q, k.id)).tracks[0]!, R)).toEqual(resolveTrack(p.tracks[0]!, R));
  });
  it("a multi-channel copy keeps its spacing and refuses when it would run off the channels", () => {
    const p = setup();
    const c = copyArea(p, 0, 1, 0, 2 * R);
    if (!c.ok) throw new Error(c.reason);
    expect(c.clipboard.rows.map((r) => r.length)).toEqual([1, 1]);
    expect(c.clipboard.rows[1]![0]).toMatchObject({ start: R, sourceStart: 0, length: R });
    const q = ok(pasteAt(p, c.clipboard, 1, 4 * R));
    expect(q.tracks[1]!.takes).toHaveLength(1);
    expect(q.tracks[2]!.takes[0]).toMatchObject({ start: 5 * R, length: R });
    const no = pasteAt(p, c.clipboard, 2, 0);
    expect(no.ok).toBe(false);
  });
  it("copying a pasted span copies the take alone, not the crossfade tails of what it covers", () => {
    const p = setup();
    const c = copyArea(p, 0, 0, R, 2 * R);
    if (!c.ok) throw new Error(c.reason);
    const q = ok(pasteAt(p, c.clipboard, 0, 5 * R));
    const again = copyArea(q, 0, 0, 5 * R, 6 * R);
    if (!again.ok) throw new Error(again.reason);
    expect(again.clipboard.rows[0]).toHaveLength(1);
    expect(again.clipboard.rows[0]![0]).toMatchObject({ sourceStart: R, length: R });
  });
  it("refuses an empty span and says why", () => {
    const p = setup();
    const c = copyArea(p, 2, 2, 0, R);
    expect(c).toEqual({ ok: false, reason: "There is no audio there to copy." });
  });
  it("the extent of selected clips spans their channels and times", () => {
    const p = setup();
    expect(clipsExtent(p, [p.tracks[0]!.clips[0]!.id, p.tracks[1]!.clips[0]!.id])).toEqual({ first: 0, last: 1, from: 0, to: 11 * R });
  });
});
