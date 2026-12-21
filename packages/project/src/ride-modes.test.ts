// Version 8: ride modes Touch, Latch and Trim (owner's list, after Pro Tools).
import { describe, expect, it } from "vitest";
import { addLane, addTrack, createProject, FADER, keepRide, laneDbAt, lanePoints, setLanePoints, type Edit, type Project } from "./index.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}
const R = 48_000;
function base(): { p: Project; id: string } {
  let p = createProject(R);
  const t = addTrack(p, "Vox");
  p = ok(t);
  const id = t.ok ? t.id! : "";
  const l = addLane(p, id, FADER);
  p = ok(l);
  p = ok(setLanePoints(p, id, l.ok ? l.id! : "", [{ at: 0 as never, db: -6 }, { at: (10 * R) as never, db: -6 }]));
  return { p, id };
}
const span = [{ points: [{ at: R as never, db: -6 }, { at: (2 * R) as never, db: 0 }] }];

describe("ride modes", () => {
  it("Touch returns to the lane after the glide", () => {
    const { p, id } = base();
    const q = ok(keepRide(p, id, span, "high", FADER, "touch"));
    const pts = lanePoints(q.tracks[0]!, FADER);
    expect(laneDbAt(pts, 2 * R)).toBeCloseTo(0, 3);
    expect(laneDbAt(pts, 3 * R)).toBeCloseTo(-6, 3);
  });
  it("Latch holds the last value until Stop", () => {
    const { p, id } = base();
    const q = ok(keepRide(p, id, span, "high", FADER, "latch", 5 * R));
    const pts = lanePoints(q.tracks[0]!, FADER);
    expect(laneDbAt(pts, 4 * R)).toBeCloseTo(0, 3);
    expect(laneDbAt(pts, 6 * R)).toBeCloseTo(-6, 3);
  });
  it("Trim moves the lane by the hand's travel instead of replacing it", () => {
    const { p, id } = base();
    const trimSpan = [{ points: [{ at: R as never, db: -20 }, { at: (2 * R) as never, db: -17 }] }];
    const q = ok(keepRide(p, id, trimSpan, "high", FADER, "trim"));
    const pts = lanePoints(q.tracks[0]!, FADER);
    // −6 dB lane, the hand moved +3 dB from where it took hold: −3 dB.
    expect(laneDbAt(pts, 2 * R)).toBeCloseTo(-3, 3);
    expect(laneDbAt(pts, 3 * R)).toBeCloseTo(-6, 3);
  });
});
