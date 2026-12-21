import { describe, expect, it } from "vitest";
import { addFaderLane, addSource, addTrack, createProject, placeClip, resolveTrack, type Edit, type Project } from "./index.ts";
import { rippleCut, rippleSpan } from "./ripple.ts";

const R = 48_000;
const BEAT = 0.6 * R; // the straight grid's 100 bpm
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

function setup(): Project {
  let p = createProject(R);
  for (const n of ["A", "B"]) {
    const s = addSource(p, { name: n, fingerprint: n, length: 20 * R as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, n);
    p = ok(t);
    p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
  }
  return p;
}

describe("ripple cut (p. 32)", () => {
  it("rounds to beat lines and needs at least a beat", () => {
    const p = setup();
    expect(rippleSpan(p, 2 * BEAT + 100, 5 * BEAT - 100)).toEqual({ a: 2, b: 5, from: 2 * BEAT, to: 5 * BEAT });
    expect(rippleCut(p, BEAT, BEAT + 100)).toEqual({ ok: false, reason: "A ripple cut needs at least one beat: highlight a longer stretch." });
  });
  it("removes the time from every channel; later audio plays sample-exactly earlier", () => {
    const p = setup();
    const q = ok(rippleCut(p, 2 * BEAT, 5 * BEAT));
    const d = 3 * BEAT;
    for (const t of q.tracks) {
      const pcs = resolveTrack(t, R, q.pool);
      expect(pcs.map((x) => [x.start, x.sourceStart, x.length])).toEqual([[0, 0, 2 * BEAT], [2 * BEAT, 5 * BEAT, 20 * R - 5 * BEAT]]);
    }
    expect(q.tracks.every((t) => t.clips.length === 2)).toBe(true);
    void d;
  });
  it("closes a followed grid and renumbers doubtful and pinned beats", () => {
    const p0 = setup();
    const beats = Array.from({ length: 12 }, (_, i) => Math.round(i * 0.5 * R + (i % 2) * 100));
    const p: Project = { ...p0, grid: { ...p0.grid, beats, conformed: true, conf: beats.map((_, i) => i / 12), doubt: [3, 8], pins: [1, 9] } };
    const q = ok(rippleCut(p, beats[2]!, beats[5]!));
    const d = beats[5]! - beats[2]!;
    expect(q.grid.beats).toEqual([...beats.slice(0, 2), ...beats.slice(5).map((t) => t - d)]);
    expect(q.grid.doubt).toEqual([5]);
    expect(q.grid.pins).toEqual([1, 6]);
    expect(q.grid.conf).toHaveLength(9);
  });
  it("moves lane points with the audio and drops those inside the cut", () => {
    let p = setup();
    p = ok(addFaderLane(p, p.tracks[0]!.id));
    const pts = [{ at: BEAT, db: 0 }, { at: 3 * BEAT, db: -6 }, { at: 6 * BEAT, db: -3 }];
    p = { ...p, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, lanes: t.lanes.map((l) => ({ ...l, passes: [pts as never], active: 0 })) } : t)) };
    const q = ok(rippleCut(p, 2 * BEAT, 5 * BEAT));
    expect(q.tracks[0]!.lanes[0]!.passes[0]).toEqual([{ at: BEAT, db: 0 }, { at: 3 * BEAT, db: -3 }]);
  });
});
