import { describe, expect, it } from "vitest";
import { addSource, addTrack, cutClip, deleteClip, healCut, moveClip, moveClips, placeClip, removeArea, setClipGainDb, setFade, trimEnd, trimStart } from "./edits.ts";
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
    const c = moveClips(p, [clip], 0, 0, true);
    expect(c.ok && c.project.tracks[0]!.clips).toHaveLength(2);
    expect(c.ok && c.moved).toEqual(["c4"]);
    expect(moveClips(p, [clip], -2_000, 0)).toEqual({ ok: false, reason: "Nothing can start before zero." });
    expect(moveClips(p, [clip], 0, 1)).toEqual({ ok: false, reason: "There is no channel there." });
  });
});
