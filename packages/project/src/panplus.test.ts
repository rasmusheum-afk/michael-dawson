// PAN+'s position edits and Motion thinning (docs/spec/modules/pan-plus.md; pp. 71–72).
import { describe, expect, it } from "vitest";
import { addTrack, createProject, samples, type Edit, type PlacePoint, type Project } from "./index.ts";
import { formatOf, keepMotion, mergeMotion, MOTION_TOLERANCE, pathOf, placeAt, placeOf, positionOf, resetPosition, setFormat, setMotionPass, setPlace, setPlaceLinked, thinPath } from "./panplus.ts";
import { setPan } from "./desk.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function channel() {
  const t = addTrack(createProject(48_000), "Vox");
  return { p: ok(t), id: t.ok ? t.id! : "" };
}

describe("PAN+ position", () => {
  it("is linked to the pan by default, and moving the angle unlinks it", () => {
    let { p, id } = channel();
    p = ok(setPan(p, id, -0.5));
    expect(placeOf(p.tracks[0]!).az).toBe(-45);
    p = ok(setPlace(p, id, { dist: 3 }));
    expect(positionOf(p.tracks[0]!).linked).toBe(true);
    p = ok(setPlace(p, id, { az: 120 }));
    expect(positionOf(p.tracks[0]!).linked).toBe(false);
    p = ok(setPan(p, id, 0.5));
    expect(placeOf(p.tracks[0]!).az).toBe(120);
    p = ok(setPlaceLinked(p, id, true));
    expect(placeOf(p.tracks[0]!).az).toBe(45);
    p = ok(resetPosition(ok(setPlace(p, id, { el: 30, dist: 5 })), id));
    expect(placeOf(p.tracks[0]!)).toEqual({ az: 45, el: 0, dist: 1.2 });
  });

  it("refuses places out of range and a format it does not know, changing nothing", () => {
    const { p, id } = channel();
    for (const e of [setPlace(p, id, { el: 95 }), setPlace(p, id, { dist: 0.1 }), setPlace(p, id, { az: 200 }), setFormat(p, "quad" as never), setFormat(p, "stereo")]) {
      expect(e.ok).toBe(false);
    }
    expect(formatOf(ok(setFormat(p, "binaural")))).toBe("binaural");
  });
});

describe("Motion", () => {
  /** A hand circling the head once in 4 s and drifting out, a point every 10 ms. */
  const take: PlacePoint[] = Array.from({ length: 401 }, (_, i) => {
    const u = i / 400;
    let az = -180 + 360 * u;
    az -= 360 * Math.round(az / 360);
    return { at: samples(i * 480), az, el: 20 * Math.sin(u * 6), dist: 1 + 2 * u * u };
  });

  it("thins a recorded path within its error bound", () => {
    const thin = thinPath(take);
    expect(thin.length).toBeLessThan(take.length / 4);
    for (const q of take) {
      const g = placeAt(thin, q.at);
      let daz = g.az - q.az;
      daz -= 360 * Math.round(daz / 360);
      expect(Math.abs(daz)).toBeLessThanOrEqual(MOTION_TOLERANCE.az + 1e-9);
      expect(Math.abs(g.el - q.el)).toBeLessThanOrEqual(MOTION_TOLERANCE.el + 1e-9);
      expect(Math.abs(g.dist - q.dist)).toBeLessThanOrEqual(MOTION_TOLERANCE.dist + 1e-9);
    }
  });

  it("keeps a take as a pass that plays, glides back to the old path and is one step", () => {
    let { p, id } = channel();
    const rest = pathOf(p.tracks[0]!);
    const span = take.slice(100, 200).map((q) => ({ ...q, at: samples(q.at) }));
    const merged = mergeMotion(rest, span, 24_000);
    const end = span[span.length - 1]!.at;
    expect(merged[merged.length - 1]).toEqual({ ...placeAt(rest, end + 24_000), at: end + 24_000 });
    p = ok(keepMotion(p, id, merged));
    const pos = positionOf(p.tracks[0]!);
    expect(pos.passes).toHaveLength(1);
    expect(pos.active).toBe(0);
    expect(pathOf(p.tracks[0]!)).toBe(pos.passes[0]);
    p = ok(setMotionPass(p, id, -1));
    expect(pathOf(p.tracks[0]!)).toHaveLength(1);
    expect(keepMotion(p, id, []).ok).toBe(false);
  });
});
