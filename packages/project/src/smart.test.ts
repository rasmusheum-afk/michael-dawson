// The owner's Smart-Rider in the project (docs/spec/modules/smart-rider.md; its plug-in
// description, 2026-12-23): the dials' settings, Write and Read, the lane's gestures, what follows
// a clip, and the file.
import { describe, expect, it } from "vitest";
import {
  addLanePoint, addModule, addSource, addTrack, changeSmart, clipLayout, copyTile, createProject, curveAt, curveTicks, cutWritten, deleteLanePoint, followClips, moveClips, moveLanePoint, parseProjectFile, placeClip,
  projectFile, setSmartDial, setSmartSettings, setSmartStage, smartCustom, smartDialSettings, smartOf, smartParams, smartRead, smartWrite, spliceRefusal, spliceWritten, splitClips, useNewSmart, SMART_DEFAULTS, SMART_KEYS, SMART_NEW, SMART_SETTINGS,
  type Edit, type Project, type SmartWritten,
} from "./index.ts";

const RATE = 48_000;
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

/** The plug-in description's Smart-rider, as a project from before the fitted one holds it. */
const older = (p: Project): Project => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => (m.kind === "rider" ? (({ fit: _f, ...rest }) => ({ ...rest, smart: SMART_NEW }))(m) : m)) })) });

function setup(): { p: Project; strip: string; id: string; clip: string } {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Vox", fingerprint: "v", length: (RATE * 8) as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Vox");
  p = ok(t);
  const strip = t.ok ? t.id! : "";
  p = ok(placeClip(p, strip, s.ok ? s.id! : "", 0));
  p = older(ok(addModule(p, strip, "rider")));
  return { p, strip, id: smartOf(p.tracks[0]!)!.id, clip: p.tracks[0]!.clips[0]!.id };
}

const written = (p: Project): SmartWritten => {
  const net = [0, 100, 48_000, -300, 96_000, -300, 192_000, 200];
  return { input: "a", params: smartParams(SMART_DEFAULTS, SMART_NEW.on), ride: net, ess: [0, 0], breath: [0, 0], click: [0, 0], pop: [0, 0], net, lane: net, matchDb: 0, clips: clipLayout(p.tracks[0]!.clips) };
};

describe("Smart-rider's dials", () => {
  it("a new one starts in Write at the description's defaults, every one inside its range", () => {
    const { p } = setup();
    const s = smartOf(p.tracks[0]!)!.smart;
    expect(s).toEqual(SMART_NEW);
    expect(s.mode).toBe("write");
    expect(SMART_KEYS.length).toBe(42);
    for (const k of SMART_KEYS) {
      expect(SMART_DEFAULTS[k], k).toBeGreaterThanOrEqual(SMART_SETTINGS[k].lo);
      expect(SMART_DEFAULTS[k], k).toBeLessThanOrEqual(SMART_SETTINGS[k].hi);
      expect(SMART_SETTINGS[k].does.length, k).toBeGreaterThan(24);
    }
  });

  it("Speed divides the ride's times, Dips scales the four depths, Sensitivity moves the four thresholds", () => {
    expect(smartDialSettings("speed", 2)).toEqual({ fall: 60, rise: 350 });
    expect(smartDialSettings("dips", 0.5)).toEqual({ essDepth: SMART_DEFAULTS.essDepth / 2, brDepth: SMART_DEFAULTS.brDepth / 2, ckDepth: SMART_DEFAULTS.ckDepth / 2, ppDepth: SMART_DEFAULTS.ppDepth / 2 });
    expect(smartDialSettings("sens", 2).essThr).toBe(SMART_DEFAULTS.essThr - 2);
    // A threshold stops at the end of its tested range.
    for (const v of [-6, 6]) for (const [k, x] of Object.entries(smartDialSettings("sens", v))) {
      const s = SMART_SETTINGS[k as keyof typeof SMART_SETTINGS];
      expect(x! >= s.lo && x! <= s.hi, `${k} at ${v}`).toBe(true);
    }
  });

  it("a setting changed under Details marks its dial custom until the dial is turned", () => {
    const { p, strip, id } = setup();
    const q = ok(setSmartSettings(p, strip, id, { essDepth: 4 }));
    expect(smartCustom(smartOf(q.tracks[0]!)!.smart, "dips")).toBe(true);
    expect(smartCustom(smartOf(q.tracks[0]!)!.smart, "speed")).toBe(false);
    const r = ok(setSmartDial(q, strip, id, "dips", 0.8));
    expect(smartCustom(smartOf(r.tracks[0]!)!.smart, "dips")).toBe(false);
  });

  it("refuses a setting out of range in words and changes nothing", () => {
    const { p, strip, id } = setup();
    const r = setSmartSettings(p, strip, id, { strength: 3 });
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.reason).toMatch(/goes from/);
    expect(smartOf(ok(setSmartStage(p, strip, id, "breath", false)).tracks[0]!)!.smart.on.breath).toBe(false);
  });
});

describe("Smart-rider's Write and Read", () => {
  it("reads what was written, goes back to Write without it, and needs gains to read", () => {
    const { p, strip, id } = setup();
    const q = ok(smartRead(p, strip, id, written(p)));
    expect(smartOf(q.tracks[0]!)!.smart.mode).toBe("read");
    expect(smartOf(ok(smartWrite(q, strip, id)).tracks[0]!)!.smart).toEqual(SMART_NEW);
    expect(changeSmart(p, strip, id, (s) => ({ ...s, mode: "read" })).ok).toBe(false);
  });

  it("saves and opens with its lane, and a project from revision 9 keeps its older Smart-rider until switched", () => {
    const { p, strip, id } = setup();
    const w = written(p);
    const q = ok(smartRead(p, strip, id, { ...w, lane: [0, 100, 48_000, 0, 96_000, -300, 192_000, 200] }));
    const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, q)));
    if (!back.ok) throw new Error(back.reason);
    expect(back.value.project.tracks[0]!.modules).toEqual(q.tracks[0]!.modules);
    // An older file: no Smart-Rider in it, and opening adds none.
    const file = JSON.parse(JSON.stringify(projectFile("Song", 1, "", 1, p))) as { project: { format: number; tracks: { modules: { smart?: unknown }[] }[] } };
    file.project.format = 42;
    delete file.project.tracks[0]!.modules[0]!.smart;
    const old = parseProjectFile(JSON.stringify(file));
    if (!old.ok) throw new Error(old.reason);
    expect(old.migrated).toEqual([42, 43, 44]);
    expect(smartOf(old.value.project.tracks[0]!)).toBeNull();
    const now = ok(useNewSmart(old.value.project, strip, id));
    expect(smartOf(now.tracks[0]!)!.smart).toEqual(SMART_NEW);
    expect(useNewSmart(now, strip, id).ok).toBe(false);
  });

  it("refuses a lane that is out of order or out of range in a file", () => {
    const { p, strip, id } = setup();
    for (const lane of [[10, 0, 5, 0], [0, 2_000], [0, 0, 5]]) expect(smartRead(p, strip, id, { ...written(p), lane }).ok, JSON.stringify(lane)).toBe(false);
  });

  it("a copy to another channel starts in Write there: the gains belong to their own audio", () => {
    const { p, strip, id } = setup();
    const t = addTrack(ok(smartRead(ok(setSmartDial(p, strip, id, "ride", 0.4)), strip, id, written(p))), "Two");
    const q = ok(copyTile(ok(t), strip, { module: id }, t.ok ? t.id! : ""));
    const s = smartOf(q.tracks[1]!)!.smart;
    expect(s.mode).toBe("write");
    expect(s.written).toBeUndefined();
    expect(s.set.strength).toBe(0.4);
  });
});

describe("the net gain lane", () => {
  const lane = [0, 100, 1_000, -300, 2_000, 0];
  it("adds, moves between the neighbours and deletes; it stays between +12 and −36 dB", () => {
    expect(addLanePoint(lane, 500, 48)).toEqual([0, 100, 500, -100, 1_000, -300, 2_000, 0]);
    expect(addLanePoint(lane, 1_020, 48)).toMatch(/already/);
    expect(moveLanePoint(lane, 1, 9_000, -9_000, 48)).toEqual([0, 100, 1_952, -3_600, 2_000, 0]);
    expect(deleteLanePoint(lane, 1)).toEqual([0, 100, 2_000, 0]);
    expect(curveAt(lane, 1_500)).toBe(-150);
    expect([...curveTicks(lane, 3, 1_000)]).toEqual([-1, -1.5, 0].map((x) => Math.fround(x)));
  });

  it("follows its clip when the clip moves, and closes up after a ripple cut", () => {
    const { p, strip, id, clip } = setup();
    const w = written(p);
    const q = ok(moveClips(ok(smartRead(p, strip, id, w)), [clip], 24_000, 0));
    const at = followClips(w, q.tracks[0]!.clips);
    for (const t of [1_000, 48_000, 100_000]) expect(curveAt(at.net, t + 24_000)).toBeCloseTo(curveAt(w.net, t), 0);
    expect(followClips(w, p.tracks[0]!.clips)).toBe(w);
    const cut = cutWritten(w, 50_000, 60_000);
    expect(curveAt(cut.net, 182_000)).toBe(200);
  });

  it("a ripple cut leaves the gain on either side of the join as it was", () => {
    const { p } = setup();
    // Points on the far sides of the cut only: the gain at the join lies between them.
    const w = { ...written(p), net: [0, 0, 100_000, -1_000], lane: [0, 0, 100_000, -1_000] };
    const cut = cutWritten(w, 20_000, 70_000);
    for (const t of [0, 10_000, 19_999]) expect(curveAt(cut.net, t), `${t}`).toBeCloseTo(curveAt(w.net, t), -1);
    for (const t of [20_000, 30_000, 50_000]) expect(curveAt(cut.net, t), `${t}`).toBeCloseTo(curveAt(w.net, t + 50_000), -1);
    // The clip it went through lies in two parts, each still over its own audio.
    const c = w.clips[0]!;
    expect(cut.clips).toEqual([{ ...c, length: 20_000 }, { ...c, start: 20_000, from: c.from + 70_000, length: c.length - 70_000 }]);
    // The real clips after such a cut find their gains where they are.
    const now = cut.clips.map((x, i) => ({ ...p.tracks[0]!.clips[0]!, id: `n${i}`, start: x.start as never, length: x.length as never, sourceStart: x.from as never }));
    expect(followClips(cut, now).net).toEqual(cut.net);
  });

  it("half of a clip cut in two takes its gains along when it moves", () => {
    const { p, clip } = setup();
    const w = written(p);
    const cut = ok(splitClips(p, [clip], 96_000));
    const right = cut.tracks[0]!.clips.find((c) => c.start > 0)!;
    expect(right.id).not.toBe(clip);
    const at = followClips(w, ok(moveClips(cut, [right.id], 48_000, 0)).tracks[0]!.clips);
    for (const t of [100_000, 150_000, 192_000]) expect(curveAt(at.net, t + 48_000), `${t}`).toBeCloseTo(curveAt(w.net, t), -1);
    for (const t of [0, 48_000, 95_000]) expect(curveAt(at.net, t), `${t}`).toBeCloseTo(curveAt(w.net, t), -1);
  });

  it("Write in selection changes only the stretch, crossing over 100 ms inside each edge", () => {
    const { p } = setup();
    const old = written(p);
    const fresh = { ...old, net: [0, -600], lane: [0, -600], input: "b" };
    const s = spliceWritten(old, fresh, 60_000, 120_000, 4_800);
    for (const t of [0, 30_000, 59_999, 120_001, 180_000]) expect(curveAt(s.lane, t), `${t}`).toBeCloseTo(curveAt(old.lane, t), -1);
    for (const t of [64_800, 90_000, 115_200]) expect(curveAt(s.lane, t), `${t}`).toBe(-600);
    expect(curveAt(s.lane, 62_400)).toBeGreaterThan(-600);
  });

  it("Write in selection is refused when a setting that holds for the whole song changed", () => {
    const { p } = setup();
    const w = written(p);
    const at = (set: Partial<typeof SMART_DEFAULTS>) => spliceRefusal(w, smartParams({ ...SMART_DEFAULTS, ...set }, SMART_NEW.on));
    expect(at({ essDepth: 4, strength: 0.2 })).toBeNull();
    expect(at({ essFocus: 0.5 })).toMatch(/^Ess dip: Focus changed.*whole song/);
    expect(at({ essFocus: 0.5, ppBelow: 150 })).toMatch(/Ess dip: Focus and Pop dip: Dip below changed/);
  });
});
