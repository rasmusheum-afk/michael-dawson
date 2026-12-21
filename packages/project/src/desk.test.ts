import { describe, expect, it } from "vitest";
import { addChannel, addModule, dbToGain, gainToDb, History, moveModule, newBandKind, newBandQ, SHELF_HIGH_HZ, SHELF_LOW_HZ, removeChannel, removeModule, renameChannel, setCurve, setEqBands, setFaderDb, setModuleBypass, setPan, setUtility, createProject, type Edit, type Project } from "./index.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function strip() {
  const a = addChannel(createProject(48_000));
  return { p: ok(a), t: a.ok ? a.id! : "" };
}

describe("Desk edits", () => {
  it("adds modules at the drawn default position: EQ before the compressor", () => {
    const { p, t } = strip();
    const c = addModule(p, t, "comp");
    const e = addModule(ok(c), t, "eq");
    expect(ok(e).tracks[0]!.modules.map((m) => m.kind)).toEqual(["eq", "comp"]);
  });

  it("moving a module is one step and undo restores the exact chain", () => {
    const { p, t } = strip();
    const h = new History(p);
    let eq = "";
    h.apply("Add EQ", (q) => { const r = addModule(q, t, "eq"); eq = r.ok ? r.id! : ""; return r; }, 0);
    h.apply("Add Compressor", (q) => addModule(q, t, "comp"), 0);
    const before = h.project.tracks[0]!.modules;
    expect(h.apply("Move EQ", (q) => moveModule(q, t, eq, 1), 0).ok).toBe(true);
    expect(h.project.tracks[0]!.modules.map((m) => m.kind)).toEqual(["comp", "eq"]);
    h.undo();
    expect(h.project.tracks[0]!.modules).toBe(before);
  });

  it("whatever renders over the whole strip stays before every live module, on an aux and on a channel", async () => {
    // A bug scan of revision 8: only the first rendered module was checked, so a Chorus, Delay
    // or Bloom could be drawn after a live EQ while it was heard before it.
    const { addAux } = await import("./desk.ts");
    const x = addAux(createProject(48_000));
    let q = ok(x);
    const aux = x.ok ? x.id! : "";
    for (const k of ["reverb", "chorus", "eq", "comp"] as const) q = ok(addModule(q, aux, k));
    const kinds = (r: Project, id: string) => (r.tracks.find((t) => t.id === id) ?? r.auxes.find((a) => a.id === id))!.modules.map((m) => m.kind);
    expect(kinds(q, aux)).toEqual(["reverb", "chorus", "eq", "comp"]);
    const id = (r: Project, s: string, k: string) => (r.tracks.find((t) => t.id === s) ?? r.auxes.find((a) => a.id === s))!.modules.find((m) => m.kind === k)!.id;
    // The Chorus may change places with the Reverb, but never go after the EQ or the Compressor.
    expect(kinds(ok(moveModule(q, aux, id(q, aux, "chorus"), 0)), aux)).toEqual(["chorus", "reverb", "eq", "comp"]);
    for (const to of [2, 3]) {
      const r = moveModule(q, aux, id(q, aux, "chorus"), to);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe("On an aux, Reverb, Chorus, Delay and Bloom render first, over the whole song: EQ, Compressor and Saturation come after them.");
    }
    // Nor may a live module go before one of them.
    expect(moveModule(q, aux, id(q, aux, "eq"), 1).ok).toBe(false);
    expect(kinds(ok(moveModule(q, aux, id(q, aux, "comp"), 2)), aux)).toEqual(["reverb", "chorus", "comp", "eq"]);
    // A channel: its Chorus and Delay render over its clips before its live modules.
    const { p, t } = strip();
    let c = p;
    for (const k of ["eq", "chorus", "delay", "comp"] as const) c = ok(addModule(c, t, k));
    expect(kinds(c, t)).toEqual(["chorus", "delay", "eq", "comp"]);
    expect(kinds(ok(moveModule(c, t, id(c, t, "delay"), 0)), t)).toEqual(["delay", "chorus", "eq", "comp"]);
    const r = moveModule(c, t, id(c, t, "chorus"), 2);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("On a channel, Chorus and Delay render first, over all its clips: the other modules come after them.");
    expect(moveModule(c, t, id(c, t, "comp"), 0).ok).toBe(false);
    expect(kinds(ok(moveModule(c, t, id(c, t, "comp"), 2)), t)).toEqual(["chorus", "delay", "comp", "eq"]);
  });

  it("refuses with a reason and changes nothing", () => {
    const { p, t } = strip();
    for (const r of [setFaderDb(p, t, 9), setPan(p, t, 2), setUtility(p, t, { db: 40 }), renameChannel(p, t, "  "), setFaderDb(p, "nope", 0)]) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason.length).toBeGreaterThan(10);
    }
    const c = addModule(p, t, "comp");
    const q = ok(c);
    const id = c.ok ? c.id! : "";
    expect(setCurve(q, t, id, [{ in: -60, out: -60 }, { in: -20, out: -10 }, { in: 0, out: -20 }]).ok).toBe(false); // falling
    expect(setCurve(q, t, id, [{ in: -50, out: -50 }, { in: 0, out: 0 }]).ok).toBe(false); // anchor moved
    expect(setEqBands(q, t, id, []).ok).toBe(false); // not an EQ
  });

  it("the fader maps the bottom to off and keeps dB round trips", () => {
    expect(dbToGain(-80)).toBe(0);
    expect(gainToDb(dbToGain(-6))).toBeCloseTo(-6, 10);
    const { p, t } = strip();
    expect(ok(setFaderDb(ok(setFaderDb(p, t, -10)), t, 0)).tracks[0]!.gain).toBe(1);
  });

  it("bypass, remove, rename and remove strip are each one named step", () => {
    const { p, t } = strip();
    const h = new History(p);
    let id = "";
    h.apply("Add EQ", (q) => { const r = addModule(q, t, "eq"); id = r.ok ? r.id! : ""; return r; }, 0);
    expect(h.apply("Bypass · EQ", (q) => setModuleBypass(q, t, id, true), 0).ok).toBe(true);
    expect(h.apply("Remove · EQ", (q) => removeModule(q, t, id), 0).ok).toBe(true);
    expect(h.apply("Rename · Bass", (q) => renameChannel(q, t, "Bass"), 0).ok).toBe(true);
    expect(h.apply("Pan · Bass", (q) => setPan(q, t, -0.5), 0).ok).toBe(true);
    expect(h.apply("Remove strip · Bass", (q) => removeChannel(q, t), 0).ok).toBe(true);
    expect(h.project.tracks).toHaveLength(0);
    for (let i = 0; i < 5; i++) h.undo();
    expect(h.project.tracks[0]!.modules[0]!.bypass).toBe(false);
  });
});

describe("copying a tile's settings to another strip", () => {
  it("copies a module's settings into the same kind, or adds a copy; Utility and Pan copy their values", async () => {
    const { addChannel, addAux, addModule, setEqBands, setUtility, setPan, copyTile } = await import("./desk.ts");
    const { createProject } = await import("./model.ts");
    const step = (e: import("./model.ts").Edit) => {
      if (!e.ok) throw new Error(e.reason);
      return e;
    };
    let p = createProject(48_000);
    const a = step(addChannel(p));
    const b = step(addChannel(a.project));
    p = b.project;
    const eq = step(addModule(p, a.id!, "eq"));
    p = step(setEqBands(eq.project, a.id!, eq.id!, [{ kind: "peaking", freq: 1000, q: 1, gainDb: 3, on: true }])).project;
    // b has no EQ: a copy is added with the same bands.
    const c1 = step(copyTile(p, a.id!, { module: eq.id! }, b.id!));
    const bEq = c1.project.tracks[1]!.modules.find((m) => m.id === c1.id)!;
    expect(bEq.kind === "eq" && bEq.bands).toEqual([{ kind: "peaking", freq: 1000, q: 1, gainDb: 3, on: true }]);
    // Again: nothing to change, refused in words.
    expect(copyTile(c1.project, a.id!, { module: eq.id! }, b.id!)).toEqual({ ok: false, reason: "Channel 2's EQ already has these settings." });
    p = step(setUtility(c1.project, a.id!, { db: -4 })).project;
    p = step(setPan(p, a.id!, -0.5)).project;
    p = step(copyTile(p, a.id!, "utility", b.id!)).project;
    p = step(copyTile(p, a.id!, "pan", b.id!)).project;
    expect([p.tracks[1]!.utility.db, p.tracks[1]!.pan]).toEqual([-4, -0.5]);
    // An EQ goes on an aux too (owner's list, 2026-12-19).
    const x = step(addAux(p));
    expect(copyTile(x.project, a.id!, { module: eq.id! }, x.id!).ok).toBe(true);
    expect(copyTile(p, a.id!, "pan", a.id!)).toEqual({ ok: false, reason: "Drop it on another strip to copy it there." });
  });
});

import { setLanePoints as setPts, addFaderLane as addLane } from "./lanes.ts";
import { addTrack } from "./edits.ts";
describe("drawing on a lane", () => {
  it("replaces the active pass's points, sorted, as one step, and refuses out-of-range values", () => {
    let p = createProject(48_000);
    const t = addTrack(p, "Bass");
    p = t.ok ? t.project : p;
    const id = t.ok ? t.id! : "";
    const l = addLane(p, id);
    p = l.ok ? l.project : p;
    const lid = l.ok ? l.id! : "";
    const r = setPts(p, id, lid, [{ at: 96_000 as never, db: -6 }, { at: 0 as never, db: 0 }]);
    expect(r.ok).toBe(true);
    const lane = r.ok ? r.project.tracks[0]!.lanes[0]! : null;
    expect(lane?.passes[0]!.map((x) => x.at)).toEqual([0, 96_000]);
    expect(lane?.active).toBe(0);
    const bad = setPts(p, id, lid, [{ at: 0 as never, db: 40 }]);
    expect(bad.ok).toBe(false);
  });
});

describe("a new EQ point's shape (owner's notes, 2026-12-10)", () => {
  it("is a low shelf below 100 Hz, a high shelf above 5 kHz and a bell between", () => {
    expect([10, 40, 99, 99.9].map(newBandKind)).toEqual(["lowshelf", "lowshelf", "lowshelf", "lowshelf"]);
    expect([SHELF_LOW_HZ, 101, 1_000, SHELF_HIGH_HZ].map(newBandKind)).toEqual(["peaking", "peaking", "peaking", "peaking"]);
    expect([5_001, 8_000, 22_000].map(newBandKind)).toEqual(["highshelf", "highshelf", "highshelf"]);
  });
  it("starts a shelf without overshoot and a bell at Q 1", () => {
    expect(newBandQ("lowshelf")).toBe(0.71);
    expect(newBandQ("highshelf")).toBe(0.71);
    expect(newBandQ("peaking")).toBe(1);
  });
});
