// PAN+'s position edits and Motion thinning (docs/spec/modules/pan-plus.md; pp. 71–72).
import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, PANPLUS_DEFAULT, PANPLUS_MIX_DEFAULT, parseProjectFile, placeClip, projectFile, samples, type Edit, type PlacePoint, type Project, type Track } from "./index.ts";
import { addMotionLane, setMotionPoints, checkPanPlus, formatOf, keepMotion, mergeMotion, MOTION_TOLERANCE, pathOf, placeAt, placeOf, positionOf, resetPosition, setFormat, setMotionPass, setPanPlus, setPanPlusLink, setPanPlusMix, setPanPlusPosition, setPanPlusWidth, setPlace, setPlaceLinked, thinPath, usePanPlus } from "./panplus.ts";
import { azOfP, balOf, isStereoChannel, panPlusMixOf, pOfAz } from "./panlink.ts";
import { addEffect, setPan } from "./desk.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** A channel as an older project (before format 30) has it: the older panner. */
function channel(): { p: Project; id: string } {
  const t = addTrack(createProject(48_000), "Vox");
  const p = ok(t);
  const older = (x: Track): Track => {
    const { panPlus: _pp, ...rest } = x;
    return rest;
  };
  const { panPlus: _m, ...q } = p;
  return { p: { ...q, tracks: q.tracks.map(older) }, id: t.ok ? t.id! : "" };
}

/** A new channel with PAN+ after the artifact; stereo when given a two-sided recording. */
function panPlusChannel(stereo = false): { p: Project; id: string } {
  let p = createProject(48_000);
  const t = addTrack(p, "Keys");
  p = ok(t);
  const id = t.ok ? t.id! : "";
  if (stereo) {
    const s = addSource(p, { name: "keys.wav", fingerprint: "k", length: samples(96_000), channels: 2 });
    p = ok(s);
    p = ok(placeClip(p, id, s.ok ? s.id! : "", 0));
  }
  return { p, id };
}

const tr = (p: Project) => p.tracks[0]!;
const near = (a: number, b: number, eps = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(eps);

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

describe("PAN+ after the owner's artifact (format 30)", () => {
  it("gives a new project and channel the artifact's settings, and an older one none", () => {
    const { p } = panPlusChannel();
    expect(p.panPlus).toEqual(PANPLUS_MIX_DEFAULT);
    // Revision 7 (owner's list, 2026-12-20): a new channel has no room and Doppler on.
    expect(tr(p).panPlus).toEqual({ ...PANPLUS_DEFAULT, room: 0, doppler: true });
    expect(PANPLUS_MIX_DEFAULT).toEqual({ link: true, range: 60, match: true, width: 1 });
    const old = channel().p;
    expect(old.panPlus).toBeUndefined();
    expect(panPlusMixOf(old).match).toBe(false);
  });

  it("links a mono channel's pan and angle within the pan range, linked or offset, and ⌘ moves one alone", () => {
    let { p, id } = panPlusChannel();
    p = ok(setPan(p, id, -0.5));
    near(placeOf(tr(p)).az, azOfP(-0.5, 60, 0));
    near(placeOf(tr(p)).az, (Math.asin(-0.5 * Math.sin(Math.PI / 3)) * 180) / Math.PI);
    // The angle moves the pan back.
    p = ok(setPanPlusPosition(p, id, "az", 45));
    near(tr(p).pan, pOfAz(45, 60));
    // ⌘: one dial alone.
    p = ok(setPanPlusPosition(p, id, "pan", 0, true));
    expect(tr(p).pan).toBe(0);
    near(placeOf(tr(p)).az, 45);
    // Offset: the angle moves by as much as the pan, keeping the difference.
    p = ok(setPanPlusLink(p, id, "pos", 2));
    p = ok(setPan(p, id, -0.2));
    near(pOfAz(placeOf(tr(p)).az, 60), pOfAz(45, 60) - 0.2);
    // Link off for the mix: nothing follows.
    p = ok(setPanPlusMix(p, { link: false }));
    const az = placeOf(tr(p)).az;
    p = ok(setPan(p, id, -0.4));
    expect(placeOf(tr(p)).az).toBe(az);
  });

  it("keeps a channel behind the head behind when its pan moves", () => {
    let { p, id } = panPlusChannel();
    p = ok(setPlace(p, id, { az: 150 }));
    near(tr(p).pan, pOfAz(150, 60));
    p = ok(setPan(p, id, 0.2));
    near(placeOf(tr(p)).az, 180 - (Math.asin(0.2 * Math.sin(Math.PI / 3)) * 180) / Math.PI);
  });

  it("makes a stereo channel's pan its balance, and Link moves its fold and angle", () => {
    let { p, id } = panPlusChannel(true);
    p = ok(setPan(p, id, 0.5));
    expect(tr(p).panPlus).toMatchObject({ gl: -10, gr: 0, fold: 0.5 });
    near(placeOf(tr(p)).az, azOfP(0.5, 60, 0));
    // A side gain moves the balance, so the pan, the fold and the angle follow.
    p = ok(setPanPlusPosition(p, id, "gr", -6));
    near(balOf(tr(p).panPlus!), (-6 - -10) / 20);
    near(tr(p).pan, 0.2);
    near(tr(p).panPlus!.fold, 0.2);
    near(placeOf(tr(p)).az, azOfP(0.2, 60, 0));
  });

  it("counts a mono recording a clip reverb makes two-sided as stereo, as the mix plays it", () => {
    let p = createProject(48_000);
    const t = addTrack(p, "Voice");
    p = ok(t);
    const id = t.ok ? t.id! : "";
    const s = addSource(p, { name: "voice.wav", fingerprint: "v", length: samples(96_000), channels: 1 });
    p = ok(s);
    p = ok(placeClip(p, id, s.ok ? s.id! : "", 0));
    const clip = tr(p).clips[0]!.id;
    // Mono: the pan is the pan.
    expect(isStereoChannel(p, tr(p))).toBe(false);
    p = ok(addEffect(p, clip, "reverb"));
    expect(isStereoChannel(p, tr(p))).toBe(true);
    p = ok(setPan(p, id, 0.5));
    expect(tr(p).panPlus).toMatchObject({ gl: -10, gr: 0, fold: 0.5 });
    // An EQ keeps a mono clip mono.
    let q = createProject(48_000);
    const u = addTrack(q, "Bass");
    q = ok(u);
    const sq = addSource(q, { name: "bass.wav", fingerprint: "b", length: samples(96_000), channels: 1 });
    q = ok(sq);
    q = ok(placeClip(q, u.ok ? u.id! : "", sq.ok ? sq.id! : "", 0));
    q = ok(addEffect(q, tr(q).clips[0]!.id, "eq"));
    expect(isStereoChannel(q, tr(q))).toBe(false);
  });

  it("links a stereo channel's mid/side and spread, linked or offset", () => {
    let { p, id } = panPlusChannel(true);
    // The widest spread is an even mid/side, never the side alone (owner's list, 2026-12-19).
    p = ok(setPanPlusWidth(p, id, "spread", 120));
    near(tr(p).panPlus!.ms, 0);
    p = ok(setPanPlusWidth(p, id, "ms", 0.5));
    expect(tr(p).panPlus!.spread).toBe(120);
    p = ok(setPanPlusWidth(p, id, "spread", 30));
    near(tr(p).panPlus!.ms, -0.75);
    p = ok(setPanPlusLink(p, id, "wid", 2));
    p = ok(setPanPlusWidth(p, id, "ms", -0.25));
    near(tr(p).panPlus!.spread, 90);
    p = ok(setPanPlusWidth(p, id, "ms", 0, true));
    near(tr(p).panPlus!.spread, 90);
  });

  it("moves every linked angle ahead to its pan when the pan range changes", () => {
    let { p, id } = panPlusChannel();
    p = ok(setPan(p, id, 0.5));
    p = ok(setPanPlusMix(p, { range: 90 }));
    near(placeOf(tr(p)).az, 30);
    p = ok(setPlace(p, id, { az: 150 }));
    p = ok(setPanPlusMix(p, { range: 30 }));
    near(placeOf(tr(p)).az, azOfP(tr(p).pan, 30, 0));
    expect(Math.abs(placeOf(tr(p)).az)).toBeLessThanOrEqual(30);
  });

  it("drives the angle from a pan lane under Link, linked or offset", () => {
    let { p, id } = panPlusChannel();
    const lane = { id: "l9", target: "pan" as const, passes: [[{ at: samples(0), db: -1 }, { at: samples(48_000), db: 1 }]], active: 0 };
    p = { ...p, tracks: p.tracks.map((t) => ({ ...t, lanes: [lane] })) };
    let path = pathOf(tr(p), p);
    near(path[0]!.az, -60);
    near(path[1]!.az, 60);
    p = ok(setPanPlusLink(p, id, "pos", 0));
    expect(pathOf(tr(p), p)).toHaveLength(1);
    p = ok(setPanPlusLink(p, id, "pos", 2));
    p = ok(setPlace(p, id, { az: 20 }, true));
    path = pathOf(tr(p), p);
    near(pOfAz(path[0]!.az, 60), pOfAz(20, 60) - 1);
    // Past the end of the range it holds at the end.
    near(path[1]!.az, 60);
  });

  it("refuses settings out of range, changing nothing", () => {
    const { p, id } = panPlusChannel(true);
    for (const e of [setPanPlus(p, id, { law: 5 as never }), setPanPlusPosition(p, id, "gl", 7), setPanPlusPosition(p, id, "fold", 1.5), setPanPlusWidth(p, id, "spread", 130), setPanPlus(p, id, { anchor: 30 }), setPanPlus(p, id, { blend: { m: 0, s: 2, b: 0 } }), setPanPlusMix(p, { range: 45 as never }), setPanPlusMix(p, { width: 2.5 }), setPanPlusLink(p, id, "pos", 3 as never), setPanPlus(p, id, { t: 1 })]) {
      expect(e.ok).toBe(false);
    }
    expect(checkPanPlus(PANPLUS_DEFAULT)).toBeNull();
    // An older channel has none of it until it takes the artifact's panner.
    const old = channel();
    expect(setPanPlus(old.p, old.id, { t: 0.5 }).ok).toBe(false);
  });

  it("gives an older channel the artifact's panner where it was heard", () => {
    let { p, id } = channel();
    p = ok(setPan(p, id, 0.5));
    const heard = placeOf(tr(p));
    expect(heard.az).toBe(45);
    p = ok(usePanPlus(p, id));
    expect(tr(p).panPlus).toEqual(PANPLUS_DEFAULT);
    expect(placeOf(tr(p))).toEqual(heard);
    expect(tr(p).pan).toBe(0.5);
    expect(usePanPlus(p, id).ok).toBe(false);
  });

  it("keeps PAN+ through save and open, opens a format-29 project as it was, and refuses a damaged setting", () => {
    let { p, id } = panPlusChannel(true);
    p = ok(setPanPlus(p, id, { law: 4.5, keep: true, blend: { m: 0.2, s: 0.3, b: 0.5 }, sphere: true, anchor: 110 }));
    p = ok(setPanPlusMix(p, { range: 90, match: false, width: 1.4 }));
    const back = parseProjectFile(JSON.stringify(projectFile("PAN+", 1, "", 0, p)));
    if (!back.ok) throw new Error(back.reason);
    expect(back.value.project.tracks[0]!.panPlus).toEqual(tr(p).panPlus);
    expect(back.value.project.panPlus).toEqual(p.panPlus);
    // A format-29 project: no PAN+ settings anywhere, so its channels keep the older panner.
    const old = channel().p;
    const f29 = parseProjectFile(JSON.stringify(projectFile("Older", 1, "", 0, { ...old, format: 29 })));
    if (!f29.ok) throw new Error(f29.reason);
    expect(f29.migrated).toEqual([29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(f29.value.project.tracks[0]!.panPlus).toBeUndefined();
    expect(f29.value.project.panPlus).toBeUndefined();
    // A setting out of range is refused, and nothing opens.
    const bad = JSON.parse(JSON.stringify(projectFile("PAN+", 1, "", 0, p)));
    bad.project.tracks[0].panPlus.gl = 9;
    expect(parseProjectFile(JSON.stringify(bad)).ok).toBe(false);
  });
});

describe("the binaural position lane on the Automation page (owner's list, 2026-12-19)", () => {
  it("adds a lane at the resting place and edits its points as one step each", () => {
    let { p, id } = panPlusChannel();
    p = ok(addMotionLane(p, id));
    expect(positionOf(tr(p)).passes[0]).toHaveLength(1);
    expect(positionOf(tr(p)).active).toBe(0);
    expect(addMotionLane(p, id).ok).toBe(false);
    p = ok(setMotionPoints(p, id, [{ at: samples(48_000), az: 90, el: 0, dist: 1.2 }, { at: samples(0), az: -30, el: 10, dist: 2 }]));
    expect(positionOf(tr(p)).passes[0]!.map((q) => q.at)).toEqual([0, 48_000]);
    const r = setMotionPoints(p, id, [{ at: samples(0), az: 200, el: 0, dist: 1 }]);
    expect(r.ok).toBe(false);
    expect(setMotionPoints(p, id, []).ok).toBe(false);
  });
});

describe("version 8: a Motion pass can be deleted", () => {
  it("deletes the pass, keeps the active one, and refuses a pass that is not there", async () => {
    const m = await import("./index.ts");
    let p = m.createProject(48_000);
    const a = m.addTrack(p, "Voice");
    if (!a.ok) throw new Error(a.reason);
    p = a.project;
    const id = a.id!;
    const pass = (az: number) => [{ az, el: 0, dist: 1.2, at: 0 as never }];
    p = { ...p, tracks: p.tracks.map((t) => ({ ...t, position: { linked: false, place: { az: 0, el: 0, dist: 1.2 }, passes: [pass(10), pass(20), pass(30)], active: 2 } })) };
    const d = m.deleteMotionPass(p, id, 0);
    if (!d.ok) throw new Error(d.reason);
    const pos = d.project.tracks[0]!.position!;
    expect(pos.passes.map((x) => x[0]!.az)).toEqual([20, 30]);
    expect(pos.active).toBe(1);
    const e = m.deleteMotionPass(d.project, id, 1);
    expect(e.ok && e.project.tracks[0]!.position!.active).toBe(0);
    expect(m.deleteMotionPass(p, id, 5).ok).toBe(false);
  });
});
