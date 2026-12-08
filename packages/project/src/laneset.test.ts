// Lane sets (docs/spec/modules/automation.md; draft p. 79): select lanes, press a number; the
// set's points move together in time.
import { describe, expect, it } from "vitest";
import { addLane, addTrack, createProject, FADER, laneSet, moveLaneSetPoints, PAN, parseProject, setLanePoints, setLaneSet, type Edit, type Project } from "./index.ts";

const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

function setup() {
  let p = createProject(48_000);
  const a = addTrack(p, "Vox");
  p = ok(a);
  const b = addTrack(p, "Gtr");
  p = ok(b);
  const va = a.ok ? a.id! : "";
  const gb = b.ok ? b.id! : "";
  p = ok(addLane(p, va, FADER));
  p = ok(addLane(p, gb, PAN));
  const fl = p.tracks[0]!.lanes[0]!.id;
  const pl = p.tracks[1]!.lanes[0]!.id;
  p = ok(setLanePoints(p, va, fl, [{ at: 0 as never, db: 0 }, { at: 48_000 as never, db: -6 }, { at: 96_000 as never, db: -3 }]));
  p = ok(setLanePoints(p, gb, pl, [{ at: 48_000 as never, db: 0.5 }, { at: 144_000 as never, db: -0.5 }]));
  return { p, fl, pl };
}

describe("lane sets (p. 79)", () => {
  it("a number puts the selected lanes in a set, the same number takes them out, and it survives a save", () => {
    const { p, fl, pl } = setup();
    const q = ok(setLaneSet(p, [fl, pl], 3));
    expect(laneSet(q, 3).map((x) => x.lane.id)).toEqual([fl, pl]);
    const back = parseProject(JSON.parse(JSON.stringify(q)));
    expect(back.ok && back.value).toEqual(q);
    const r = ok(setLaneSet(q, [fl, pl], 3));
    expect(laneSet(r, 3)).toEqual([]);
    expect(setLaneSet(p, [], 3)).toEqual({ ok: false, reason: "Select one or more lanes, then press a number." });
    // Moving a lane to another set takes it out of the first.
    const s = ok(setLaneSet(q, [pl], 5));
    expect(laneSet(s, 3).map((x) => x.lane.id)).toEqual([fl]);
  });

  it("moves the points in a stretch across every lane of the set together, one step", () => {
    const { p, fl, pl } = setup();
    const q = ok(setLaneSet(p, [fl, pl], 1));
    const r = ok(moveLaneSetPoints(q, 1, 40_000, 100_000, 12_000));
    expect(r.tracks[0]!.lanes[0]!.passes[0]!.map((x) => x.at)).toEqual([0, 60_000, 108_000]);
    expect(r.tracks[1]!.lanes[0]!.passes[0]!.map((x) => x.at)).toEqual([60_000, 144_000]);
    expect(r.version).toBe(q.version + 1);
    expect(moveLaneSetPoints(q, 1, 200_000, 300_000, 100)).toEqual({ ok: false, reason: "No points of the set lie in that stretch." });
    expect(moveLaneSetPoints(q, 1, 0, 10, -5)).toEqual({ ok: false, reason: "Points cannot move before the start." });
  });
});
