// Chorus after the owner's Quad Chorus artifact (docs/spec/modules/chorus.md; owner's notes,
// 2026-12-10): a new Chorus starts on the artifact's defaults with its own wobble and take, every
// edit is one step inside the artifact's ranges, presets and takes behave as the artifact's, the
// settings survive save and open, and a Chorus from before format 32 opens as it was.
import { describe, expect, it } from "vitest";
import { addSource, addTrack, placeClip } from "./edits.ts";
import { addEffect } from "./desk.ts";
import { parseProjectFile, projectFile } from "./file.ts";
import { createProject, samples, type ChorusModule, type Edit, type Project } from "./index.ts";
import { CHORUS_PRESETS, CHORUS_QUAD_DEFAULTS, checkChorusQuad, chorusNote, chorusPreset, chorusPresetOf, newChorusTake, nextChorusSeed, setChorusQuad, splitChorusSpeed, switchToQuadChorus } from "./chorus.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function withChorus(): { p: Project; clip: string; id: string } {
  let p = createProject(48_000);
  const t = addTrack(p, "Vocal");
  p = ok(t);
  const s = addSource(p, { name: "vocal", fingerprint: "f", length: samples(96_000), channels: 1 });
  p = ok(s);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", samples(0));
  p = ok(c);
  const clip = c.ok ? c.id! : "";
  const m = addEffect(p, clip, "chorus");
  p = ok(m);
  return { p, clip, id: m.ok ? m.id! : "" };
}

const chorus = (p: Project): ChorusModule => p.tracks[0]!.clips[0]!.effects.find((m) => m.kind === "chorus") as ChorusModule;

describe("Chorus after the Quad Chorus", () => {
  it("starts on the artifact's defaults with its own wobble and take, one step per edit", () => {
    const { p, clip, id } = withChorus();
    const q = chorus(p).quad!;
    const seed = q.dbl.seed;
    expect(q).toEqual({ ...CHORUS_QUAD_DEFAULTS, dbl: { ...CHORUS_QUAD_DEFAULTS.dbl, seed }, cho: { ...CHORUS_QUAD_DEFAULTS.cho, takes: [seed] } });
    expect(checkChorusQuad(q)).toBeNull();
    // A dial, a switch and a node are each one change, merged into their own part.
    const a = ok(setChorusQuad(p, clip, id, { chr: { depth: 4 }, neg: { mix: 0.7 } }));
    expect(chorus(a).quad!.chr).toEqual({ ...q.chr, depth: 4 });
    expect(chorus(a).quad!.neg).toEqual({ ...q.neg, mix: 0.7 });
    expect(chorus(a).quad!.dbl).toEqual(q.dbl);
    // Out of the artifact's ranges: refused in words, nothing changes.
    const why = (patch: Parameters<typeof setChorusQuad>[3]) => {
      const r = setChorusQuad(p, clip, id, patch);
      return r.ok ? "" : r.reason;
    };
    expect(why({ chr: { depth: 9 } })).toBe("Depth goes from 0.2 to 8 ms.");
    expect(why({ cho: { voices: 25 } })).toBe("The Choir has 2 to 24 voices.");
    expect(why({ cho: { voices: 7.5 } })).toBe("The Choir has 2 to 24 voices.");
    expect(why({ dbl: { delay: -41 } })).toBe("The Doubler's delay goes from −40 ms (ahead of the lead) to 90 ms.");
    expect(why({ neg: { hp: 1200 } })).toBe("Low cut goes from 20 Hz (off) to 1 kHz.");
    expect(why({ feed: [true, false, false, false] })).toBe("The Doubler is first: there is no module before it to feed from.");
    expect(why({ freq: [...q.freq.slice(0, 5), [0.5, 0.5, 0.5, 0]] })).toBe("Each territory node shares the whole spectrum among the four modules.");
    expect(why({ lanes: [[{ u: 0, db: 0 }, { u: 0.6, db: 0 }, { u: 0.4, db: 0 }, { u: 1, db: 0 }], ...q.lanes.slice(1)] as never })).toBe("A level lane runs from the start to the end, from −24 to +6 dB.");
    expect(why({ les: { segs: [{ u: 0, v: 1 }, { u: 0.5, v: 2 }, { u: 0.5, v: 1 }] } })).toBe("Each part of the speed lane starts after the one before, at Stop, Slow or Fast.");
    expect(why({ les: { mics: [{ x: 0, y: 0.2 }, { x: 0.6, y: 0.7 }] } })).toBe("The microphones stay in front of the cabinet.");
    // The artifact keeps one module on.
    expect(why({ pow: [false, false, false, false] })).toBe("One module stays on. To hear none of them, turn Mix down or bypass Chorus.");
    // Not a Quad Chorus: refused.
    const other = addEffect(p, clip, "sat");
    expect(setChorusQuad(ok(other), clip, other.ok ? other.id! : "", { neg: { mix: 0.5 } })).toMatchObject({ ok: false, reason: "That module is not the Quad Chorus." });
  });

  it("applies the artifact's presets over its defaults, keeping its own wobble and takes", () => {
    const { p, clip, id } = withChorus();
    const q0 = chorus(p).quad!;
    expect(chorusPresetOf(q0)).toBe("Everything");
    const organ = CHORUS_PRESETS.find((x) => x.name === "Organ swell")!;
    const q = ok(setChorusQuad(p, clip, id, (q) => chorusPreset(q, organ.set)));
    const m = chorus(q).quad!;
    expect(m.pow).toEqual([false, false, true, true]);
    expect(m.feed).toEqual([false, false, false, true]);
    expect(m.chr).toEqual({ ...CHORUS_QUAD_DEFAULTS.chr, rate: 0.5, depth: 2, delay: 11, voices: 2, colour: 0 });
    expect(m.neg).toEqual({ ...CHORUS_QUAD_DEFAULTS.neg, mix: 0.75, hp: 60 });
    expect(m.dbl.seed).toBe(q0.dbl.seed);
    expect(m.cho.takes).toEqual(q0.cho.takes);
    expect(chorusPresetOf(m)).toBe("Organ swell");
    // Any change after a preset makes it custom.
    expect(chorusPresetOf(chorus(ok(setChorusQuad(q, clip, id, { chr: { depth: 2.1 } }))).quad!)).toBeNull();
    // Every preset is inside the ranges.
    for (const pr of CHORUS_PRESETS) expect(checkChorusQuad(chorusPreset(q0, pr.set))).toBeNull();
  });

  it("keeps up to four Choir takes, recasts the one heard after that, and splits the speed lane", () => {
    const { p } = withChorus();
    let q = chorus(p).quad!;
    const first = q.cho.takes[0]!;
    q = newChorusTake(q);
    expect(q.cho.takes).toEqual([first, nextChorusSeed(first)]);
    expect(q.cho.take).toBe(1);
    q = newChorusTake(newChorusTake(q));
    expect(q.cho.takes.length).toBe(4);
    expect(q.cho.take).toBe(3);
    const before = q.cho.takes;
    const fifth = newChorusTake({ ...q, cho: { ...q.cho, take: 1 } });
    expect(fifth.cho.takes.length).toBe(4);
    expect(fifth.cho.takes[1]).toBe(nextChorusSeed(Math.max(...before)));
    expect(fifth.cho.takes.filter((s, i) => i !== 1)).toEqual(before.filter((s, i) => i !== 1));
    // The same seed casts the same next take, every time.
    expect(nextChorusSeed(12_345)).toBe(nextChorusSeed(12_345));
    // Split: the new part runs at the other speed; too close to a change, refused.
    const segs = CHORUS_QUAD_DEFAULTS.les.segs;
    expect(splitChorusSpeed(segs, 0.2)).toEqual({ segs: [{ u: 0, v: 1 }, { u: 0.2, v: 2 }, { u: 0.375, v: 2 }, { u: 0.75, v: 1 }], at: 1 });
    expect(splitChorusSpeed(segs, 0.5)).toEqual({ segs: [{ u: 0, v: 1 }, { u: 0.375, v: 2 }, { u: 0.5, v: 1 }, { u: 0.75, v: 1 }], at: 2 });
    expect(splitChorusSpeed([{ u: 0, v: 0 }], 0.5)).toEqual({ segs: [{ u: 0, v: 0 }, { u: 0.5, v: 1 }], at: 1 });
    expect(splitChorusSpeed(segs, 0.38)).toBeNull();
    expect(splitChorusSpeed(segs, 0.995)).toBeNull();
  });

  it("snaps a synced rate to the nearest tempo note, by ratio", () => {
    // At 120 bpm: 1/4 is 2 Hz, 1/2 is 1 Hz, 1 bar 0.5 Hz.
    expect(chorusNote(2, 120).name).toBe("1/4");
    expect(chorusNote(1.3, 120).name).toBe("1/2");
    expect(chorusNote(1.5, 120).name).toBe("1/4");
    expect(chorusNote(0.01, 120).name).toBe("4 bars");
    expect(chorusNote(8, 120).name).toBe("1/8");
    // The artifact's display at 100 bpm: 0.7 Hz is nearest 1/2 (0.83 Hz).
    expect(chorusNote(0.7, 100).name).toBe("1/2");
  });

  it("keeps its settings through save and open; a Chorus from before format 32 opens as it was", () => {
    const { p, clip, id } = withChorus();
    let q = ok(setChorusQuad(p, clip, id, (x) => chorusPreset(x, CHORUS_PRESETS[3]!.set)));
    q = ok(setChorusQuad(q, clip, id, { lanes: [[{ u: 0, db: 0 }, { u: 0.5, db: -6 }, { u: 1, db: 0 }], ...chorus(q).quad!.lanes.slice(1)] as never, les: { segs: [{ u: 0, v: 0 }, { u: 0.4, v: 2 }] }, dbl: { mode: "natural" } }));
    const text = JSON.stringify(projectFile("Song", 1, "", 1, q));
    const back = parseProjectFile(text);
    expect(back.ok && back.value.project).toEqual(q);
    expect(back.ok && back.migrated).toEqual([]);
    // A file holding what the window would refuse is refused in the same words.
    const bad = parseProjectFile(text.replace('"depth":2,', '"depth":12,'));
    expect(bad.ok ? "" : bad.reason).toContain("Depth goes from 0.2 to 8 ms.");
    const speed = parseProjectFile(text.replace('{"u":0.4,"v":2}', '{"u":0.4,"v":3}'));
    expect(speed.ok ? "" : speed.reason).toContain("A speed is Stop, Slow or Fast.");
    // Saved before format 32: no Quad Chorus settings, the earlier Chorus.
    const old = JSON.parse(text);
    old.project.format = 31;
    const { quad: _q, ...older } = old.project.tracks[0].clips[0].effects[0];
    old.project.tracks[0].clips[0].effects[0] = older;
    const o = parseProjectFile(JSON.stringify(old));
    if (!o.ok) throw new Error(o.reason);
    expect(o.migrated).toEqual([31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(chorus(o.value.project)).toEqual(older);
    expect(chorus(o.value.project)).not.toHaveProperty("quad");
    // Its edits are refused until it is switched; the switch is one step that keeps its seeds.
    expect(setChorusQuad(o.value.project, clip, id, { neg: { mix: 0.5 } })).toMatchObject({ ok: false, reason: "That module is not the Quad Chorus." });
    const use = ok(switchToQuadChorus(o.value.project, clip, id));
    expect(chorus(use).quad).toEqual({ ...CHORUS_QUAD_DEFAULTS, dbl: { ...CHORUS_QUAD_DEFAULTS.dbl, seed: older.doubler.seed }, cho: { ...CHORUS_QUAD_DEFAULTS.cho, takes: [older.choir.seed], take: 0 } });
    expect(chorus(use)).toMatchObject({ doubler: older.doubler, choir: older.choir });
  });
});
