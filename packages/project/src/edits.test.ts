import { describe, expect, it } from "vitest";
import { addSource, addTrack, cutClip, deleteClip, healCut, moveClip, moveClips, placeClip, pullFade, removeArea, setClipGainDb, setFade, trimEnd, trimStart } from "./edits.ts";
import { createProject, findClip, type Edit, type Project } from "./model.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** One channel holding one clip of a 48 000-sample source at 1000. */
export function oneClip(): { p: Project; clip: string; track: string; source: string } {
  let p = createProject(48_000);
  const s = addSource(p, { name: "Bass", fingerprint: "f1", length: 48_000 as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Bass");
  p = ok(t);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 1_000);
  return { p: ok(c), clip: c.ok ? c.id! : "", track: t.ok ? t.id! : "", source: s.ok ? s.id! : "" };
}

describe("Deck edits", () => {
  it("adds the same file once, by its fingerprint", () => {
    const { p, source } = oneClip();
    const again = addSource(p, { name: "Bass copy", fingerprint: "f1", length: 48_000 as never, channels: 1 });
    expect(again.ok && again.id).toBe(source);
    expect(again.ok && again.project).toBe(p);
  });

  it("refuses with a reason and changes nothing", () => {
    const { p, clip } = oneClip();
    const r = moveClip(p, clip, -1);
    expect(r).toEqual({ ok: false, reason: "Nothing can start before zero." });
    expect(moveClip(p, clip, 1.5).ok).toBe(false);
    expect(trimStart(p, clip, 0)).toEqual({ ok: false, reason: "Bass has no audio before that point." });
    expect(trimEnd(p, clip, 1_000 + 48_001)).toEqual({ ok: false, reason: "Bass has no audio after that point." });
    expect(setClipGainDb(p, clip, 13).ok).toBe(false);
  });

  it("trims with the audio staying in time", () => {
    const { p, clip } = oneClip();
    const q = ok(trimStart(p, clip, 1_500));
    const c = findClip(q, clip)!.clip;
    expect([c.start, c.sourceStart, c.length]).toEqual([1_500, 500, 47_500]);
    const r = ok(trimEnd(q, clip, 20_000));
    expect(findClip(r, clip)!.clip.length).toBe(18_500);
  });

  it("cuts into two pieces that meet exactly, and heals back to the same clip", () => {
    const { p, clip } = oneClip();
    const faded = ok(setFade(ok(setFade(p, clip, "in", 100)), clip, "out", 200));
    const cut = cutClip(faded, clip, 25_000);
    const q = ok(cut);
    const [a, b] = q.tracks[0]!.clips;
    expect(a!.start + a!.length).toBe(b!.start);
    expect(a!.sourceStart + a!.length).toBe(b!.sourceStart);
    expect([a!.fadeIn, a!.fadeOut, b!.fadeIn, b!.fadeOut]).toEqual([100, null, null, 200]);
    const healed = ok(healCut(q, a!.id, b!.id));
    expect(healed.tracks[0]!.clips).toEqual(faded.tracks[0]!.clips);
  });

  it("refuses a cut outside the clip and a join of pieces that do not continue", () => {
    const { p, clip } = oneClip();
    expect(cutClip(p, clip, 1_000).ok).toBe(false);
    const q = ok(cutClip(p, clip, 10_000));
    const [a, b] = q.tracks[0]!.clips;
    const moved = ok(moveClip(q, b!.id, 10_001));
    expect(healCut(moved, a!.id, b!.id)).toEqual({ ok: false, reason: "These pieces do not continue each other, so they cannot be joined." });
  });

  it("keeps fades inside the clip", () => {
    const { p, clip } = oneClip();
    const q = ok(setFade(p, clip, "in", 40_000));
    expect(setFade(q, clip, "out", 9_000).ok).toBe(false);
    const r = ok(trimEnd(q, clip, 1_000 + 30_000));
    const c = findClip(r, clip)!.clip;
    expect((c.fadeIn ?? 0) + (c.fadeOut ?? 0)).toBeLessThanOrEqual(c.length);
  });

  it("snaps clip gain to 0 dB within half a decibel", () => {
    const { p, clip } = oneClip();
    expect(findClip(ok(setClipGainDb(p, clip, 0.4)), clip)!.clip.gain).toBe(1);
    expect(findClip(ok(setClipGainDb(p, clip, -6)), clip)!.clip.gain).toBeCloseTo(0.501187, 6);
  });

  it("moves a clip to another channel and deletes it", () => {
    const { p, clip } = oneClip();
    const t2 = addTrack(p, "Keys");
    const q = ok(moveClip(ok(t2), clip, 5_000, t2.ok ? t2.id! : ""));
    expect(q.tracks[0]!.clips).toHaveLength(0);
    expect(q.tracks[1]!.clips[0]!.start).toBe(5_000);
    expect(ok(deleteClip(q, clip)).tracks[1]!.clips).toHaveLength(0);
  });
});

describe("removing an area", () => {
  it("cuts the clip at the area's edges and leaves the gap; the pieces line up with the original", () => {
    const { p } = oneClip();
    const r = removeArea(p, 0, 0, 10_000, 20_000);
    const q = ok(r);
    const [a, b] = q.tracks[0]!.clips;
    expect([a!.start, a!.length, b!.start, b!.sourceStart, b!.length]).toEqual([1_000, 9_000, 20_000, 19_000, 29_000]);
  });
  it("refuses an area with no audio", () => {
    const { p } = oneClip();
    expect(removeArea(p, 0, 0, 60_000, 70_000)).toEqual({ ok: false, reason: "There is no audio in the area." });
  });
});

describe("moving several clips", () => {
  it("moves and copies by one delta and refuses before zero or past the channels", () => {
    const { p, clip } = oneClip();
    const m = moveClips(p, [clip], 500, 0);
    expect(m.ok && findClip(m.project, clip)!.clip.start).toBe(1_500);
    const c = moveClips(p, [clip], findClip(p, clip)!.clip.length, 0, true);
    expect(c.ok && c.project.tracks[0]!.clips).toHaveLength(2);
    expect(c.ok && c.moved).toEqual(["c4"]);
    expect(moveClips(p, [clip], -2_000, 0)).toEqual({ ok: false, reason: "Nothing can start before zero." });
    expect(moveClips(p, [clip], 0, 1)).toEqual({ ok: false, reason: "There is no channel there." });
  });
});

describe("fades pulled in either direction (p. 39)", () => {
  async function clipAt() {
    const { pullFade } = await import("./edits.ts");
    // A 2 s source; the clip uses 0.5 s to 1.5 s of it, placed at 1 s; fade-in 100 ms.
    let p = ok(addSource(createProject(48_000), { name: "Bass", fingerprint: "f", length: 96_000 as never, channels: 1 }));
    p = ok(addTrack(p, "Bass"));
    const c = placeClip(p, p.tracks[0]!.id, p.pool[0]!.id, 48_000, 24_000, 48_000);
    const id = c.ok ? c.id! : "";
    p = ok(setFade(ok(c), id, "in", 4_800));
    return { p, id, pullFade, clip: (q: Project) => findClip(q, id)!.clip };
  }

  it("the outer end pulled outwards grows the clip with the audio unchanged; inwards the ramp starts later", async () => {
    const { p, id, pullFade, clip } = await clipAt();
    const out = ok(pullFade(p, id, "in", "outer", 40_000));
    expect(clip(out)).toMatchObject({ start: 40_000, sourceStart: 16_000, length: 56_000, fadeIn: 12_800, fadeInOffset: 0 });
    // The audio stays in time: timeline 48 000 still plays source sample 24 000.
    expect(clip(out).start - clip(out).sourceStart).toBe(48_000 - 24_000);
    const inw = ok(pullFade(p, id, "in", "outer", 50_000));
    expect(clip(inw)).toMatchObject({ start: 48_000, fadeInOffset: 2_000, fadeIn: 2_800 });
    expect(pullFade(p, id, "in", "outer", 10_000)).toEqual({ ok: false, reason: "Bass has no audio before that point." });
  });

  it("the inner end sets the length; the body slides the ramp; fade-outs mirror it", async () => {
    const { p, id, pullFade, clip } = await clipAt();
    expect(clip(ok(pullFade(p, id, "in", "inner", 60_000)))).toMatchObject({ fadeIn: 12_000, fadeInOffset: 0 });
    expect(clip(ok(pullFade(p, id, "in", "body", 58_000)))).toMatchObject({ fadeIn: 4_800, fadeInOffset: 10_000 });
    const fo = ok(pullFade(p, id, "out", "outer", 100_000));
    expect(clip(fo)).toMatchObject({ length: 52_000, fadeOut: 4_000, fadeOutOffset: 0 }); // the source ends at 120 000 on the timeline
    expect(pullFade(p, id, "out", "outer", 130_000)).toEqual({ ok: false, reason: "Bass has no audio after that point." });
    const fi = ok(pullFade(p, id, "out", "outer", 90_000));
    expect(clip(fi)).toMatchObject({ length: 48_000, fadeOutOffset: 6_000, fadeOut: 0 });
  });
});

describe("fades pulled inwards, under other edits", () => {
  it("trimming an edge keeps a pulled-in ramp on the same audio, and setFade counts the offsets", () => {
    const m = { addSource, addTrack, createProject, findClip, placeClip, pullFade, setFade, trimEnd, trimStart };
    const okp = ok;
    let p = m.createProject(48_000);
    const s = m.addSource(p, { name: "A", fingerprint: "a", length: 96_000 as never, channels: 1 });
    p = okp(s);
    const t = m.addTrack(p, "A");
    p = okp(t);
    const c = m.placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0);
    p = okp(c);
    const id = c.ok ? c.id! : "";
    p = okp(m.setFade(p, id, "in", 4_800));
    p = okp(m.pullFade(p, id, "in", "outer", 9_600)); // ramp from 9 600 to 9 600 (carried), then length
    p = okp(m.setFade(p, id, "in", 4_800));
    p = okp(m.trimStart(p, id, 2_000));
    let clip = m.findClip(p, id)!.clip;
    expect(clip.start + clip.fadeInOffset).toBe(9_600);
    expect(clip.sourceStart + clip.fadeInOffset).toBe(9_600);
    p = okp(m.pullFade(p, id, "out", "outer", 96_000 - 1_000));
    p = okp(m.trimEnd(p, id, 96_000 - 400));
    clip = m.findClip(p, id)!.clip;
    expect(clip.start + clip.length - clip.fadeOutOffset).toBe(96_000 - 1_000);
    // The fades plus their offsets may not exceed the clip.
    const room = clip.length - clip.fadeInOffset - clip.fadeOutOffset - (clip.fadeIn ?? 0);
    expect(m.setFade(p, id, "out", room + 1).ok).toBe(false);
    expect(m.setFade(p, id, "out", room).ok).toBe(true);
  });
});

describe("trimming outwards (interface review, 2026-12-10)", () => {
  it("reveals the audio: a fade at the edge moves with it, so no offset and no silence appear", () => {
    let p = createProject(48_000);
    const s = addSource(p, { name: "A", fingerprint: "a", length: 96_000 as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, "A");
    p = ok(t);
    const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0);
    p = ok(c);
    const id = c.ok ? c.id! : "";
    p = ok(trimStart(p, id, 28_800));
    p = ok(trimEnd(p, id, 60_000));
    // In, then out again: the clip plays from its new edges.
    p = ok(trimStart(p, id, 14_400));
    p = ok(trimEnd(p, id, 80_000));
    expect(findClip(p, id)!.clip).toMatchObject({ start: 14_400, sourceStart: 14_400, length: 65_600, fadeInOffset: 0, fadeOutOffset: 0 });
  });

  it("keeps a fade pulled in where it is on the timeline when its edge is trimmed outwards", () => {
    let p = createProject(48_000);
    const s = addSource(p, { name: "A", fingerprint: "a", length: 96_000 as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, "A");
    p = ok(t);
    const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0);
    p = ok(c);
    const id = c.ok ? c.id! : "";
    p = ok(trimStart(p, id, 4_800));
    p = ok(pullFade(p, id, "in", "outer", 9_600));
    p = ok(trimStart(p, id, 0));
    let clip = findClip(p, id)!.clip;
    expect(clip.start).toBe(0);
    expect(clip.start + clip.fadeInOffset).toBe(9_600);
    p = ok(trimEnd(p, id, 90_000));
    p = ok(pullFade(p, id, "out", "outer", 86_400));
    p = ok(trimEnd(p, id, 96_000));
    clip = findClip(p, id)!.clip;
    expect(clip.start + clip.length).toBe(96_000);
    expect(clip.start + clip.length - clip.fadeOutOffset).toBe(86_400);
  });
});

describe("split and merge (owner's notes, 2026-12-09)", () => {
  it("⌘E splits the selected clip at the playhead; ⌘J merges the pieces back exactly", async () => {
    const { splitClips, mergeClips } = await import("./edits.ts");
    const { p, clip } = oneClip();
    const s = splitClips(p, [clip], 21_000);
    if (!s.ok) throw new Error(s.reason);
    const pieces = s.project.tracks[0]!.clips;
    expect(pieces.map((c) => [c.start, c.sourceStart, c.length])).toEqual([[1_000, 0, 20_000], [21_000, 20_000, 28_000]]);
    expect(s.ids).toEqual(pieces.map((c) => c.id));
    const m = mergeClips(s.project, s.ids!);
    if (!m.ok) throw new Error(m.reason);
    expect(m.project.tracks[0]!.clips.map((c) => [c.start, c.sourceStart, c.length])).toEqual([[1_000, 0, 48_000]]);
  });
  it("an area splits at both its edges; a playhead outside the clip is refused and changes nothing", async () => {
    const { splitClips } = await import("./edits.ts");
    const { p, clip } = oneClip();
    const s = splitClips(p, [], 0, { first: 0, last: 0, from: 11_000, to: 31_000 });
    if (!s.ok) throw new Error(s.reason);
    expect(s.project.tracks[0]!.clips.map((c) => [c.start, c.length])).toEqual([[1_000, 10_000], [11_000, 20_000], [31_000, 18_000]]);
    expect(s.ids).toHaveLength(1);
    const no = splitClips(p, [clip], 60_000);
    expect(no.ok ? "" : no.reason).toBe("The playhead is not inside the selected clips. Place it where the cut goes, or highlight an area.");
  });
  it("merging fills a gap from the recording, and refuses moved pieces, other recordings and different gains", async () => {
    const { splitClips, mergeClips } = await import("./edits.ts");
    const { p, clip } = oneClip();
    let q = ok(splitClips(p, [], 0, { first: 0, last: 0, from: 11_000, to: 31_000 }));
    const [a, mid, b] = q.tracks[0]!.clips;
    q = ok(deleteClip(q, mid!.id));
    const m = ok(mergeClips(q, [a!.id, b!.id]));
    expect(m.tracks[0]!.clips.map((c) => [c.start, c.sourceStart, c.length])).toEqual([[1_000, 0, 48_000]]);
    const moved = ok(moveClip(q, b!.id, b!.start + 480));
    const r1 = mergeClips(moved, [a!.id, b!.id]);
    expect(r1.ok ? "" : r1.reason).toMatch(/has been moved against/);
    const loud = ok(setClipGainDb(q, b!.id, 3));
    const r2 = mergeClips(loud, [a!.id, b!.id]);
    expect(r2.ok ? "" : r2.reason).toMatch(/different clip gains/);
    const one = mergeClips(p, [clip]);
    expect(one.ok ? "" : one.reason).toMatch(/^Select two or more clips/);
  });
});

describe("the area grabber and the crossfade zone (Clip Desk demo)", () => {
  it("moves a highlighted stretch as one step, over what lies where it lands, and leaves the rest", async () => {
    const { moveArea } = await import("./edits.ts");
    const { p } = oneClip();
    const m = moveArea(p, { first: 0, last: 0, from: 11_000, to: 21_000 }, 30_000, 0);
    if (!m.ok) throw new Error(m.reason);
    const cs = m.project.tracks[0]!.clips.map((c) => [c.start, c.sourceStart, c.length]).sort((a, b) => a[0]! - b[0]!);
    expect(cs).toEqual([[1_000, 0, 10_000], [21_000, 20_000, 20_000], [41_000, 10_000, 10_000]]);
  });
  it("overlaps two pieces around their seam, and back to edge to edge", async () => {
    const { setCrossfade, splitClips } = await import("./edits.ts");
    const { p, clip } = oneClip();
    const s = splitClips(p, [clip], 25_000);
    if (!s.ok) throw new Error(s.reason);
    const [a, b] = s.ids!;
    const x = setCrossfade(s.project, a!, b!, 480);
    if (!x.ok) throw new Error(x.reason);
    const [l, r] = x.project.tracks[0]!.clips;
    expect([l!.start + l!.length, r!.start]).toEqual([25_480, 24_520]);
    expect([r!.sourceStart]).toEqual([24_000 - 480]);
    const back = setCrossfade(x.project, a!, b!, 0);
    if (!back.ok) throw new Error(back.reason);
    const [l2, r2] = back.project.tracks[0]!.clips;
    expect([l2!.start + l2!.length, r2!.start]).toEqual([25_000, 25_000]);
    // Too long: it stops at the spare recording there is (the right piece starts 24 000 in).
    const far = setCrossfade(s.project, a!, b!, 100_000);
    if (!far.ok) throw new Error(far.reason);
    expect(far.half).toBeLessThan(100_000);
    expect(far.project.tracks[0]!.clips[1]!.sourceStart).toBeGreaterThanOrEqual(0);
  });
});
