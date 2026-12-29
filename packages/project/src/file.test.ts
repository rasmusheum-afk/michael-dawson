import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addSource, addTrack, placeClip } from "./edits.ts";
import { checkProjectName, historyFile, parseHistory, parseProject, parseProjectFile, projectFile, versionFileName, versionOf } from "./file.ts";
import { STRAIGHT_GRID } from "./grid.ts";
import { History } from "./history.ts";
import { createProject, PROJECT_FORMAT, type MetricsModule, type Project } from "./model.ts";
import { addModule, measureDetector, measureWindowMs, setCompTiming, setFaderDb } from "./desk.ts";

function sample(): Project {
  const s = addSource(createProject(48_000), { name: "Bass", fingerprint: "ab12", length: 192_000 as never, channels: 1 });
  if (!s.ok) throw new Error(s.reason);
  const t = addTrack(s.project, "Bass");
  if (!t.ok) throw new Error(t.reason);
  const c = placeClip(t.project, t.id!, s.id!, 0);
  if (!c.ok) throw new Error(c.reason);
  const f = setFaderDb(c.project, t.id!, -6);
  if (!f.ok) throw new Error(f.reason);
  return f.project;
}

/** The project with its Maximizers as version one's (a new Maximizer is the Maximizer artifact's):
 *  their artifact settings taken off, as a file from before format 36 holds them. */
function v1Max(p: Project): Project {
  if (!p.master) return p;
  const modules = p.master.modules.map((m) => {
    if (m.kind !== "maximizer" || !("loudness" in m)) return m;
    const { loudness: _l, ...rest } = m;
    void _l;
    return rest;
  });
  return { ...p, master: { ...p.master, modules } };
}

describe("project files", () => {
  it("round-trips a project exactly", () => {
    const p = sample();
    const text = JSON.stringify(projectFile("Song", 2, "intro", 1, p));
    const r = parseProjectFile(text);
    expect(r.ok && r.value.project).toEqual(p);
    expect(r.ok && r.migrated).toEqual([]);
  });

  it("refuses a Noise editor the window would refuse, and says why", () => {
    const p = sample();
    const noise = { id: "mx", kind: "noise", bypass: false, areas: [], reductionDb: -6, sensitivityDb: 0, smoothingMs: 150, linked: true, extend: 1, edgeMs: 40, edgeSt: 0.5 };
    const bad = { ...p, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, modules: [noise] } : t)) };
    const r = parseProjectFile(JSON.stringify(projectFile("Song", 2, "intro", 1, bad as never)));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/Reduction goes from 6 to 60 dB/);
    const area = { ...noise, reductionDb: 24, areas: [{ kind: "noise", from: 10, to: 5, low: 20, high: 200 }] };
    const bad2 = { ...p, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, modules: [area] } : t)) };
    expect(parseProjectFile(JSON.stringify(projectFile("Song", 2, "intro", 1, bad2 as never))).ok).toBe(false);
  });

  it("opens a format-1 project through its migration", () => {
    const r = parseProjectFile(readFileSync(new URL("../fixtures/format-1.json", import.meta.url), "utf8"));
    if (!r.ok) throw new Error(r.reason);
    expect(r.migrated).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(r.value.project.format).toBe(PROJECT_FORMAT);
    const t = r.value.project.tracks[0]!;
    expect(t.utility).toEqual({ db: 0, bypass: false });
    expect([t.modules, t.sends, t.lanes, r.value.project.auxes]).toEqual([[], [], [], []]);
    expect(t.clips[0]!.fadeOut).toBe(480);
    expect([t.clips[0]!.fadeInOffset, t.clips[0]!.fadeOutOffset]).toEqual([0, 0]);
    expect([t.family, r.value.project.pool[0]!.family, r.value.project.pool[0]!.origin, r.value.project.pool[0]!.synced]).toEqual([null, null, 0, false]);
    expect([r.value.project.grid, t.clips[0]!.joinNext, t.clips[0]!.magic, t.clips[0]!.effects]).toEqual([STRAIGHT_GRID, null, null, []]);
  });

  it("opens a format-4 project on the straight grid, with no ties and no magic crossfades", () => {
    const r1 = parseProjectFile(readFileSync(new URL("../fixtures/format-1.json", import.meta.url), "utf8"));
    if (!r1.ok) throw new Error(r1.reason);
    // The same project as format 4 wrote it: no grid, no ties, no magic.
    const four = JSON.parse(JSON.stringify(r1.value.project)) as Record<string, unknown> & { tracks: { clips: Record<string, unknown>[] }[] };
    delete four.grid;
    four.format = 4;
    for (const t of four.tracks) for (const c of t.clips) {
      delete c.joinNext;
      delete c.magic;
      delete c.effects;
    }
    const r = parseProject(four);
    if (!r.ok) throw new Error(r.reason);
    expect(r.migrated).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(r.value).toEqual(r1.value.project);
  });

  it("opens a format-5 project with no effects on clips, takes or sets", () => {
    const r1 = parseProjectFile(readFileSync(new URL("../fixtures/format-1.json", import.meta.url), "utf8"));
    if (!r1.ok) throw new Error(r1.reason);
    const five = JSON.parse(JSON.stringify(r1.value.project)) as Record<string, unknown> & { tracks: { clips: Record<string, unknown>[] }[] };
    five.format = 5;
    for (const t of five.tracks) for (const c of t.clips) delete c.effects;
    const r = parseProject(five);
    if (!r.ok) throw new Error(r.reason);
    expect(r.migrated).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(r.value).toEqual(r1.value.project);
  });

  it("refuses a newer format and a damaged file in plain words", () => {
    const p = { ...sample(), format: PROJECT_FORMAT + 1 };
    const r = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, p)));
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/newer version of the app/) });
    const bad = JSON.parse(JSON.stringify(projectFile("Song", 1, "", 1, sample())));
    bad.project.tracks[0].clips[0].start = 1.5;
    expect(parseProjectFile(JSON.stringify(bad))).toEqual({ ok: false, reason: "The project file is damaged: A clip's start is not a whole number. Nothing was opened." });
    expect(parseProjectFile("{").ok).toBe(false);
    expect(parseProjectFile(JSON.stringify({ kind: "other" }))).toEqual({ ok: false, reason: "That file is not a Michael Dawson project. Nothing was opened." });
  });

  it("names versions and reads the number back", () => {
    expect(versionFileName("Song A", 2, "shorter intro")).toBe("Song A — v2 (shorter intro).json");
    expect(versionFileName("Song A", 1, "")).toBe("Song A — v1.json");
    expect(versionFileName("Song A", 3, "a/b: c")).toBe("Song A — v3 (a b c).json");
    expect(versionOf("Song A", "Song A — v12 (x).json")).toBe(12);
    expect(versionOf("Song A", "Song A — v2.json")).toBe(2);
    expect(versionOf("Song A", "Song AB — v2.json")).toBeNull();
    expect(versionOf("Song A", ".autosave.json")).toBeNull();
    expect(checkProjectName(" ")).toBe("Give the project a name.");
    expect(checkProjectName("a/b")).not.toBeNull();
    expect(checkProjectName("Song A")).toBeNull();
  });

  it("keeps undo and redo across saving the history", () => {
    const h = new History(createProject(48_000));
    h.apply("Add channel", (p) => addTrack(p, "One"), 1);
    h.apply("Add channel", (p) => addTrack(p, "Two"), 2);
    h.undo();
    const text = JSON.stringify(historyFile(h));
    const r = parseHistory(text, h.project);
    if (!r.ok) throw new Error(r.reason);
    const g = r.value;
    expect(g.project.tracks.map((t) => t.name)).toEqual(["One"]);
    g.redo();
    expect(g.project.tracks.map((t) => t.name)).toEqual(["One", "Two"]);
    g.undo();
    g.undo();
    expect(g.project.tracks).toEqual([]);
    // New steps keep counting from where the saved history stopped.
    g.apply("Add channel", (p) => addTrack(p, "Three"), 3);
    expect(g.entries.at(-1)!.id).toBe("h3");
  });
});

describe("the history file", () => {
  it("is used only with the project it leads to", () => {
    const h = new History(createProject(48_000));
    h.apply("Add channel", (p) => addTrack(p, "One"), 1);
    const text = JSON.stringify(historyFile(h));
    const other = addTrack(h.project, "Two");
    if (!other.ok) throw new Error(other.reason);
    expect(parseHistory(text, other.project)).toEqual({ ok: false, reason: "The saved history belongs to another state of the project, so the project opened without it." });
  });
});

describe("format 11, the master strip", () => {
  it("keeps the master and its Maximizer through a save, and refuses one out of range", async () => {
    const { addMasterModule, setMaximizer, setMasterGainDb, createProject, parseProject } = await import("./index.ts");
    let p = createProject(48_000);
    const a = addMasterModule(p, "maximizer");
    if (!a.ok) throw new Error(a.reason);
    p = v1Max(a.project);
    const s = setMaximizer(p, a.id!, { pushDb: 6, timing: "slow" });
    if (!s.ok) throw new Error(s.reason);
    const g = setMasterGainDb(s.project, -3);
    if (!g.ok) throw new Error(g.reason);
    const back = parseProject(JSON.parse(JSON.stringify(g.project)));
    expect(back.ok && back.value).toEqual(g.project);
    expect(setMaximizer(g.project, a.id!, { ceilingDb: 2 })).toEqual({ ok: false, reason: "The ceiling must be from -12 to 0." });
    const bad = JSON.parse(JSON.stringify(g.project));
    bad.master.modules[0].pushDb = 99;
    expect(parseProject(bad).ok).toBe(false);
    // A format-10 file opens with no master.
    const old = { ...JSON.parse(JSON.stringify(createProject(48_000))), format: 10 };
    const o = parseProject(old);
    expect(o.ok && o.value.master).toBeUndefined();
    expect(o.ok && o.migrated).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
  });
});

describe("format 12, the Master EQ", () => {
  it("keeps the Master EQ's bands, paths and dynamics through a save, and refuses a bad band", async () => {
    const { addMasterModule, setMasterEqBands, createProject, parseProject } = await import("./index.ts");
    let p = createProject(48_000);
    const a = addMasterModule(p, "meq");
    if (!a.ok) throw new Error(a.reason);
    p = a.project;
    const s = setMasterEqBands(p, a.id!, [
      { kind: "peaking", freq: 2_000, q: 1.2, gainDb: -2, on: true, acts: "side", dynamic: { dir: "quieter", thresholdDb: -40, rangeDb: 3 } },
      { kind: "highpass", freq: 30, q: 0.71, gainDb: 0, on: true, acts: "both", dynamic: null },
    ]);
    if (!s.ok) throw new Error(s.reason);
    const back = parseProject(JSON.parse(JSON.stringify(s.project)));
    expect(back.ok && back.value).toEqual(s.project);
    const bad = JSON.parse(JSON.stringify(s.project));
    bad.master.modules[0].bands[0].acts = "left";
    expect(parseProject(bad).ok).toBe(false);
    const old = { ...JSON.parse(JSON.stringify(createProject(48_000))), format: 11 };
    const o = parseProject(old);
    expect(o.ok && o.migrated).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
  });
});

describe("format 13, Link per master module", () => {
  it("keeps each format's own settings with Link off, edits only the active one, and Link on keeps the active one's", async () => {
    const { addMasterModule, setMaximizer, setMasterLink, setFormat, masterModulesFor, createProject, parseProject } = await import("./index.ts");
    const ok = <T extends { ok: boolean }>(e: T): Extract<T, { ok: true }> => {
      if (!e.ok) throw new Error((e as unknown as { reason: string }).reason);
      return e as Extract<T, { ok: true }>;
    };
    let p = createProject(48_000);
    const a = ok(addMasterModule(p, "maximizer"));
    p = ok(setMasterLink(v1Max(a.project), a.id!, false)).project;
    p = ok(setMaximizer(p, a.id!, { pushDb: 6 })).project;
    const pushOf = (q: typeof p, f: "mono" | "stereo" | "binaural") => (masterModulesFor(q, f)[0] as { pushDb: number }).pushDb;
    expect([pushOf(p, "mono"), pushOf(p, "stereo"), pushOf(p, "binaural")]).toEqual([0, 6, 0]);
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(back.ok && back.value).toEqual(p);
    p = ok(setFormat(p, "mono")).project;
    p = ok(setMasterLink(p, a.id!, true)).project;
    expect([pushOf(p, "mono"), pushOf(p, "stereo"), pushOf(p, "binaural")]).toEqual([0, 0, 0]);
    expect(setMasterLink(p, a.id!, true)).toEqual({ ok: false, reason: "Link is already on." });
  });
});

describe("format 21: a set's Noise editor in timeline samples", () => {
  it("moves an older set's areas from source time by its first clip's offset", async () => {
    const { makeSet } = await import("./sets.ts").catch(() => import("./index.ts"));
    const { addEffect, setNoiseAreas } = await import("./desk.ts");
    let p = createProject(48_000);
    const s = addSource(p, { name: "V", fingerprint: "v", length: 96_000 as never, channels: 1 });
    p = s.ok ? s.project : p;
    const t = addTrack(p, "V");
    p = t.ok ? t.project : p;
    for (const at of [100_000, 148_000]) {
      const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", at, at - 100_000, 40_000);
      p = c.ok ? c.project : p;
    }
    const m = makeSet(p, p.tracks[0]!.clips.map((c) => c.id), 1);
    p = m.ok ? m.project : p;
    const e = addEffect(p, p.sets[0]!.id, "noise");
    p = e.ok ? e.project : p;
    const n = setNoiseAreas(p, p.sets[0]!.id, e.ok ? e.id! : "", [{ kind: "noise", from: 1_000 as never, to: 9_000 as never, low: 20, high: 20_000 }]);
    p = n.ok ? n.project : p;
    const old = JSON.parse(JSON.stringify(projectFile("Song", 1, "", 1, p)));
    old.project.format = 20;
    const r = parseProjectFile(JSON.stringify(old));
    if (!r.ok) throw new Error(r.reason);
    const area = (r.value.project.sets[0]!.effects[0] as unknown as { areas: { from: number; to: number }[] }).areas[0]!;
    expect([area.from, area.to]).toEqual([101_000, 109_000]);
    expect(r.migrated).toEqual([20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
  });
});

describe("format 22: the compressor's RMS and peak detectors", () => {
  it("keeps an RMS or peak measure through save and open, and refuses one it does not know", () => {
    let p = createProject(48_000);
    const t = addTrack(p, "Bus");
    p = t.ok ? t.project : p;
    const c = addModule(p, t.ok ? t.id! : "", "comp");
    p = c.ok ? c.project : p;
    // The curve compressor, as projects before format 27 made it (they keep it).
    p = { ...p, tracks: p.tracks.map((x) => ({ ...x, modules: x.modules.map((m) => ({ id: m.id, kind: "comp" as const, bypass: false, nodes: [{ in: -60, out: -60 }, { in: 0, out: 0 }], attackMs: 10, releaseMs: 100, outDb: 0, measure: "momentary" as const })) })) };
    const s = setCompTiming(p, p.tracks[0]!.id, c.ok ? c.id! : "", { measure: "peak-10" });
    p = s.ok ? s.project : p;
    const text = JSON.stringify(projectFile("Song", 1, "", 1, p));
    const r = parseProjectFile(text);
    if (!r.ok) throw new Error(r.reason);
    expect((r.value.project.tracks[0]!.modules[0] as { measure: string }).measure).toBe("peak-10");
    expect(measureWindowMs({ measure: "peak-10" })).toBe(10);
    expect(measureWindowMs({ measure: "rms-300" })).toBe(300);
    expect(measureDetector({ measure: "rms-50" })).toBe("rms");
    expect(measureDetector({ measure: "short-term" })).toBe("loudness");
    const bad = parseProjectFile(text.replace('"peak-10"', '"peak-7"'));
    expect(bad.ok).toBe(false);
  });
});

describe("format 25: auto-gain (owner's notes, 2026-12-10)", () => {
  it("is on for a new EQ, Compressor and FX try, kept through save and open, and off where an older project already had them", async () => {
    const { addEffect } = await import("./desk.ts");
    const { withHostAutoGain } = await import("./effects.ts");
    let p = createProject(48_000);
    const s = addSource(p, { name: "V", fingerprint: "v", length: 96_000 as never, channels: 1 });
    p = s.ok ? s.project : p;
    const t = addTrack(p, "V");
    p = t.ok ? t.project : p;
    const tid = t.ok ? t.id! : "";
    for (const at of [0, 48_000]) {
      const c = placeClip(p, tid, s.ok ? s.id! : "", at, 0, 40_000);
      p = c.ok ? c.project : p;
    }
    for (const kind of ["eq", "comp"] as const) {
      const m = addModule(p, tid, kind);
      p = m.ok ? m.project : p;
    }
    const e = addEffect(p, p.tracks[0]!.clips[0]!.id, "eq");
    p = e.ok ? e.project : p;
    const ag = (x: { tracks: Project["tracks"] }) => x.tracks[0]!.modules.filter((m) => m.kind === "eq" || m.kind === "comp").map((m) => (m as { autoGain?: boolean }).autoGain);
    expect(ag(p)).toEqual([true, true]);
    expect(p.tracks[0]!.clips.map((c) => c.autoGain)).toEqual([undefined, undefined]);
    // Off for the clip's try, and that is kept through save and open.
    const off = withHostAutoGain(p, p.tracks[0]!.clips[0]!.id, false);
    const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, off)));
    expect(back.ok && back.value.project).toEqual(off);
    // The same project saved before format 25 had no auto-gain anywhere: it opens sounding as it did.
    const old = JSON.parse(JSON.stringify(projectFile("Song", 1, "", 1, p)));
    old.project.format = 24;
    for (const m of old.project.tracks[0].modules) delete m.autoGain;
    const r = parseProjectFile(JSON.stringify(old));
    if (!r.ok) throw new Error(r.reason);
    expect(r.migrated).toEqual([24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(ag(r.value.project)).toEqual([undefined, undefined]);
    expect(r.value.project.tracks[0]!.clips.map((c) => c.autoGain)).toEqual([false, undefined]);
  });
});

describe("the Pitch guide (owner's notes, 2026-12-19): settings, Tune by ear, fine pitch and glides", () => {
  it("keeps the guide's settings and trims, refuses them out of range, and an older Pitch opens as a new guide", async () => {
    const { addEffect, setPitch, PITCH_DEFAULTS } = await import("./desk.ts");
    let p = createProject(48_000);
    const s = addSource(p, { name: "V", fingerprint: "v", length: 96_000 as never, channels: 1 });
    p = s.ok ? s.project : p;
    const t = addTrack(p, "V");
    p = t.ok ? t.project : p;
    const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0, 0, 90_000);
    p = c.ok ? c.project : p;
    const e = addEffect(p, c.ok ? c.id! : "", "pitch");
    p = e.ok ? e.project : p;
    const fresh = p.tracks[0]!.clips[0]!.effects[0]!;
    expect(fresh).toMatchObject({ kind: "pitch", ...PITCH_DEFAULTS, trims: [] });
    const q = setPitch(p, c.ok ? c.id! : "", e.ok ? e.id! : "", { mode: "wow", speed: 0.4, trims: [{ at: 4_800, key: 57, cents: -12 }] });
    if (!q.ok) throw new Error(q.reason);
    const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, q.project)));
    expect(back.ok && back.value.project).toEqual(q.project);
    const far = setPitch(p, c.ok ? c.id! : "", e.ok ? e.id! : "", { trims: [{ at: 4_800, key: 57, cents: 60 }] });
    expect(far.ok ? "" : far.reason).toBe("Tune by ear goes from −50 to +50 ¢.");
    const close = setPitch(p, c.ok ? c.id! : "", e.ok ? e.id! : "", { ignoreCents: 40, fullCents: 50 });
    expect(close.ok ? "" : close.reason).toBe("Full effect from stays at least 20 ¢ above Ignore gaps under.");
    // A Pitch saved before the guide (the pitch graph's curves) opens with the guide's defaults.
    const old = JSON.parse(JSON.stringify(projectFile("Song", 1, "", 1, p)));
    const m = old.project.tracks[0].clips[0].effects[0];
    for (const k of Object.keys(m)) if (!["id", "kind", "bypass"].includes(k)) delete m[k];
    Object.assign(m, { strength: 1, source: "curves", curves: [[{ at: 4_800, m: 57 }]], marks: [], grid: "tet", method: "harmonic", formant: 0 });
    const r = parseProjectFile(JSON.stringify(old));
    if (!r.ok) throw new Error(r.reason);
    expect(r.value.project.tracks[0]!.clips[0]!.effects[0]).toEqual({ id: fresh.id, kind: "pitch", bypass: false, ...PITCH_DEFAULTS, trims: [] });
  });

  it("keeps a melody's fine pitch and glides through save and open, and refuses a glide that leaves its notes", async () => {
    const { addMelodyLane, setMelodyNotes, newGlide } = await import("./musical.ts");
    let p = createProject(48_000);
    const a = { key: 60, start: 0, length: 24_000, fine: 20 };
    const b = { key: 62, start: 26_400, length: 24_000 };
    const l = addMelodyLane(p, "Lead", []);
    if (!l.ok) throw new Error(l.reason);
    p = l.project;
    const g = newGlide(a, b, 48_000);
    // Centred on the gap, 0.2 s wide, the guide's easing.
    expect(g).toEqual({ offset: -1_200 - 4_800, length: 9_600, x1: 0.45, y1: 0, x2: 0.55, y2: 1 });
    const q = setMelodyNotes(p, l.id!, [{ ...a, glide: g }, b]);
    if (!q.ok) throw new Error(q.reason);
    const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, q.project)));
    expect(back.ok && back.value.project).toEqual(q.project);
    const out = setMelodyNotes(p, l.id!, [{ ...a, glide: { ...g, length: 40_000 } }, b]);
    expect(out.ok ? "" : out.reason).toBe("A glide stays 20 ms inside the two notes it joins.");
    const same = setMelodyNotes(p, l.id!, [{ ...a, glide: g }, { ...b, key: 60, fine: 40 }]);
    expect(same.ok ? "" : same.reason).toBe("A glide joins notes at least half a semitone apart.");
    const fine = setMelodyNotes(p, l.id!, [{ ...a, fine: 70 }]);
    expect(fine.ok ? "" : fine.reason).toBe("Fine pitch goes from −50 to +50 cents. Past that, move the note a semitone.");
  });
});

describe("format 28: Smart-rider's Leveler after the loudness leveler artifact (owner's notes, 2026-12-10)", () => {
  it("gives a new Smart-rider the artifact's Leveler, keeps it through save and open, refuses its settings out of range, and an older one keeps the phrase Leveler", async () => {
    const { setRider, LEVELER_DEFAULTS } = await import("./rider.ts");
    let p = createProject(48_000);
    const t = addTrack(p, "Vox");
    p = t.ok ? t.project : p;
    const tid = t.ok ? t.id! : "";
    const r = addModule(p, tid, "rider");
    p = r.ok ? r.project : p;
    const rid = r.ok ? r.id! : "";
    // The artifact's five settings at its defaults, and Range at its ±18 dB.
    expect(LEVELER_DEFAULTS).toEqual({ deviation: 3, spacingMs: 10, tension: 1, lookaheadMs: 10, windowMs: 400 });
    // Revision 7 (owner's list, 2026-12-20): a new one is slower, with the same amount.
    expect(p.tracks[0]!.modules[0]).toMatchObject({ kind: "rider", rangeDb: 18, leveler: { ...LEVELER_DEFAULTS, spacingMs: 100, lookaheadMs: 100 } });
    const q = setRider(p, tid, rid, { leveler: { deviation: 6, spacingMs: 25, tension: 0.5, lookaheadMs: 30, windowMs: 200 } });
    if (!q.ok) throw new Error(q.reason);
    const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, q.project)));
    expect(back.ok && back.value.project).toEqual(q.project);
    const why = (l: Partial<typeof LEVELER_DEFAULTS>) => {
      const e = setRider(p, tid, rid, { leveler: { ...LEVELER_DEFAULTS, ...l } });
      return e.ok ? "" : e.reason;
    };
    expect(why({ deviation: 9 })).toBe("Leveling amount goes from ÷1.5 to ÷8.");
    expect(why({ spacingMs: 1 })).toBe("Curve point spacing goes from 2 to 200 ms, in whole milliseconds.");
    expect(why({ tension: 2 })).toBe("Curve smoothness goes from 0 to 1.5.");
    expect(why({ lookaheadMs: 10.5 })).toBe("Look-ahead goes from 0 to 200 ms, in whole milliseconds.");
    expect(why({ windowMs: 50 })).toBe("The loudness window goes from 100 to 400 ms, in whole milliseconds.");
    // A file that holds what the window would refuse is refused in the same words.
    const text = JSON.stringify(projectFile("Song", 1, "", 1, p));
    const bad = parseProjectFile(text.replace('"tension":1', '"tension":3'));
    expect(bad.ok ? "" : bad.reason).toContain("Curve smoothness goes from 0 to 1.5.");
    // A Smart-rider saved before format 28 opens as it was: no Leveler settings, the phrase Leveler.
    const old = JSON.parse(text);
    old.project.format = 27;
    const { leveler: _l, ...older } = old.project.tracks[0].modules[0];
    old.project.tracks[0].modules[0] = { ...older, rangeDb: 12 };
    const o = parseProjectFile(JSON.stringify(old));
    if (!o.ok) throw new Error(o.reason);
    expect(o.migrated).toEqual([27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    // (The fitted rider in it is revision 11's to `from44`, which sets its Leveler at 0.)
    expect(o.value.project.tracks[0]!.modules[0]).toEqual({ ...older, rangeDb: 12, fit: { ...older.fit, level: 0 } });
    expect(o.value.project.tracks[0]!.modules[0]).not.toHaveProperty("leveler");
  });

  it("refuses a lane whose points go back in time: playback reads every pass in time order", async () => {
    const { addFaderLane, setLanePoints } = await import("./lanes.ts");
    let p = createProject(48_000);
    const t = addTrack(p, "Vox");
    p = t.ok ? t.project : p;
    const tid = t.ok ? t.id! : "";
    const l = addFaderLane(p, tid);
    if (!l.ok) throw new Error(l.reason);
    const lane = l.project.tracks[0]!.lanes[0]!;
    const q = setLanePoints(l.project, tid, lane.id, [{ at: 2000 as never, db: -3 }, { at: 500 as never, db: 0 }, { at: 1000 as never, db: -6 }]);
    if (!q.ok) throw new Error(q.reason);
    const text = JSON.stringify(projectFile("Song", 1, "", 1, q.project));
    const back = parseProjectFile(text);
    expect(back.ok && back.value.project).toEqual(q.project);
    const o = JSON.parse(text);
    o.project.tracks[0].lanes[0].passes[0].reverse();
    const bad = parseProjectFile(JSON.stringify(o));
    expect(bad.ok ? "" : bad.reason).toContain("A lane's points go forward in time.");
  });
});

describe("format 27: the Compressor after the LUFS compressor and gate artifact (owner's notes, 2026-12-10)", () => {
  it("makes a new Compressor the artifact's, keeps it through save and open, and an older one keeps its curve", async () => {
    const { setCompLoom, setCurve, COMP_LOOM_DEFAULTS } = await import("./desk.ts");
    let p = createProject(48_000);
    const t = addTrack(p, "Vox");
    p = t.ok ? t.project : p;
    const tid = t.ok ? t.id! : "";
    const c = addModule(p, tid, "comp");
    p = c.ok ? c.project : p;
    const cid = c.ok ? c.id! : "";
    // The artifact's controls at its defaults; auto-gain on, as on every new Compressor.
    expect(p.tracks[0]!.modules[0]).toEqual({ id: cid, kind: "comp", bypass: false, design: "loom", ...COMP_LOOM_DEFAULTS, autoGain: true });
    expect(COMP_LOOM_DEFAULTS).toEqual({ threshold: -24, ratio: 3, knee: 8, kneeQ: 2, attackMs: 30, releaseMs: 250, lookaheadMs: 20, gate: { threshold: -50, range: 30, knee: 3, attackMs: 10, releaseMs: 300 }, windowMs: 200, detector: "loudness", mix: 1, makeupDb: 0 });
    const q = setCompLoom(p, tid, cid, { threshold: -30, gate: { range: 60 }, detector: "rms", windowMs: 10 });
    if (!q.ok) throw new Error(q.reason);
    expect(q.project.tracks[0]!.modules[0]).toMatchObject({ threshold: -30, gate: { threshold: -50, range: 60, knee: 3 }, detector: "rms", windowMs: 10 });
    const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, q.project)));
    expect(back.ok && back.value.project).toEqual(q.project);
    // It has no curve of points to draw.
    const curve = setCurve(p, tid, cid, [{ in: -60, out: -60 }, { in: 0, out: -10 }]);
    expect(curve.ok ? "" : curve.reason).toContain("threshold, ratio and knee");
    // A curve compressor saved before format 27 opens as it was, and keeps its curve.
    const older = { id: cid, kind: "comp", bypass: false, nodes: [{ in: -60, out: -60 }, { in: -20, out: -20 }, { in: 0, out: -10 }], attackMs: 10, releaseMs: 100, outDb: 0, measure: "momentary", autoGain: true };
    const old = JSON.parse(JSON.stringify(projectFile("Song", 1, "", 1, p)));
    old.project.format = 26;
    old.project.tracks[0].modules[0] = older;
    const r = parseProjectFile(JSON.stringify(old));
    if (!r.ok) throw new Error(r.reason);
    expect(r.migrated).toEqual([26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(r.value.project.tracks[0]!.modules[0]).toEqual(older);
    const no = setCompLoom(r.value.project, tid, cid, { threshold: -30 });
    expect(no.ok ? "" : no.reason).toContain("older curve");
  });

  it("refuses settings outside the artifact's ranges in words, and a new detector keeps the window in its range", async () => {
    const { setCompLoom } = await import("./desk.ts");
    let p = createProject(48_000);
    const t = addTrack(p, "Vox");
    p = t.ok ? t.project : p;
    const tid = t.ok ? t.id! : "";
    const c = addModule(p, tid, "comp");
    p = c.ok ? c.project : p;
    const cid = c.ok ? c.id! : "";
    const why = (patch: Parameters<typeof setCompLoom>[3]) => {
      const e = setCompLoom(p, tid, cid, patch);
      return e.ok ? "" : e.reason;
    };
    expect(why({ threshold: -61 })).toBe("The threshold goes from −60 to 0.");
    expect(why({ ratio: 21 })).toBe("The ratio goes from 1:1 to 20:1.");
    expect(why({ lookaheadMs: 2.5 })).toBe("Lookahead goes from 0 to 100 ms, in whole milliseconds.");
    expect(why({ gate: { releaseMs: 1 } })).toBe("The gate closes in 5 to 2000 ms.");
    expect(why({ windowMs: 30 })).toBe("The measuring window goes from 50 to 400 ms, in whole milliseconds.");
    expect(why({ mix: 1.2 })).toBe("Dry/wet goes from 0 to 100%.");
    // The Master Compressor reads loudness only (docs/spec/gaps.md).
    const { addMasterModule } = await import("./master.ts");
    const mc = addMasterModule(p, "comp");
    if (!mc.ok) throw new Error(mc.reason);
    const master = setCompLoom(mc.project, "master", mc.id!, { detector: "rms" });
    expect(master.ok ? "" : master.reason).toBe("The Master Compressor reads loudness only: RMS and peak are for channels and group buses.");
    expect(setCompLoom(mc.project, "master", mc.id!, { threshold: -30 }).ok).toBe(true);
    // Nor has it auto gain-match: its whole-song measure is of what comes before the master.
    // A master Compressor that has it (switched on before) can still switch it off.
    const { setModuleAutoGain, MASTER_AUTO_GAIN_WHY } = await import("./desk.ts");
    const ag = setModuleAutoGain(mc.project, "master", mc.id!, true);
    expect(ag.ok ? "" : ag.reason).toBe(MASTER_AUTO_GAIN_WHY);
    const had = { ...mc.project, master: { ...mc.project.master!, modules: mc.project.master!.modules.map((m) => (m.id === mc.id ? { ...m, autoGain: true } : m)) } };
    const off = setModuleAutoGain(had, "master", mc.id!, false);
    expect(off.ok && off.project.master!.modules.find((m) => m.id === mc.id)).not.toHaveProperty("autoGain");
    expect(setModuleAutoGain(p, tid, cid, false).ok).toBe(true);
    // RMS and peak read from 1 ms; back on loudness, the window rounds to the artifact's 50 ms steps.
    const rms = setCompLoom(p, tid, cid, { detector: "peak", windowMs: 5 });
    if (!rms.ok) throw new Error(rms.reason);
    const loud = setCompLoom(rms.project, tid, cid, { detector: "loudness" });
    expect(loud.ok && loud.project.tracks[0]!.modules[0]).toMatchObject({ detector: "loudness", windowMs: 50 });
    // A file with a setting out of range, or a design it does not know, is refused in words.
    const text = JSON.stringify(projectFile("Song", 1, "", 1, p));
    const bad = parseProjectFile(text.replace('"ratio":3', '"ratio":30'));
    expect(bad.ok ? "" : bad.reason).toContain("The ratio goes from 1:1 to 20:1.");
    expect(parseProjectFile(text.replace('"design":"loom"', '"design":"tube"')).ok).toBe(false);
  });
});

describe("format 31: the EQ after the Graph EQ artifact (owner's notes, 2026-12-10)", () => {
  it("keeps a cut's slope, a dynamic point's settings and the two settings through save and open, and refuses in words what the artifact cannot hold", async () => {
    const { setEqBands, switchEqSetting, presetPoints, EQ_PRESETS, EQ_DYN_DEFAULT, qOfOctaves } = await import("./desk.ts");
    let p = createProject(48_000);
    const t = addTrack(p, "Vox");
    p = t.ok ? t.project : p;
    const tid = t.ok ? t.id! : "";
    const e = addModule(p, tid, "eq");
    p = e.ok ? e.project : p;
    const eid = e.ok ? e.id! : "";
    const bands = [
      { kind: "highpass" as const, freq: 32, q: 0.71, gainDb: 0, on: true, slope: 24 as const },
      { kind: "peaking" as const, freq: 3_300, q: qOfOctaves(0.6), gainDb: 0, on: true, dynamic: { ...EQ_DYN_DEFAULT, rangeDb: -6, ratio: 4, detect: "rms" as const, listenHz: 5_000 } },
      { kind: "highpass" as const, freq: 100, q: 0.71, gainDb: 0, on: true, slope: 48 as const, place: "side" as const },
    ];
    const q = setEqBands(p, tid, eid, bands);
    if (!q.ok) throw new Error(q.reason);
    // B starts as a copy of A; a change on B leaves A as it was; X back to A plays A's points.
    const b = switchEqSetting(q.project, tid, eid);
    if (!b.ok) throw new Error(b.reason);
    const onB = setEqBands(b.project, tid, eid, presetPoints(EQ_PRESETS.find((x) => x.id === "warmer")!));
    if (!onB.ok) throw new Error(onB.reason);
    const m = onB.project.tracks[0]!.modules[0]!;
    expect(m).toMatchObject({ kind: "eq", setting: "B", other: bands });
    for (const proj of [q.project, onB.project]) {
      const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, proj)));
      expect(back.ok && back.value.project).toEqual(proj);
      expect(back.ok && back.migrated).toEqual([]);
    }
    const a = switchEqSetting(onB.project, tid, eid);
    expect(a.ok && a.project.tracks[0]!.modules[0]).toEqual({ ...q.project.tracks[0]!.modules[0]!, other: (m as { bands: unknown }).bands });
    // In words, nothing changed.
    const why = (x: object) => {
      const r = setEqBands(q.project, tid, eid, [{ ...bands[1]!, ...x }]);
      return r.ok ? "" : r.reason;
    };
    expect(why({ slope: 24 })).toBe("Only a low or high cut has a slope.");
    expect(why({ dynamic: { ...bands[1]!.dynamic, ratio: 1 } })).toBe("A ratio goes from 1.5:1 to 20:1.");
    expect(why({ dynamic: { ...bands[1]!.dynamic, releaseMs: 2 } })).toBe("Release goes from 5 to 2000 ms.");
    expect(why({ dynamic: { ...bands[1]!.dynamic, detect: "loudness" } })).toBe("A dynamic point detects peak or RMS.");
    expect(why({ gainDb: 24.5 })).toBe("A band's gain goes from −24 to +24 dB.");
    const text = JSON.stringify(projectFile("Song", 1, "", 1, q.project));
    const bad = parseProjectFile(text.replace('"slope":48', '"slope":36'));
    expect(bad.ok ? "" : bad.reason).toContain("A cut's slope is 12, 24 or 48 dB per octave.");
    const lone = parseProjectFile(text.replace('"bypass":false,"bands"', '"bypass":false,"setting":"B","bands"'));
    expect(lone.ok ? "" : lone.reason).toContain("An EQ on setting B keeps setting A beside it.");
    // A file from format 30 opens as it was: its cuts keep their own Q, its dynamic points the
    // older switch.
    const older = [{ kind: "highpass", freq: 80, q: 0.9, gainDb: 0, on: true }, { kind: "peaking", freq: 700, q: 1, gainDb: 3, on: true, place: "mid", dynamic: { dir: "louder", thresholdDb: -30, rangeDb: -6 } }];
    const old = JSON.parse(text);
    old.project.format = 30;
    old.project.tracks[0].modules[0].bands = older;
    const r = parseProjectFile(JSON.stringify(old));
    if (!r.ok) throw new Error(r.reason);
    expect(r.migrated).toEqual([30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(r.value.project.tracks[0]!.modules[0]).toMatchObject({ kind: "eq", bands: older });
  });
});

describe("format 35: the Master EQ after the Master EQ artifact (owner's notes, 2026-12-10)", () => {
  it("makes a new Master EQ the artifact's, keeps its settings and cut slopes through save and open, refuses in words what it cannot hold, and an older one keeps version one's sound", async () => {
    const { addMasterModule, setMasterEq, setMasterEqBands, useLinearMasterEq, meqPreset, MEQ_LINEAR_DEFAULT } = await import("./master.ts");
    let p = createProject(48_000);
    const a = addMasterModule(p, "meq");
    if (!a.ok) throw new Error(a.reason);
    p = a.project;
    const id = a.id!;
    expect(p.master!.modules[0]).toEqual({ id, kind: "meq", bypass: false, bands: [], linear: MEQ_LINEAR_DEFAULT });
    expect(MEQ_LINEAR_DEFAULT).toEqual({ proc: "lr", amount: 1, match: true, outDb: 0 });
    // The artifact's "Wider and airier (Mid/Side)" plus its settings, in one step.
    const wide = meqPreset("wide", -30);
    const s = setMasterEq(p, id, { bands: wide.bands, linear: { ...wide.linear, amount: 1.5, match: false, outDb: -2.5 } });
    if (!s.ok) throw new Error(s.reason);
    expect(s.project.version).toBe(p.version + 1);
    expect(s.project.master!.modules[0]).toMatchObject({ linear: { proc: "ms", amount: 1.5, match: false, outDb: -2.5 } });
    expect((s.project.master!.modules[0] as { bands: readonly { slope?: number; acts: string }[] }).bands.map((b) => [b.slope, b.acts])).toEqual([[12, "side"], [undefined, "side"], [undefined, "side"], [undefined, "mid"]]);
    const text = JSON.stringify(projectFile("Song", 1, "", 1, s.project));
    const back = parseProjectFile(text);
    expect(back.ok && back.value.project).toEqual(s.project);
    expect(back.ok && back.migrated).toEqual([]);
    // In words, and nothing changes.
    const why = (patch: Parameters<typeof setMasterEq>[2]) => {
      const r = setMasterEq(s.project, id, patch);
      return r.ok ? "" : r.reason;
    };
    const bell = { kind: "peaking" as const, freq: 1_000, q: 1, gainDb: 3, on: true, acts: "both" as const, dynamic: null };
    expect(why({ linear: { amount: 2.5 } })).toBe("Amount goes from 0 to 200%.");
    expect(why({ linear: { outDb: 12.5 } })).toBe("Output goes from −12 to +12 dB.");
    expect(why({ bands: [{ ...bell, freq: 21_000 }] })).toBe("A band's frequency goes from 20 Hz to 20 kHz.");
    expect(why({ bands: [{ ...bell, gainDb: 18.5 }] })).toBe("A band's gain goes from −18 to +18 dB.");
    expect(why({ bands: [{ ...bell, q: 0.1 }] })).toBe("A band's width (Q) goes from 0.2 to 18.");
    expect(why({ bands: [{ ...bell, slope: 24 }] })).toBe("Only a low or high cut has a slope.");
    expect(why({ bands: [{ ...bell, dynamic: { dir: "louder", thresholdDb: -101, rangeDb: -6 } }] })).toBe("A threshold goes from −100 to 0 dB.");
    expect(why({ bands: [{ ...bell, kind: "highpass", gainDb: 0, dynamic: { dir: "louder", thresholdDb: -30, rangeDb: -6 } }] })).toBe("A cut has no gain to move, so it stays static.");
    const bad = parseProjectFile(text.replace('"proc":"ms"', '"proc":"xy"'));
    expect(bad.ok ? "" : bad.reason).toContain("How the Master EQ processes");
    const loud = parseProjectFile(text.replace('"amount":1.5', '"amount":3'));
    expect(loud.ok ? "" : loud.reason).toContain("Amount goes from 0 to 200%.");
    // A file from format 34 opens as it was: its Master EQ keeps version one's filters and limits.
    const older = { kind: "peaking", freq: 2_000, q: 0.1, gainDb: -2, on: true, acts: "side", dynamic: { dir: "quieter", thresholdDb: -90, rangeDb: 3 } };
    const old = JSON.parse(text);
    old.project.format = 34;
    delete old.project.master.modules[0].linear;
    old.project.master.modules[0].bands = [older];
    const r = parseProjectFile(JSON.stringify(old));
    if (!r.ok) throw new Error(r.reason);
    expect(r.migrated).toEqual([34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(r.value.project.master!.modules[0]).toEqual({ id, kind: "meq", bypass: false, bands: [older] });
    const v1 = r.value.project;
    const refused = setMasterEq(v1, id, { linear: { amount: 0.5 } });
    expect(refused.ok ? "" : refused.reason).toBe("This Master EQ is from before the Master EQ artifact: switch it to the linear-phase EQ first.");
    expect(setMasterEqBands(v1, id, [{ ...bell, kind: "highpass", gainDb: 0, slope: 24 }]).ok).toBe(false);
    // Switching it over is one step: the artifact's defaults, each band inside the artifact's ranges.
    const u = useLinearMasterEq(v1, id);
    if (!u.ok) throw new Error(u.reason);
    expect(u.project.version).toBe(v1.version + 1);
    expect(u.project.master!.modules[0]).toEqual({ id, kind: "meq", bypass: false, bands: [{ ...older, q: 0.2 }], linear: MEQ_LINEAR_DEFAULT });
    const again = useLinearMasterEq(u.project, id);
    expect(again.ok ? "" : again.reason).toBe("This Master EQ is already the linear-phase EQ.");
  });
});

describe("format 36: the Maximizer after the Maximizer artifact (owner's notes, 2026-12-10)", () => {
  it("switches an older Maximizer over in one step, keeps the artifact's settings through save and open, keeps their order the way the artifact does, refuses in words what it cannot hold, and an older one keeps version one", async () => {
    const { addMasterModule, setMaximizer, setMaximizerLoudness, useLoudnessMaximizer, MAX_LOUDNESS_DEFAULT, MAXIMIZER_DEFAULTS } = await import("./master.ts");
    const ok = (e: { ok: true; project: Project } | { ok: false; reason: string }): Project => {
      if (!e.ok) throw new Error(e.reason);
      return e.project;
    };
    const a = addMasterModule(createProject(48_000), "maximizer");
    if (!a.ok) throw new Error(a.reason);
    const id = a.id!;
    // A new Maximizer is the artifact's, from its starting settings.
    expect(a.project.master!.modules[0]).toEqual({ ...MAXIMIZER_DEFAULTS, id, loudness: MAX_LOUDNESS_DEFAULT });
    const older = v1Max(a.project);
    // The artifact's newSet.
    expect(MAX_LOUDNESS_DEFAULT).toEqual({ feel: "natural", lift: { on: true, amt: 0.5, thr: -26, floor: -42 }, squeeze: { on: true, amt: 0.5, thr: -20 }, limit: { on: true, mode: "target", push: 6, target: -14, ceil: -1, soft: 0.4 } });
    const u = ok(useLoudnessMaximizer(older, id));
    expect(u.version).toBe(older.version + 1);
    expect(u.master!.modules[0]).toEqual({ ...MAXIMIZER_DEFAULTS, id, loudness: MAX_LOUDNESS_DEFAULT });
    const again = useLoudnessMaximizer(u, id);
    expect(again.ok ? "" : again.reason).toBe("This Maximizer is already the artifact's Maximizer.");
    const v1 = setMaximizer(u, id, { pushDb: 3 });
    expect(v1.ok ? "" : v1.reason).toBe("This Maximizer is the Maximizer artifact's: its settings are Feel, Lift, Squeeze and the limiter.");
    const loud = (p: Project) => (p.master!.modules[0] as { loudness: typeof MAX_LOUDNESS_DEFAULT }).loudness;
    const why = (p: Project, patch: Parameters<typeof setMaximizerLoudness>[2], who: Parameters<typeof setMaximizerLoudness>[3]) => {
      const r = setMaximizerLoudness(p, id, patch, who);
      return r.ok ? "" : r.reason;
    };
    // The artifact's fixSet: the stage that moves stops; a Lift threshold that moves down takes the
    // floor with it; thresholds in whole LUFS, the ceiling in tenths.
    expect(why(u, { squeeze: { thr: -24 } }, "squeeze")).toBe("Squeeze's threshold stays at least 6 dB over Lift's.");
    expect(why(u, { lift: { thr: -18 } }, "lift")).toBe("Lift's threshold stays at least 6 dB under Squeeze's.");
    expect(loud(ok(setMaximizerLoudness(u, id, { squeeze: { thr: -9.6 } }, "squeeze"))).squeeze.thr).toBe(-10);
    expect(loud(ok(setMaximizerLoudness(u, id, { lift: { thr: -40.4 } }, "lift"))).lift).toEqual({ on: true, amt: 0.5, thr: -40, floor: -52 });
    const f = ok(setMaximizerLoudness(u, id, { lift: { floor: -30 } }, "lift"));
    expect(loud(f).lift.floor).toBe(-38);
    expect(why(f, { lift: { floor: -31 } }, "lift")).toBe("The floor stays at least 12 dB under Lift's threshold.");
    expect(loud(ok(setMaximizerLoudness(u, id, { limit: { ceil: -0.34 } }, "limit"))).limit.ceil).toBe(-0.3);
    expect(why(u, { feel: "natural" }, "lift")).toBe("The Maximizer already has that setting.");
    // Out of range: refused in words, nothing changes.
    expect(why(u, { limit: { target: -3 } }, "limit")).toBe("The target goes from −30 to −4 LUFS.");
    expect(why(u, { limit: { ceil: 0 } }, "limit")).toBe("The ceiling goes from −6 to −0.1 dBTP.");
    expect(why(u, { limit: { push: 24.5 } }, "limit")).toBe("Push goes from −12 to +24 dB.");
    expect(why(u, { lift: { thr: -61 } }, "lift")).toBe("Lift's threshold goes from −60 to −14 LUFS.");
    expect(why(u, { lift: { floor: -73 } }, "lift")).toBe("The floor goes from −72 to −26 LUFS.");
    expect(why(u, { squeeze: { amt: 1.2 } }, "squeeze")).toBe("Squeeze's amount goes from 0 to 100%.");
    expect(why(u, { limit: { soft: Number.NaN } }, "limit")).toBe("Softness goes from 0 to 100%.");
    // Many settings at once are one step, and they come back from a file as they were.
    const s = ok(setMaximizerLoudness(u, id, { feel: "tight", lift: { on: false, amt: 0.7 }, squeeze: { thr: -12 }, limit: { mode: "push", push: -2.5, soft: 0.1 } }, "squeeze"));
    expect(s.version).toBe(u.version + 1);
    expect(loud(s)).toEqual({ feel: "tight", lift: { on: false, amt: 0.7, thr: -26, floor: -42 }, squeeze: { on: true, amt: 0.5, thr: -12 }, limit: { on: true, mode: "push", push: -2.5, target: -14, ceil: -1, soft: 0.1 } });
    const text = JSON.stringify(projectFile("Song", 1, "", 1, s));
    const back = parseProjectFile(text);
    expect(back.ok && back.value.project).toEqual(s);
    expect(back.ok && back.migrated).toEqual([]);
    const bad = (from: string, to: string) => {
      const r = parseProjectFile(text.replace(from, to));
      return r.ok ? "" : r.reason;
    };
    expect(bad('"mode":"push"', '"mode":"loud"')).toContain("The limiter's mode");
    expect(bad('"thr":-12', '"thr":-22')).toContain("Squeeze's threshold stays at least 6 dB over Lift's.");
    expect(bad('"floor":-42', '"floor":-20')).toContain("The floor goes from −72 to −26 LUFS.");
    expect(bad('"thr":-26', '"thr":-26.5')).toContain("The thresholds and the floor are whole numbers of LUFS.");
    expect(bad('"ceil":-1', '"ceil":-1.05')).toContain("The ceiling goes in tenths of a dB.");
    // A file from format 35 opens as it was: its Maximizer keeps version one.
    const old = JSON.parse(JSON.stringify(projectFile("Song", 1, "", 1, older)));
    old.project.format = 35;
    const r = parseProjectFile(JSON.stringify(old));
    if (!r.ok) throw new Error(r.reason);
    expect(r.migrated).toEqual([35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(r.value.project.master!.modules[0]).toEqual({ ...MAXIMIZER_DEFAULTS, id });
    const v = setMaximizerLoudness(r.value.project, id, { feel: "slow" }, "lift");
    expect(v.ok ? "" : v.reason).toBe("This Maximizer is from before the Maximizer artifact: switch it to the artifact's Maximizer first.");
  });

  it("takes the artifact's presets: All stages off keeps the rest; Clean, Glue and Loud read their thresholds from where the mix sits, then fixSet as for Lift", async () => {
    const { maxPreset, MAX_PRESETS, MAX_LOUDNESS_DEFAULT } = await import("./master.ts");
    expect(MAX_PRESETS.map(([k, n]) => `${k} ${n}`)).toEqual(["off All stages off", "clean Clean", "glue Glue", "loud Loud"]);
    // A mix whose level (Natural) runs evenly from −40 LUFS at its quietest to −10 at its loudest.
    const q = (p: number) => -40 + 30 * p;
    expect(maxPreset("off", MAX_LOUDNESS_DEFAULT, q)).toEqual({ ...MAX_LOUDNESS_DEFAULT, lift: { ...MAX_LOUDNESS_DEFAULT.lift, on: false }, squeeze: { ...MAX_LOUDNESS_DEFAULT.squeeze, on: false }, limit: { ...MAX_LOUDNESS_DEFAULT.limit, on: false } });
    // The floor 3 dB under the quietest 3 % (−39), then 12 dB under Lift's threshold.
    expect(maxPreset("clean", MAX_LOUDNESS_DEFAULT, q)).toEqual({ feel: "natural", lift: { on: true, amt: 0.3, thr: -31, floor: -43 }, squeeze: { on: true, amt: 0.25, thr: -16 }, limit: { on: true, mode: "target", push: 6, target: -16, ceil: -1, soft: 0.6 } });
    expect(maxPreset("glue", MAX_LOUDNESS_DEFAULT, q)).toEqual({ feel: "natural", lift: { on: true, amt: 0.5, thr: -28, floor: -42 }, squeeze: { on: true, amt: 0.5, thr: -19 }, limit: { on: true, mode: "target", push: 8, target: -14, ceil: -1, soft: 0.5 } });
    // Loud's Lift threshold (the median, −25) stops 6 dB under Squeeze's (−21).
    expect(maxPreset("loud", MAX_LOUDNESS_DEFAULT, q)).toEqual({ feel: "tight", lift: { on: true, amt: 0.7, thr: -27, floor: -42 }, squeeze: { on: true, amt: 0.7, thr: -21 }, limit: { on: true, mode: "target", push: 12, target: -10, ceil: -1, soft: 0.3 } });
    // A very quiet mix: its thresholds and floor come back inside the artifact's ranges.
    expect(maxPreset("glue", MAX_LOUDNESS_DEFAULT, (p) => -90 + 10 * p).lift).toEqual({ on: true, amt: 0.5, thr: -60, floor: -72 });
  });
});

describe("format 37: Master Metrics after the Master Metrics artifact (owner's notes, 2026-12-10)", () => {
  it("keeps the vocal feed (a channel or a group bus) through save and open, refuses in words what it cannot hold, and an older Metrics reads the estimate", async () => {
    const { addMasterModule, setMetricsVocal, metricsVocalOf } = await import("./master.ts");
    const { addGroup, removeChannel } = await import("./desk.ts");
    const ok = (e: { ok: true; project: Project } | { ok: false; reason: string }): Project => {
      if (!e.ok) throw new Error(e.reason);
      return e.project;
    };
    const why = (e: { ok: true } | { ok: false; reason: string }) => (e.ok ? "" : e.reason);
    const base = sample();
    const voc = base.tracks[0]!.id;
    const a = addMasterModule(base, "metrics");
    if (!a.ok) throw new Error(a.reason);
    const id = a.id!;
    const g = addGroup(a.project);
    if (!g.ok) throw new Error(g.reason);
    const gid = g.id!;
    const met = (p: Project) => p.master!.modules.find((m) => m.id === id) as MetricsModule;
    // A new Metrics reads the estimate.
    expect(met(g.project)).toEqual({ id, kind: "metrics", bypass: false });
    expect(metricsVocalOf(g.project, met(g.project))).toBe(null);
    // A channel as the feed is one step; it comes back from a file as it was.
    const v = ok(setMetricsVocal(g.project, id, voc));
    expect(v.version).toBe(g.project.version + 1);
    expect(met(v)).toEqual({ id, kind: "metrics", bypass: false, vocal: voc });
    expect(metricsVocalOf(v, met(v))).toBe(voc);
    const text = JSON.stringify(projectFile("Song", 1, "", 1, v));
    const back = parseProjectFile(text);
    expect(back.ok && back.value.project).toEqual(v);
    expect(back.ok && back.migrated).toEqual([]);
    const bad = parseProjectFile(text.replace(`"vocal":"${voc}"`, '"vocal":7'));
    expect(bad.ok ? "" : bad.reason).toContain("Master Metrics' vocal feed");
    // A group bus too; back to the estimate takes the field off.
    const vg = ok(setMetricsVocal(v, id, gid));
    expect(met(vg).vocal).toBe(gid);
    const e = ok(setMetricsVocal(vg, id, null));
    expect(met(e)).toEqual({ id, kind: "metrics", bypass: false });
    // Refused in words, nothing changes.
    expect(why(setMetricsVocal(v, id, voc))).toBe("Master Metrics already reads that strip.");
    expect(why(setMetricsVocal(e, id, null))).toBe("Master Metrics already reads the estimate.");
    expect(why(setMetricsVocal(v, id, "nope"))).toBe("That strip is no longer in the project, so it cannot feed Master Metrics.");
    expect(why(setMetricsVocal(v, "gone", voc))).toBe("That Master Metrics is no longer on the master.");
    // A strip taken away leaves the field, which then reads as the estimate (undo brings it back).
    const r = ok(removeChannel(v, voc));
    expect(met(r).vocal).toBe(voc);
    expect(metricsVocalOf(r, met(r))).toBe(null);
    // A file from format 36 opens as it was: its Metrics has no feed and reads the estimate.
    const old = JSON.parse(JSON.stringify(projectFile("Song", 1, "", 1, g.project)));
    old.project.format = 36;
    const o = parseProjectFile(JSON.stringify(old));
    if (!o.ok) throw new Error(o.reason);
    expect(o.migrated).toEqual([36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(o.value.project).toEqual({ ...g.project, format: PROJECT_FORMAT });
    expect(met(o.value.project)).toEqual({ id, kind: "metrics", bypass: false });
  });
});
