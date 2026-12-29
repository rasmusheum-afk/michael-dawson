// Reverb after the owner's Quad Reverb artifact (docs/spec/modules/reverb.md; owner's notes,
// 2026-12-10): the artifact's start and presets, every edit one step inside its ranges, the
// settings through save and open, and a Reverb from before format 33 opening as it was.
import { describe, expect, it } from "vitest";
import { addAux, addEffect, addModule, addSource, addTrack, createProject, parseProjectFile, placeClip, projectFile, type Edit, type Project, type QuadReverb, type ReverbModule } from "./index.ts";
import { QUAD_REVERB_BASE, QUAD_REVERB_DEFAULTS, REVERB_EVEN_SHARES, REVERB_PRESETS, checkQuadReverb, quadReverbPreset, reverbPresetOf, setQuadReverb, switchToQuadReverb } from "./reverb.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** An aux holding a new Reverb, which is the Quad Reverb. */
function withReverb(): { p: Project; aux: string; id: string } {
  const a = addAux(createProject(48_000));
  const aux = a.ok ? a.id! : "";
  const r = addModule(ok(a), aux, "reverb");
  return { p: ok(r), aux, id: r.ok ? r.id! : "" };
}

const rev = (p: Project) => p.auxes[0]!.modules[0] as ReverbModule;

describe("Reverb after the Quad Reverb", () => {
  it("is the Quad Reverb when new, on the artifact's Warm hall: all reverb on an aux, 30 % on a clip", () => {
    const { p } = withReverb();
    const m = rev(p);
    // The artifact boots on Warm hall over its base state; on an aux the Reverb stays all reverb.
    expect(m.quadReverb).toEqual({ ...QUAD_REVERB_DEFAULTS, neg: { ...QUAD_REVERB_DEFAULTS.neg, mix: 1 } });
    expect(QUAD_REVERB_DEFAULTS.hall).toEqual({ decayS: 2.8, density: 0.7, motion: 0.35, low: 1.3, high: 0.5, buildMs: 30, seed: 7 });
    expect(QUAD_REVERB_DEFAULTS.bal).toEqual({ x: 0.62, y: 0.5 });
    expect([QUAD_REVERB_DEFAULTS.plate.seed, QUAD_REVERB_DEFAULTS.space.seed]).toEqual([3, 5]);
    expect(checkQuadReverb(QUAD_REVERB_DEFAULTS)).toBeNull();
    expect(checkQuadReverb(QUAD_REVERB_BASE)).toBeNull();
    // A new Reverb holds no older four-engine settings; the Hall's own stay beside it, unused.
    expect(m.quad).toBeUndefined();
    expect(m.mix).toBe(1);
    // On a clip the dry sound is heard beside it, so it starts at the clip's reverb mix.
    const s = addSource(p, { name: "Keys", fingerprint: "k", length: 48_000 as never, channels: 1 });
    const t = addTrack(ok(s), "Keys");
    const c = placeClip(ok(t), t.ok ? t.id! : "", s.ok ? s.id! : "", 0);
    const clip = ok(c).tracks[0]!.clips[0]!;
    const e = ok(addEffect(ok(c), clip.id, "reverb"));
    const cm = e.tracks[0]!.clips[0]!.effects[0] as ReverbModule;
    expect(cm.mix).toBe(0.3);
    expect(cm.quadReverb).toEqual({ ...QUAD_REVERB_DEFAULTS, neg: { ...QUAD_REVERB_DEFAULTS.neg, mix: 0.3 } });
  });

  it("is one step per edit, inside the artifact's ranges; anything else is refused in words", () => {
    const { p, aux, id } = withReverb();
    const q = rev(p).quadReverb!;
    const a = ok(setQuadReverb(p, aux, id, { hall: { decayS: 4 }, neg: { carve: 0.6 } }));
    expect(rev(a).quadReverb!.hall).toEqual({ ...q.hall, decayS: 4 });
    expect(rev(a).quadReverb!.neg).toEqual({ ...q.neg, carve: 0.6 });
    expect(rev(a).quadReverb!.room).toEqual(q.room);
    // A part the edit leaves alone stays the same object, so its view need not draw again.
    expect(rev(a).quadReverb!.room).toBe(q.room);
    expect(rev(a).quadReverb!.space).toBe(q.space);
    expect(rev(a).quadReverb!.bal).toBe(q.bal);
    const why = (patch: Parameters<typeof setQuadReverb>[3]) => {
      const r = setQuadReverb(p, aux, id, patch);
      return r.ok ? "" : r.reason;
    };
    expect(why({ hall: { decayS: 13 } })).toBe("Hall decay goes from 0.4 to 12 s.");
    expect(why({ plate: { decayS: 0.2 } })).toBe("Plate decay goes from 0.3 to 8 s.");
    expect(why({ room: { sx: 1.2 } })).toBe("The source and the listener stay inside the room.");
    expect(why({ space: { trimStart: 0.5, trimEnd: 0.53 } })).toBe("The trim handles stay on the response, at least 4 % of it apart.");
    expect(why({ space: { env: [0, 0, 7, 0] } })).toBe("The envelope's dots go from −24 to +6 dB.");
    expect(why({ space: { pitch: 12.5 } })).toBe("Pitch goes from −12 to +12 semitones.");
    expect(why({ space: { lib: "file" } })).toBe("Choose an impulse response from the Library's Impulses folder first.");
    expect(why({ order: [0, 1, 1, 3] })).toBe("The priority order holds each engine once.");
    expect(why({ age: [...q.age.slice(0, 5), [0.5, 0.5, 0.5, 0]] })).toBe("Each age node shares the whole tail among the four engines.");
    expect(why({ freq: [...q.freq.slice(0, 5), [0.4, 0.1, 0.1, 0.1]] })).toBe("Each frequency node shares the whole spectrum among the four engines.");
    expect(why({ neg: { preMs: 301 } })).toBe("Pre-delay goes from −200 to +300 ms.");
    expect(why({ neg: { clarity: 9.5 } })).toBe("Clarity goes from 0 to 9 dB.");
    expect(why({ neg: { lp: 1500 } })).toBe("High cut goes from 2 kHz to 20 kHz (off).");
    expect(why({ hall: { seed: 1.5 } })).toBe("A seed is a whole number from 0 to 4294967295.");
    expect(why({ trim: [0, 0, 0, 7] })).toBe("Trim goes from −24 to +6 dB.");
    // The handles a hair under 0.04 apart are the drag's rounding, and kept.
    expect(why({ space: { trimStart: 0.5, trimEnd: 0.54 - 1e-12 } })).toBe("");
    // An impulse response from the Library's Impulses folder, by its name and content.
    const ir = ok(setQuadReverb(p, aux, id, { space: { lib: "file", file: { name: "Plate 140.wav", fingerprint: "abc" } } }));
    expect(rev(ir).quadReverb!.space).toMatchObject({ lib: "file", file: { name: "Plate 140.wav", fingerprint: "abc" } });
    expect(why({ space: { lib: "file", file: { name: "", fingerprint: "abc" } } })).toBe("An impulse response is a file in the Library's Impulses folder.");
    // A Reverb from before is not the Quad Reverb.
    const old = { ...rev(p) };
    delete (old as { quadReverb?: QuadReverb }).quadReverb;
    const plain = { ...p, auxes: [{ ...p.auxes[0]!, modules: [old] }] };
    expect(setQuadReverb(plain, aux, id, { neg: { mix: 0.5 } })).toMatchObject({ ok: false, reason: "That module is not the Quad Reverb." });
  });

  it("applies the artifact's presets over its base state, keeping its seeds and chosen impulse", () => {
    const { p, aux, id } = withReverb();
    const seeded = ok(setQuadReverb(p, aux, id, { hall: { seed: 70 }, plate: { seed: 30 }, space: { seed: 50, file: { name: "Hall.wav", fingerprint: "f1" } } }));
    const names = REVERB_PRESETS.map((x) => x.name);
    expect(names).toEqual(["Warm hall", "Small booth", "Steel plate", "Cathedral", "Cinematic swell"]);
    const swell = ok(setQuadReverb(seeded, aux, id, (q) => quadReverbPreset(q, REVERB_PRESETS[4]!.set)));
    const q = rev(swell).quadReverb!;
    expect(q.hall).toEqual({ ...QUAD_REVERB_BASE.hall, decayS: 5, buildMs: 90, seed: 70 });
    expect(q.space).toEqual({ ...QUAD_REVERB_BASE.space, lib: "cave", swell: 0.55, stretch: 0.9, tone: -0.2, seed: 50, file: { name: "Hall.wav", fingerprint: "f1" } });
    expect(q.neg).toEqual({ ...QUAD_REVERB_BASE.neg, mix: 0.45, preMs: -80, clarity: 4 });
    expect(q.age).toEqual(QUAD_REVERB_BASE.age);
    expect(q.freq).toEqual(REVERB_EVEN_SHARES);
    expect(reverbPresetOf(q)).toBe("Cinematic swell");
    expect(reverbPresetOf({ ...q, size: 0.1 })).toBeNull();
    expect(reverbPresetOf(QUAD_REVERB_DEFAULTS)).toBe("Warm hall");
    for (const x of REVERB_PRESETS) expect(checkQuadReverb(quadReverbPreset(QUAD_REVERB_BASE, x.set))).toBeNull();
    // On an aux the Reverb is all reverb, so a preset keeps the Mix it has, and is still named.
    const kept = quadReverbPreset(q, REVERB_PRESETS[2]!.set, true);
    expect(kept.neg.mix).toBe(0.45);
    expect(kept.plate).toEqual({ ...quadReverbPreset(q, REVERB_PRESETS[2]!.set).plate });
    expect(reverbPresetOf(kept)).toBeNull();
    expect(reverbPresetOf(kept, true)).toBe("Steel plate");
    expect(reverbPresetOf({ ...kept, neg: { ...kept.neg, mix: 1 } }, true)).toBe("Steel plate");
  });

  it("keeps its settings through save and open; a Reverb from before format 33 opens as it was", () => {
    const { p, aux, id } = withReverb();
    let q = ok(setQuadReverb(p, aux, id, (x) => quadReverbPreset(x, REVERB_PRESETS[1]!.set)));
    q = ok(setQuadReverb(q, aux, id, { order: [3, 1, 0, 2], plate: { spring: true }, space: { env: [-3, 0, -12, 6], trimStart: 0.1, trimEnd: 0.8, lib: "file", file: { name: "Room.wav", fingerprint: "fp" } }, neg: { align: true } }));
    const text = JSON.stringify(projectFile("Song", 1, "", 1, q));
    const back = parseProjectFile(text);
    expect(back.ok && back.value.project).toEqual(q);
    expect(back.ok && back.migrated).toEqual([]);
    // A file holding what the window would refuse is refused in the same words.
    const bad = parseProjectFile(text.replace('"order":[3,1,0,2]', '"order":[3,1,0,0]'));
    expect(bad.ok ? "" : bad.reason).toContain("The priority order holds each engine once.");
    const lib = parseProjectFile(text.replace('"lib":"file"', '"lib":"garage"'));
    expect(lib.ok ? "" : lib.reason).toContain("The Space is not one of stairwell, church, tunnel, tiled, cave, file.");
    // Saved before format 33: no Quad Reverb settings, the Reverb as it was.
    const old = JSON.parse(text);
    old.project.format = 32;
    const { quadReverb: _q, ...older } = old.project.auxes[0].modules[0];
    old.project.auxes[0].modules[0] = older;
    const o = parseProjectFile(JSON.stringify(old));
    if (!o.ok) throw new Error(o.reason);
    expect(o.migrated).toEqual([32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(rev(o.value.project)).toEqual(older);
    expect(rev(o.value.project)).not.toHaveProperty("quadReverb");
    // The switch is one step; a second changes nothing and says so.
    const use = ok(switchToQuadReverb(o.value.project, aux, id));
    expect(rev(use).quadReverb).toEqual({ ...QUAD_REVERB_DEFAULTS, neg: { ...QUAD_REVERB_DEFAULTS.neg, mix: older.mix } });
    expect(switchToQuadReverb(use, aux, id)).toMatchObject({ ok: false, reason: "Nothing changed." });
  });
});
