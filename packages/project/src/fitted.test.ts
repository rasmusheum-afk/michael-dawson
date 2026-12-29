// The fitted Smart-rider in the project (docs/spec/modules/smart-rider.md, "The fitted rider"): its
// three dials, the gain curve set by hand, the file format and the migrations into it.
import { describe, expect, it } from "vitest";
import {
  addModule, addSource, addTrack, createProject, cutClip, fitPoints, fitRefusal, fitShape, fitStretches, fittedOf, freeFitPoints, heardClips, moveClips, parseProjectFile, placeClip, projectFile, samples, setFitDials, setFitPoints, useFittedRider,
  FIT_NEW, SMART_DEFAULTS, type Edit, type Project,
} from "./index.ts";

const RATE = 48_000;
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
/** A clip of 4 s that starts at 1 s of the song. */
function setup() {
  const s = addSource(createProject(RATE), { name: "Vox.wav", fingerprint: "f1", length: samples(4 * RATE), channels: 1 });
  let p = ok(addTrack(ok(s), "Vox"));
  const strip = p.tracks[0]!.id;
  const source = s.ok ? s.id! : "";
  p = ok(placeClip(p, strip, source, samples(RATE)));
  p = ok(addModule(p, strip, "rider"));
  return { p, strip, source, id: fittedOf(p.tracks[0]!)!.id, clips: p.tracks[0]!.clips };
}
const text = (p: Project) => JSON.stringify(projectFile("x", 1, "", 0, p));
const fit = (p: Project) => fittedOf(p.tracks[0]!)!.fit;
const played = (p: Project) => fitStretches(p.tracks[0]!.clips, fit(p).hand);
/** The rider's own curve: flat at -1 dB with a dip of 8 dB at 2 s, in the song's samples. */
const OWN = [48_000, -100, 90_000, -100, 96_000, -800, 102_000, -100, 240_000, -100];

describe("the fitted Smart-rider in the project", () => {
  it("a new one levels as revision 10 did, and its dials keep to their ranges", () => {
    const { p, strip, id } = setup();
    expect(fit(p)).toEqual({ level: SMART_DEFAULTS.strength, depth: 1, threshold: 1, hand: [] });
    expect(fit(ok(setFitDials(p, strip, id, { level: 0, depth: 1.6, threshold: 8 })))).toMatchObject({ level: 0, depth: 1.6, threshold: 8 });
    for (const bad of [{ level: -0.01 }, { level: 1.01 }, { depth: 0.35 }, { depth: 1.65 }, { threshold: 0 }, { threshold: 8.5 }, { depth: Number.NaN }]) expect(setFitDials(p, strip, id, bad).ok, JSON.stringify(bad)).toBe(false);
  });

  it("Depth multiplies, and a dip under Threshold goes", () => {
    const dips = Float32Array.from({ length: 800 }, (_, i) => (i >= 200 && i < 220 ? 8 : 0));
    expect(fitShape(dips, { depth: 0.5, threshold: 1 })[210]).toBe(4);
    expect(fitShape(dips, { depth: 0.5, threshold: 4.5 })[210]).toBe(0);
  });

  it("says why a channel cannot be read", () => {
    const { clips } = setup();
    expect(fitRefusal([], RATE)).toContain("no audio yet");
    expect(fitRefusal([{ ...clips[0]!, length: samples(RATE - 1) }], RATE)).toContain("shorter than one second");
    expect(fitRefusal([{ ...clips[0]!, length: samples(601 * RATE) }], RATE)).toContain("longer than 10 minutes");
    expect(fitRefusal(clips, RATE)).toBeNull();
  });
});

describe("the gain curve by hand", () => {
  it("a moved point takes the curve between its neighbours, in its file's own samples", () => {
    const { p, strip, id, source } = setup();
    const q = ok(setFitPoints(p, strip, id, [48_000, -100, 90_000, -100, 96_000, -300, 102_000, -100, 240_000, -100], 90_000, 102_000));
    expect(fit(q).hand).toEqual([{ source, from: 42_000, to: 54_000, points: [48_000, -300] }]);
    expect(played(q)).toEqual([{ from: 90_000, to: 102_000, points: [96_000, -300] }]);
    // The window shows it with the rider's own points around it, its ends on the rider's curve.
    expect(fitPoints(OWN, played(q), () => -100)).toEqual([48_000, -100, 90_000, -100, 96_000, -300, 102_000, -100, 240_000, -100]);
    // The rider's curve moves under another Depth: the ends go with it, the point does not.
    expect(fitPoints(OWN, played(q), () => -250)).toEqual([48_000, -100, 90_000, -250, 96_000, -300, 102_000, -250, 240_000, -100]);
  });

  it("a removed point leaves a straight line, and changes that reach into each other become one stretch", () => {
    const { p, strip, id } = setup();
    let q = ok(setFitPoints(p, strip, id, [48_000, -100, 90_000, -100, 102_000, -100, 240_000, -100], 90_000, 102_000));
    expect(played(q)).toEqual([{ from: 90_000, to: 102_000, points: [] }]);
    // The point at its right end is moved: it is inside now, and what was set before stays set.
    q = ok(setFitPoints(q, strip, id, [48_000, -100, 90_000, -100, 110_000, 200, 240_000, -100], 90_000, 240_000));
    expect(played(q)).toEqual([{ from: 90_000, to: 240_000, points: [110_000, 200] }]);
    q = ok(setFitPoints(q, strip, id, [48_000, -400, 90_000, -100, 110_000, 200, 240_000, -100], 47_999, 90_000));
    // Two that only touch stay two; the first starts with the channel.
    expect(played(q)).toEqual([{ from: 48_000, to: 90_000, points: [48_000, -400] }, { from: 90_000, to: 240_000, points: [110_000, 200] }]);
  });

  it("goes with the audio: a clip that moves, is cut in two or plays twice", () => {
    const { p, strip, id, source } = setup();
    const q = ok(setFitPoints(p, strip, id, [48_000, -100, 90_000, -100, 96_000, 0, 98_000, 200, 102_000, -100, 240_000, -100], 90_000, 102_000));
    const clip = q.tracks[0]!.clips[0]!.id;
    expect(played(ok(moveClips(q, [clip], RATE, 0)))).toEqual([{ from: 138_000, to: 150_000, points: [144_000, 0, 146_000, 200] }]);
    // Cut in two, anywhere in it, it plays as before; with the second half moved away, each keeps its
    // part and the line's own place at the cut.
    for (const at of [92_000, 97_000, 100_000]) expect(played(ok(cutClip(q, clip, samples(at))))).toEqual(played(q));
    const cut = ok(cutClip(q, clip, samples(97_000)));
    const away = ok(moveClips(cut, [cut.tracks[0]!.clips.find((c) => c.start === 97_000)!.id], RATE * 10, 0));
    expect(played(away)).toEqual([{ from: 90_000, to: 97_000, points: [96_000, 0, 97_000, 100] }, { from: 577_000, to: 582_000, points: [577_000, 100, 578_000, 200] }]);
    const twice = ok(placeClip(q, strip, source, samples(10 * RATE)));
    expect(played(twice).map((s) => s.from)).toEqual([90_000, 522_000]);
  });

  it("keeps a point on a stretch's end when what lies beside it is changed", () => {
    const { p, strip, id } = setup();
    // The channel's first point, then the second.
    let q = ok(setFitPoints(p, strip, id, [48_000, 300, ...OWN.slice(2)], 47_999, 90_000));
    q = ok(setFitPoints(q, strip, id, [48_000, 300, 90_000, -200, ...OWN.slice(4)], 48_000, 96_000));
    expect(played(q)).toEqual([{ from: 48_000, to: 96_000, points: [48_000, 300, 90_000, -200] }]);
    // Two files side by side and a gain held across the join; then a point beside it is changed.
    const s = addSource(p, { name: "B.wav", fingerprint: "f2", length: samples(2 * RATE), channels: 1 });
    q = ok(placeClip(ok(s), strip, s.ok ? s.id! : "", samples(240_000)));
    q = ok(setFitPoints(q, strip, id, [200_000, 600, 280_000, 600], 180_000, 300_000));
    q = ok(setFitPoints(q, strip, id, [200_000, 600, 240_000, 600, 280_000, 100, 300_000, -100], 240_000, 300_000));
    expect(played(q)).toEqual([{ from: 180_000, to: 240_000, points: [200_000, 600, 240_000, 600] }, { from: 240_000, to: 300_000, points: [240_000, 600, 280_000, 100] }]);
  });

  it("only the clip on top plays, and there is nothing to set where there is no audio", () => {
    const { p, strip, id, clips } = setup();
    const top = { ...clips[0]!, id: "top", start: samples(96_000), length: samples(48_000), over: 1 } as (typeof clips)[number];
    expect(heardClips([clips[0]!, top]).map((h) => [h.clip.id, h.from, h.to])).toEqual([[clips[0]!.id, 48_000, 96_000], ["top", 96_000, 144_000], [clips[0]!.id, 144_000, 240_000]]);
    const e = setFitPoints(p, strip, id, [300_000, 0], 290_000, 310_000);
    expect(!e.ok && e.reason).toContain("There is no audio here");
  });

  it("is given back to the rider where it is reset", () => {
    const { p, strip, id } = setup();
    let q = ok(setFitPoints(p, strip, id, [...OWN.slice(0, 4), 96_000, 0, ...OWN.slice(6)], 90_000, 102_000));
    q = ok(setFitPoints(q, strip, id, [48_000, -100, 150_000, -600, 240_000, -100], 140_000, 160_000));
    expect(played(q)).toHaveLength(2);
    expect(played(ok(freeFitPoints(q, strip, id, 149_000, 151_000))).map((s) => s.from)).toEqual([90_000]);
    expect(fit(ok(freeFitPoints(q, strip, id, -Infinity, Infinity))).hand).toEqual([]);
    const e = freeFitPoints(p, strip, id, -Infinity, Infinity);
    expect(!e.ok && e.reason).toContain("already the rider's own");
  });
});

describe("the fitted Smart-rider's file", () => {
  const edited = () => {
    const s = setup();
    return { ...s, p: ok(setFitPoints(ok(setFitDials(s.p, s.strip, s.id, { level: 0.4, depth: 1.15 })), s.strip, s.id, [48_000, -100, 90_000, -100, 96_000, -300, 102_000, -100], 90_000, 102_000)) };
  };
  type Raw = { project: { format: number; tracks: { modules: { fit: Record<string, unknown> }[] }[] } };
  const change = (p: Project, f: (fit: Record<string, unknown>) => Record<string, unknown> | void, format?: number) => {
    const j = JSON.parse(text(p)) as Raw;
    const q = j.project ?? (j as unknown as Raw["project"]);
    const m = q.tracks[0]!.modules[0]!;
    m.fit = f(m.fit) ?? m.fit;
    if (format) q.format = format;
    return parseProjectFile(JSON.stringify(j));
  };

  it("keeps the dials and the points, and refuses broken ones", () => {
    const { p } = edited();
    const back = parseProjectFile(text(p));
    if (!back.ok) throw new Error(back.reason);
    expect(back.value.project).toEqual(p);
    const hand = (h: object) => change(p, (f) => void (f.hand = [{ ...(f.hand as object[])[0], ...h }])).ok;
    expect(hand({})).toBe(true);
    for (const h of [{ to: 42_000 }, { points: [48_000] }, { points: [41_000, 0] }, { points: [50_000, 0, 49_000, 0] }, { points: [48_000, 99_999] }, { from: 0.5 }]) expect(hand(h), JSON.stringify(h)).toBe(false);
    expect(change(p, (f) => void (f.level = 2)).ok).toBe(false);
    expect(change(p, (f) => void (f.hand = [...(f.hand as object[]), ...(f.hand as object[])])).ok).toBe(false);
  });

  it("a project of format 44 (revision 11) comes in with its Leveler at 0: it sounds as it did", () => {
    const { p } = setup();
    const back = change(p, () => ({ strip: 0, depth: 1.2, threshold: 2.5, useFlags: true, flags: [], notes: [{ source: "s", text: "a note", when: 1 }] }), 44);
    if (!back.ok) throw new Error(back.reason);
    expect(back.migrated).toEqual([44]);
    expect(fit(back.value.project)).toEqual({ level: 0, depth: 1.2, threshold: 2.5, hand: [] });
  });

  it("a project of format 43 comes in as it was, and its older Smart-rider switches in one step", () => {
    const { p, strip, id } = setup();
    const was: Project = { ...p, tracks: p.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => (m.kind === "rider" ? (({ fit: _f, ...r }) => r)(m) : m)) })) };
    const old = parseProjectFile(text(was).replace('"format":45', '"format":43'));
    if (!old.ok) throw new Error(old.reason);
    expect(old.migrated).toEqual([43, 44]);
    expect(old.value.project).toEqual(was);
    const now = ok(useFittedRider(old.value.project, strip, id));
    expect(fit(now)).toEqual(FIT_NEW);
    expect(useFittedRider(now, strip, id).ok).toBe(false);
  });
});
