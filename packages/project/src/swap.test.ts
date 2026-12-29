// Clips that cover, meet and swap (owner's notes, 2026-12-21; docs/spec/rooms/deck.md, "Clips and
// swapping").
import { describe, expect, it } from "vitest";
import { addSource, addTrack, crossfadeBetween, deleteClip, moveClips, placeClip, snapToNeighbour, trimEnd, trimStart } from "./edits.ts";
import { parseProject } from "./file.ts";
import { History } from "./history.ts";
import { clipEnd, createProject, type Edit, type Project } from "./model.ts";
import { resolveTrack } from "./resolve.ts";
import { clipsOf, joinFamily, layOver, sourceZero, stampOf, swapEntries, swapIn, syncSource, tidyStamps } from "./swap.ts";

const RATE = 48_000;
const S = RATE;
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
const id = (e: Edit): string => (e.ok ? e.id! : "");
const why = (e: Edit): string => (e.ok ? "" : e.reason);
const spans = (p: Project, ti = 0) => [...p.tracks[ti]!.clips].sort((a, b) => a.start - b.start).map((c) => [c.name, c.start / S, clipEnd(c) / S, c.sourceStart / S]);

/** "Lead" plays lead (8 s, from 2 s); lead 2 is filed under it; "Double" plays double (8 s, from
 *  2 s); spare (4 s) is in the pool, used nowhere. */
function song() {
  let p = createProject(RATE);
  const f: Record<string, string> = {};
  for (const [name, sec] of [["lead", 8], ["lead 2", 8], ["double", 8], ["spare", 4]] as const) {
    const s = addSource(p, { name, fingerprint: name, length: (sec * S) as never, channels: 1 });
    p = ok(s);
    f[name] = id(s);
  }
  for (const n of ["Lead", "Double"]) p = ok(addTrack(p, n));
  p = ok(placeClip(p, p.tracks[0]!.id, f.lead!, 2 * S));
  p = ok(placeClip(p, p.tracks[1]!.id, f.double!, 2 * S));
  p = tidyStamps(ok(joinFamily(p, 0, f["lead 2"]!)));
  return { p, f };
}

describe("covering (a crossfade is made only with the crossfade cursor)", () => {
  /** a at 0–4 s, b at 6–10 s of the same file. */
  const two = () => {
    let p = ok(addTrack(createProject(RATE), "T"));
    const s = addSource(p, { name: "x", fingerprint: "x", length: (20 * S) as never, channels: 1 });
    p = ok(s);
    const a = placeClip(p, p.tracks[0]!.id, id(s), 0, 2 * S, 4 * S);
    p = ok(a);
    const b = placeClip(p, p.tracks[0]!.id, id(s), 6 * S, 8 * S, 4 * S);
    return { p: ok(b), a: id(a), b: id(b) };
  };
  it("a clip moved over another trims it to its edge: they meet in a cut, never a crossfade", () => {
    const { p, a, b } = two();
    const q = ok(moveClips(p, [b], -3 * S, 0));
    expect(spans(q)).toEqual([["x", 0, 3, 2], ["x", 3, 7, 8]]);
    expect(q.tracks[0]!.clips.find((c) => c.id === a)!.fadeOut).toBeNull();
  });
  it("a clip trimmed out over its neighbour covers it too, on either side", () => {
    const { p, a, b } = two();
    expect(spans(ok(trimEnd(p, a, 8 * S)))).toEqual([["x", 0, 8, 2], ["x", 8, 10, 10]]);
    expect(spans(ok(trimStart(p, b, 2 * S)))).toEqual([["x", 0, 2, 2], ["x", 2, 10, 4]]);
  });
  it("a clip dropped inside another leaves both of its ends", () => {
    let { p, a, b } = two();
    p = ok(trimEnd(p, b, 7 * S));
    const q = ok(moveClips(p, [b], -5 * S, 0));
    expect(spans(q)).toEqual([["x", 0, 1, 2], ["x", 1, 2, 8], ["x", 2, 4, 4]]);
    expect(q.tracks[0]!.clips.some((c) => c.id === a)).toBe(true);
  });
  it("a crossfade's two ends move on their own, and a clip that leaves takes its half with it", () => {
    const { p, a, b } = two();
    const met = ok(snapToNeighbour(p, [b], -1));
    const wide = ok(crossfadeBetween(met, a, b, 3 * S, 5 * S));
    expect(spans(wide)).toEqual([["x", 0, 5, 2], ["x", 3, 8, 7]]);
    expect(spans(ok(crossfadeBetween(wide, a, b, 3.5 * S, 5 * S)))).toEqual([["x", 0, 5, 2], ["x", 3.5, 8, 7.5]]);
    expect(spans(ok(crossfadeBetween(wide, a, b, 3 * S, 4 * S)))).toEqual([["x", 0, 4, 2], ["x", 3, 8, 7]]);
    expect(spans(ok(moveClips(wide, [b], 6 * S, 0)))).toEqual([["x", 0, 4, 2], ["x", 10, 14, 8]]);
  });
  it("[ and ] bring a clip against its neighbour, whichever side the gap or overlap is", () => {
    const { p, a, b } = two();
    expect(spans(ok(snapToNeighbour(p, [b], -1)))).toEqual([["x", 0, 4, 2], ["x", 4, 8, 8]]);
    expect(spans(ok(snapToNeighbour(p, [a], 1)))).toEqual([["x", 2, 6, 2], ["x", 6, 10, 8]]);
    expect(why(snapToNeighbour(p, [a], -1))).toBe("There is no clip before x on this channel.");
    expect(why(snapToNeighbour(ok(snapToNeighbour(p, [b], -1)), [b], -1))).toBe("x already meets the clip before it.");
  });
});

describe("a file's time stamp", () => {
  it("comes from its first use, follows that clip while it is put in place, and holds once used twice", () => {
    let { p, f } = song();
    const src = (q: Project, n: string) => q.pool.find((s) => s.id === f[n])!;
    expect(stampOf(p, src(p, "spare"))).toBeNull();
    const h = new History(p);
    h.apply("Place", (q) => placeClip(q, q.tracks[1]!.id, f.spare!, 12 * S), 0);
    expect(stampOf(h.project, src(h.project, "spare"))).toBe(12 * S);
    const c = clipsOf(h.project, f.spare!)[0]!.clip.id;
    h.apply("Move", (q) => moveClips(q, [c], S, 0), 0);
    expect(stampOf(h.project, src(h.project, "spare"))).toBe(13 * S);
    // Used a second time, elsewhere: the stamp no longer moves with a clip.
    h.apply("Copy", (q) => moveClips(q, [c], 6 * S, 0, true), 0);
    h.apply("Move", (q) => moveClips(q, [c], -S, 0), 0);
    expect(stampOf(h.project, src(h.project, "spare"))).toBe(13 * S);
    // The clips gone, it stays: a file once used can always be swapped back in place.
    for (const k of clipsOf(h.project, f.spare!)) h.apply("Delete", (q) => deleteClip(q, k.clip.id), 0);
    expect(stampOf(h.project, src(h.project, "spare"))).toBe(13 * S);
  });
  it("set in the Library it is fixed, and the clips and renders that sat at the old one follow", () => {
    const { p, f } = song();
    const r = addSource(p, { name: "lead fx", fingerprint: "fx", length: (8 * S) as never, channels: 1, origin: 2 * S, synced: true, of: f.lead! });
    const q = syncSource(ok(r), f.lead!, 480);
    const s = ok(q);
    expect(q.ok && q.moved).toBe(1);
    expect(sourceZero(s.pool.find((x) => x.id === f.lead)!)).toBe(2 * S + 480);
    expect(sourceZero(s.pool.find((x) => x.id === id(r))!)).toBe(2 * S + 480);
    expect(clipsOf(s, f.lead!)[0]!.clip.start - clipsOf(s, f.lead!)[0]!.clip.sourceStart).toBe(2 * S + 480);
  });
});

describe("swapping (↑ ↓)", () => {
  it("offers the channel's own files first, then the other channels', then the rest", () => {
    const { p } = song();
    const e = swapEntries(p, { ti: 0, from: 3 * S, to: 4 * S });
    expect(e.map((x) => [x.name, x.channel, x.own])).toEqual([["lead 2", "Lead", true], ["double", "Double", false], ["spare", null, false]]);
  });
  it("puts the same moment of the other file into exactly the highlighted stretch, as a clip", () => {
    const { p, f } = song();
    const st = { ti: 0, from: 3 * S, to: 4 * S };
    const q = ok(swapIn(p, st, f["lead 2"]!, 2 * S));
    expect(spans(q)).toEqual([["lead", 2, 3, 0], ["lead 2", 3, 4, 1], ["lead", 4, 10, 2]]);
    // What is there now is not offered; what it replaced is.
    expect(swapEntries(q, st).map((x) => x.name)).toEqual(["lead", "double", "spare"]);
    // It is a clip like any other: it moves, and it crossfades.
    const c = clipsOf(q, f["lead 2"]!)[0]!.clip;
    expect(spans(ok(moveClips(q, [c.id], 10 * S, 0)))).toEqual([["lead", 2, 3, 0], ["lead", 4, 10, 2], ["lead 2", 13, 14, 1]]);
    const left = clipsOf(q, f.lead!)[0]!.clip;
    expect(spans(ok(crossfadeBetween(q, left.id, c.id, 2.9 * S, 3.1 * S))).slice(0, 2)).toEqual([["lead", 2, 3.1, 0], ["lead 2", 2.9, 4, 0.9]]);
  });
  it("a clip picked whole keeps its id, fades and place, and plays the other file", () => {
    const { p, f } = song();
    const c = p.tracks[0]!.clips[0]!;
    const base = { ...p, tracks: p.tracks.map((t, i) => (i ? t : { ...t, clips: [{ ...c, fadeIn: 4_800 as never }] })) };
    const e = swapIn(base, { ti: 0, from: c.start, to: clipEnd(c), clip: c.id }, f.double!, 2 * S);
    expect(id(e)).toBe(c.id);
    expect(ok(e).tracks[0]!.clips).toMatchObject([{ id: c.id, source: f.double, start: 2 * S, length: 8 * S, fadeIn: 4_800 }]);
  });
  it("skips a stamped file with no audio for the whole stretch, and puts an unused shorter one in from its start", () => {
    const { p, f } = song();
    expect(swapEntries(p, { ti: 0, from: S, to: 3 * S }).map((x) => x.name)).toEqual(["lead 2", "spare"]);
    const e = swapEntries(p, { ti: 0, from: 6 * S, to: 7 * S }).find((x) => x.name === "spare")!;
    expect(e.zero).toBe(6 * S);
    expect(spans(ok(swapIn(p, { ti: 0, from: 6 * S, to: 7 * S }, f.spare!, e.zero)))[1]).toEqual(["spare", 6, 7, 0]);
  });
  it("a render and the file it was made from stand in for each other", () => {
    const { p, f } = song();
    const r = addSource(p, { name: "lead fx", fingerprint: "fx", length: S as never, channels: 1, origin: 3 * S, synced: true, of: f.lead! });
    const q = ok(layOver(ok(r), 0, 3 * S, 4 * S, id(r), 3 * S));
    const c = clipsOf(q, id(r))[0]!.clip;
    const names = swapEntries(q, { ti: 0, from: c.start, to: clipEnd(c), clip: c.id }).map((x) => x.name);
    expect(names[0]).toBe("lead");
  });
  it("a run of presses is one step, and coming round again leaves no step", () => {
    const { p, f } = song();
    const h = new History(p);
    const st = { ti: 0, from: 3 * S, to: 4 * S };
    const a = h.applyRun("Swap", (q) => swapIn({ ...p, nextId: q.nextId }, st, f["lead 2"]!, 2 * S), 0, null);
    const b = h.applyRun("Swap", (q) => swapIn({ ...p, nextId: q.nextId }, st, f.double!, 2 * S), 0, a.ok ? a.id! : null);
    expect(spans(h.project)[1]).toEqual(["double", 3, 4, 1]);
    expect(h.entries).toHaveLength(1);
    h.applyRun("Swap", () => ({ ok: true, project: p }), 0, b.ok ? b.id! : null);
    expect(h.entries).toHaveLength(0);
    expect(h.project).toBe(p);
  });
  it("cuts between two files with a short overlap beneath, so the join neither clicks nor dips", () => {
    const { p, f } = song();
    const q = ok(swapIn(p, { ti: 0, from: 3 * S, to: 4 * S }, f["lead 2"]!, 2 * S));
    const micro = RATE / 100;
    const pieces = resolveTrack(q.tracks[0]!, RATE, q.pool).sort((x, y) => x.start - y.start);
    expect(pieces.map((x) => [x.start, x.start + x.length])).toEqual([[2 * S, 3 * S + micro], [3 * S, 4 * S], [4 * S - micro, 10 * S]]);
  });
});

describe("format 41, when takes lay over clips", () => {
  it("opens with each take as a clip and what it covered trimmed to it", () => {
    const { p, f } = song();
    const clip = { ...p.tracks[0]!.clips[0]! };
    const take = { ...clip, id: "k90", name: "lead 2", source: f["lead 2"]!, start: 3 * S, sourceStart: S, length: S, fence: { from: 3 * S, to: 4 * S } };
    const old = JSON.parse(JSON.stringify({ ...p, format: 41, nextId: 91, tracks: p.tracks.map((t, i) => ({ ...t, takes: i ? [] : [take] })), auxes: [] }));
    const r = parseProject(old);
    if (!r.ok) throw new Error(r.reason);
    expect(r.migrated).toEqual([41, 42, 43, 44]);
    expect(spans(r.value)).toEqual([["lead", 2, 3, 0], ["lead 2", 3, 4, 1], ["lead", 4, 10, 2]]);
    expect("takes" in r.value.tracks[0]!).toBe(false);
  });
});
