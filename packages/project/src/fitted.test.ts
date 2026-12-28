// The fitted Smart-rider in the project (docs/spec/modules/smart-rider.md, "The fitted rider"): its
// settings, its flags on files, the file format and the migration into it.
import { describe, expect, it } from "vitest";
import {
  activeFlags, addFitFlag, addModule, addSource, addTrack, createProject, fitRefusal, fitShape, fittedOf, flagsFile, makeFlag, moveClips, packHundredths, parseProjectFile, placeClip, projectFile, removeFitFlag, samples, setFitDials, setFitNote, setFitStrip, unpackHundredths, useFittedRider,
  FIT_FEATURES, FIT_NEW, type Edit, type Project,
} from "./index.ts";

const RATE = 48_000;
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
function setup() {
  const s = addSource(createProject(RATE), { name: "Vox.wav", fingerprint: "f1", length: samples(4 * RATE), channels: 1 });
  let p = ok(addTrack(ok(s), "Vox"));
  const strip = p.tracks[0]!.id;
  p = ok(placeClip(p, strip, s.ok ? s.id! : "", samples(RATE)));
  p = ok(addModule(p, strip, "rider"));
  return { p, strip, id: fittedOf(p.tracks[0]!)!.id, clips: p.tracks[0]!.clips };
}
const text = (p: Project) => JSON.stringify(projectFile("x", 1, "", 0, p));
/** 800 frames with one dip of 8 dB from frame 200 to 219. */
const dips = () => Float32Array.from({ length: 800 }, (_, i) => (i >= 200 && i < 220 ? 8 : 0));
const fit = (p: Project) => fittedOf(p.tracks[0]!)!.fit;
const flagged = (kind: "remove" | "shallower" | "deeper" | "add", frame = 210) => {
  const s = setup();
  const shape = fitShape(dips(), FIT_NEW, s.clips, RATE);
  const f = makeFlag(s.p, s.clips, FIT_NEW, shape, new Int16Array(800 * FIT_FEATURES).fill(123), RATE + frame * 240, kind, 5);
  if (typeof f === "string") throw new Error(f);
  return { ...s, flag: f, p: ok(addFitFlag(s.p, s.strip, s.id, f)) };
};

describe("the fitted Smart-rider in the project", () => {
  it("a new Smart-rider opens as the page does, and its dials keep to the page's ranges", () => {
    const { p, strip, id } = setup();
    expect(fit(p)).toEqual({ strip: 0, depth: 1, threshold: 1, useFlags: true, flags: [], notes: [] });
    expect(fit(ok(setFitDials(p, strip, id, { depth: 1.6, threshold: 8 })))).toMatchObject({ depth: 1.6, threshold: 8 });
    for (const bad of [{ depth: 0.35 }, { depth: 0 }, { depth: 1.65 }, { threshold: 0 }, { threshold: 8.5 }, { depth: Number.NaN }]) expect(setFitDials(p, strip, id, bad).ok, JSON.stringify(bad)).toBe(false);
  });

  it("Depth multiplies, and a dip under Threshold goes", () => {
    const { clips } = setup();
    expect(fitShape(dips(), { ...FIT_NEW, depth: 0.5 }, clips, RATE)[210]).toBe(4);
    expect(fitShape(dips(), { ...FIT_NEW, depth: 0.5, threshold: 4.5 }, clips, RATE)[210]).toBe(0);
  });

  it("a flag sets its own frames whatever the dials say, moves with its file, and belongs to one chain", () => {
    const { p, strip, id, flag } = flagged("deeper");
    expect(Math.max(...fitShape(dips(), { ...fit(p), depth: 0.4 }, p.tracks[0]!.clips, RATE))).toBe(11);
    expect(Math.max(...fitShape(dips(), { ...fit(p), useFlags: false }, p.tracks[0]!.clips, RATE))).toBe(8);
    const moved = ok(moveClips(p, [p.tracks[0]!.clips[0]!.id], RATE, 0));
    expect(activeFlags(fit(moved), moved.tracks[0]!.clips)).toHaveLength(1);
    expect(Math.max(...fitShape(dips(), fit(moved), moved.tracks[0]!.clips, RATE))).toBe(11);
    expect(activeFlags(fit(ok(setFitStrip(p, strip, id, 1))), p.tracks[0]!.clips)).toEqual([]);
    expect(fit(ok(removeFitFlag(p, strip, id, flag.id))).flags).toEqual([]);
    expect(removeFitFlag(p, strip, id, "gone").ok).toBe(false);
  });

  it("says why a channel cannot be read", () => {
    const { clips } = setup();
    expect(fitRefusal([], RATE)).toContain("no audio yet");
    expect(fitRefusal([{ ...clips[0]!, length: samples(RATE - 1) }], RATE)).toContain("shorter than one second");
    expect(fitRefusal([{ ...clips[0]!, length: samples(601 * RATE) }], RATE)).toContain("longer than 10 minutes");
    expect(fitRefusal(clips, RATE)).toBeNull();
  });

  it("the file keeps settings, flags and notes to the bit, and refuses broken ones", () => {
    const { p, strip, id } = flagged("add", 400);
    const q = ok(setFitNote(ok(setFitDials(p, strip, id, { depth: 1.15 })), strip, id, p.pool[0]!.id, "sounds wrong at the end", 9));
    const back = parseProjectFile(text(q));
    if (!back.ok) throw new Error(back.reason);
    expect(back.value.project).toEqual(q);
    const broken = (change: (f: Record<string, unknown>) => void) => {
      const j = JSON.parse(text(q)) as { project: { tracks: { modules: { fit: Record<string, unknown> }[] }[] } };
      const f = (j.project ?? (j as unknown as typeof j.project)).tracks[0]!.modules[0]!.fit;
      change(f);
      return parseProjectFile(JSON.stringify(j)).ok;
    };
    expect(broken(() => undefined)).toBe(true);
    expect(broken((f) => { f.depth = 9; })).toBe(false);
    expect(broken((f) => { f.strip = 4; })).toBe(false);
    expect(broken((f) => { (f.flags as { dips: number[] }[])[0]!.dips = [99]; })).toBe(false);
  });

  it("a project of format 43 comes in as it was, and its older Smart-rider switches in one step", () => {
    const { p, strip, id } = setup();
    const was: Project = { ...p, tracks: p.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => (m.kind === "rider" ? (({ fit: _f, ...r }) => r)(m) : m)) })) };
    const old = parseProjectFile(text(was).replace('"format":44', '"format":43'));
    if (!old.ok) throw new Error(old.reason);
    expect(old.migrated).toEqual([43]);
    expect(old.value.project).toEqual(was);
    const now = ok(useFittedRider(old.value.project, strip, id));
    expect(fit(now)).toEqual(FIT_NEW);
    expect(useFittedRider(now, strip, id).ok).toBe(false);
  });

  it("features pack to the hundredth, and the flags go out in the page's form", () => {
    const v = Int16Array.from({ length: 134 }, (_, i) => (i * 977) % 60_000 - 30_000);
    expect(unpackHundredths(packHundredths(v))).toEqual(v);
    const { p } = flagged("remove");
    const j = JSON.parse(flagsFile(p, fit(p))) as Record<string, unknown>;
    const all = JSON.stringify(j);
    for (const k of ["rd_flags", "rd_notes", "\"pred\"", "\"tgt\"", "\"F\"", "\"kind\":\"remove\""]) expect(all).toContain(k);
  });
});
