import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, placeClip, pullFade, setFade, type Edit, type Project } from "@md/project";
import { EMPTY_VIEW, laneRows, LANE_SLIM, RULER_H, rowY, topH, xOf, type DeckView } from "./geometry.ts";
import { zoneAt } from "./zones.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

// One channel with a 2 s clip from 1 s, at 100 pps: the clip spans x 100 to 300.
function setup(): { p: Project; v: DeckView; clip: string } {
  let p = createProject(48_000);
  const s = addSource(p, { name: "Bass", fingerprint: "f", length: 96_000 as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Bass");
  p = ok(t);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 48_000);
  return { p: ok(c), v: { ...EMPTY_VIEW, pps: 100 }, clip: c.ok ? c.id! : "" };
}

describe("smart-tool zones", () => {
  const { p, v, clip } = setup();
  const top = rowY(p, v, 0);
  it("finds the ruler and empty lanes", () => {
    expect(zoneAt(p, v, 50, 10).kind).toBe("ruler");
    expect(zoneAt(p, v, 50, top + 30)).toEqual({ kind: "select", clip: null, row: 0 });
    expect(zoneAt(p, v, 50, top + 500).kind).toBe("none");
  });
  it("tests zones in the draft's order", () => {
    expect(xOf(p, v, 48_000)).toBe(100);
    expect(zoneAt(p, v, 115, top + 10)).toEqual({ kind: "fade", clip, side: "in", part: "inner" });
    expect(zoneAt(p, v, 290, top + 10)).toEqual({ kind: "fade", clip, side: "out", part: "inner" });
    expect(zoneAt(p, v, 120, top + 55)).toEqual({ kind: "gain", clip });
    expect(zoneAt(p, v, 103, top + 40)).toEqual({ kind: "trim", clip, side: "start" });
    expect(zoneAt(p, v, 297, top + 40)).toEqual({ kind: "trim", clip, side: "end" });
    expect(zoneAt(p, v, 200, top + 20)).toEqual({ kind: "select", clip, row: 0 });
    expect(zoneAt(p, v, 200, top + 45)).toEqual({ kind: "grab", clip, row: 0 });
  });
  it("reaches a long fade's inner end", () => {
    const q = ok(setFade(p, clip, "in", 24_000)); // 0.5 s = 50 px
    expect(zoneAt(q, v, 155, top + 10)).toEqual({ kind: "fade", clip, side: "in", part: "inner" });
  });
  it("splits a fade into its outer end, its ramp and its inner end (p. 39)", () => {
    const q = ok(setFade(p, clip, "in", 24_000)); // 0.5 s = 50 px, x 100 to 150
    expect(zoneAt(q, v, 102, top + 10)).toEqual({ kind: "fade", clip, side: "in", part: "outer" });
    expect(zoneAt(q, v, 98, top + 10)).toEqual({ kind: "fade", clip, side: "in", part: "outer" });
    expect(zoneAt(q, v, 125, top + 10)).toEqual({ kind: "fade", clip, side: "in", part: "body" });
    expect(zoneAt(q, v, 148, top + 10)).toEqual({ kind: "fade", clip, side: "in", part: "inner" });
    // With no fade-out, the edge in the band is still the trim (owner's list, 2026-12-19).
    expect(zoneAt(q, v, 298, top + 10)).toEqual({ kind: "trim", clip, side: "end" });
    // Below the fade band the clip's edge is still the trim.
    expect(zoneAt(q, v, 102, top + 40)).toEqual({ kind: "trim", clip, side: "start" });
    // Pulled inwards by 0.2 s, the outer end sits 20 px in; the edge in the band is not the fade.
    const r = ok(pullFade(q, clip, "in", "outer", 48_000 + 9_600));
    expect(zoneAt(r, v, 120, top + 10)).toEqual({ kind: "fade", clip, side: "in", part: "outer" });
    expect(zoneAt(r, v, 102, top + 10).kind).not.toBe("fade");
  });
  it("keeps a bare edge the trim in the fade band, the square inside it a new fade, and widens the trim (owner's list, 2026-12-19)", () => {
    expect(zoneAt(p, v, 102, top + 10)).toEqual({ kind: "trim", clip, side: "start" });
    expect(zoneAt(p, v, 112, top + 10)).toEqual({ kind: "fade", clip, side: "in", part: "inner" });
    expect(zoneAt(p, v, 288, top + 10)).toEqual({ kind: "fade", clip, side: "out", part: "inner" });
    expect(zoneAt(p, v, 110, top + 40)).toEqual({ kind: "trim", clip, side: "start" });
    expect(zoneAt(p, v, 290, top + 40)).toEqual({ kind: "trim", clip, side: "end" });
    expect(zoneAt(p, v, 113, top + 40).kind).toBe("grab");
  });
  it("puts the area edge first, on the channels the area covers", () => {
    const w: DeckView = { ...v, area: { from: 48_000 * 2, to: 48_000 * 2.5, first: 0, last: 0 } };
    expect(zoneAt(p, w, 202, top + 40)).toEqual({ kind: "area-edge", side: "start" });
  });
  it("stacks the slim lanes under the ruler, one open at a time, the channels below them", () => {
    // Tempo, time signature, swing, key, chords and one melody lane, 14 px each when closed.
    expect(laneRows(p, v).map((l) => l.id)).toEqual(["tempo", "meter", "swing", "key", "chords", "melody:"]);
    expect(topH(p, v)).toBe(RULER_H + 6 * LANE_SLIM);
    expect(rowY(p, v, 0)).toBe(108);
    const open: DeckView = { ...v, lane: "tempo" };
    expect(laneRows(p, open)[1]!.y).toBe(RULER_H + 112);
    expect(topH(p, open)).toBe(RULER_H + 112 + 5 * LANE_SLIM);
    // The lanes answer their own pointer; the ruler is above them.
    expect(zoneAt(p, v, 100, RULER_H + 3)).toEqual({ kind: "none" });
    expect(zoneAt(p, v, 100, 10)).toEqual({ kind: "ruler" });
  });
});

import { barLabelEvery } from "./geometry.ts";
describe("ruler labels", () => {
  it("skip bars so labels never overlap", () => {
    expect(barLabelEvery(100, 30)).toBe(1);
    expect(barLabelEvery(24, 30)).toBe(2);
    expect(barLabelEvery(5, 30)).toBe(8);
    for (const px of [0.3, 1, 7, 13, 29, 31]) expect(barLabelEvery(px, 30) * px).toBeGreaterThanOrEqual(30);
  });
  it("a magic crossfade and the edges tied to it offer no trim, fade or gain (p. 30)", () => {
    // Clip 1 s–1.5 s, the magic crossfade 1.5 s–2 s, then the second take 2 s–3 s (x 100–300).
    const { p, v } = setup();
    const top = rowY(p, v, 0);
    const c = p.tracks[0]!.clips[0]!;
    const a = { ...c, id: "a", length: 24_000 as never, joinNext: "m" };
    const m = { ...c, id: "m", start: 72_000 as never, length: 24_000 as never, joinNext: "b", magic: {} as never };
    const b = { ...c, id: "b", start: 96_000 as never, length: 48_000 as never, joinNext: null };
    const q: Project = { ...p, tracks: [{ ...p.tracks[0]!, clips: [a, m, b] }] };
    expect(zoneAt(q, v, 198, top + 40)).toEqual({ kind: "grab", clip: "m", row: 0 });
    expect(zoneAt(q, v, 152, top + 40)).toEqual({ kind: "grab", clip: "m", row: 0 });
    expect(zoneAt(q, v, 175, top + 10)).toEqual({ kind: "select", clip: "m", row: 0 });
    expect(zoneAt(q, v, 202, top + 40).kind).toBe("grab"); // the second take's tied start
    expect(zoneAt(q, v, 297, top + 40)).toEqual({ kind: "trim", clip: "b", side: "end" });
  });
});
