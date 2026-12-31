import { describe, expect, it } from "vitest";
import { beatAt, byBeats, fromPlayed, onBeat, played, quantize, sampleAt, snap, swingOf, setMeter, setTempo, tempoOf, typeChords } from "./timeline.ts";
import { type Edit, addMark, addMidi, addSong, changePart, History, moveMark, removeMark, setChain, setFade, setGains, setKeyOf, setMagic, setTake, tuned, withGlide } from "./edit.ts";
import { drumClass, guessKind, readMidi } from "./midi.ts";
import { chainOf, newSession, readSession, stepsFor, type Note, type Part, type Session } from "./model.ts";
import { instrumentOf, namesakes, sings, slips, wordsOf } from "./names.ts";
import { grooveOf, playedPart, playedSong, rhythmOf, writtenNotes } from "./groove.ts";
import { compOf, feedOf, masterOf, panAt, pansOf, promotedOf, promotes, stemsOf, takesFor } from "./plan.ts";
import { flagsOf, PER_NOTE, sortFiles, tierOf, type Analysis } from "./sort.ts";

const RATE = 48_000;
const note = (id: number, sec: number, len: number, key: number): Note => ({ id, start: Math.round(sec * RATE), length: Math.round(len * RATE), key, fine: 0, velocity: 0.8 });
const part = (id: string, kind: Part["kind"], notes: Note[], label = id): Part => ({ id, song: "s1", label, kind, hue: 0, notes });

/** An analysis whose notes are heard as `heard` says. */
function analysis(id: string, p: Part | null, heard: (n: Note, i: number) => boolean, more: Partial<Analysis> = {}, late = 0, cents = 0): Analysis {
  return {
    id, part: p?.id ?? null, offset: 0, octave: 0, fit: p ? 0.9 : 0.2, rival: 0, next: null, seconds: 60, level: -20, floor: -76, sound: { clip: 0, mid: -60, air: -70, top: -65, veiled: false, wall: null, under: null, crest: 13, breaks: 0 }, clean: false, comb: 0, lufs: -20,
    reads: p ? p.notes.flatMap((n, i) => (heard(n, i) ? [1, 1, late, cents, -20, 100] : [1, 0, null, null, -90, 0])) : [], ...more,
  };
}
function session(parts: Part[], names: string[]): Session {
  return { ...newSession("Test"), songs: [{ id: "s1", name: "One", beats: [0], perBar: 4 }], parts, files: names.map((n, i) => ({ id: `f${i}`, path: n, name: n, size: 1, modified: 1 })) };
}
const map = (a: Analysis[]) => new Map(a.map((x) => [x.id, x]));

describe("names", () => {
  it("reads instruments in seven languages, abbreviations, compounds and misspellings", () => {
    const say = (n: string) => instrumentOf(n)?.id ?? null;
    for (const n of ["vox.wav", "Lead Vocals 03.wav", "vokal_2.wav", "voacl take.wav", "singer-anna.wav", "Hovedvokal.wav", "LeadVox_L.wav", "Gesang 1.aif", "voix.flac", "Sång.wav"]) expect(say(n), n).toBe("vocals");
    for (const n of ["cor-anglais.wav", "English Horn 1.wav", "alt-obo 2.wav", "Engelsk horn.wav"]) expect(say(n), n).toBe("coranglais");
    for (const n of ["clarinet.wav", "clarinette_2.wav", "Klarinett.wav", "clarinete.wav", "clarinnet.wav"]) expect(say(n), n).toBe("clarinet");
    for (const n of ["Basstromme.wav", "KICK in.wav", "grosse caisse.wav", "bd_03.wav"]) expect(say(n), n).toBe("kick");
    for (const n of ["bratsch 1.wav", "Bratsche.wav", "viola.wav", "vla 2.wav"]) expect(say(n), n).toBe("viola");
    expect(say("Fløyte.wav")).toBe("flute");
    expect(say("Flügel.wav")).toBe("piano");
    expect(say("elgitarr 4.wav")).toBe("electric");
    expect(say("Audio 1_07.wav")).toBeNull();
    expect(say("Violins/take 3.wav")).toBe("violin");
    expect(wordsOf("LeadVocal_02 (Å).wav")).toEqual(["lead", "vocal", "a"]);
    expect(slips("voacl", "vocal", 1)).toBe(1);
  });

  it("speak for the tracks of their instrument, or of its family", () => {
    const tracks = ["Piano", "Accordion", "Cello"].map((label) => ({ id: label, label }));
    expect(namesakes("vals piano 2.mp3", tracks)).toEqual(["Piano"]);
    expect(namesakes("trekkspill 1.mp3", tracks)).toEqual(["Accordion"]);
    expect(namesakes("Violin 3.mp3", tracks)).toEqual(["Cello"]);
    expect(namesakes("Audio 1_07.wav", tracks)).toEqual([]);
  });

  it("say whether a recording is a voice, the file's own before its track's", () => {
    expect(sings("Lead vox 2.wav", "Violin")).toBe(true);
    expect(sings("Kor/take 3.wav", "")).toBe(true);
    expect(sings("Audio 1_07.wav", "Vocals")).toBe(true);
    expect(sings("violin 2.wav", "Vocals")).toBe(false);
    expect(sings("Audio 1_07.wav", "Lead")).toBe(false);
  });
});

describe("tiers", () => {
  it("follow the owner's percentages, the best always in tier 1", () => {
    const count = (n: number) => Array.from({ length: n }, (_, i) => tierOf(i, n)).reduce((m, t) => ((m[t - 1]! += 1), m), [0, 0, 0, 0, 0, 0]);
    expect(count(100)).toEqual([5, 10, 15, 15, 15, 40]);
    expect(count(1)).toEqual([1, 0, 0, 0, 0, 0]);
    expect(count(2000)).toEqual([100, 200, 300, 300, 300, 800]);
  });

  it("rank within the category by audio, timing and pitch, weighted as set", () => {
    const p = part("p1", "mono", Array.from({ length: 30 }, (_, i) => note(i, i, 0.8, 60 + (i % 5))));
    const s = session([p], ["vox 1.wav", "vox 2.wav", "vox 3.wav"]);
    const a = map([analysis("f0", p, () => true, { floor: -45 }), analysis("f1", p, () => true, {}, 40 * 48), analysis("f2", p, () => true, {}, 48, 45)]);
    const order = (t: Session) => sortFiles(t, a).categories[0]!.files.map((f) => f.id);
    const w = (audio: number, timing: number, pitch: number) => ({ ...s, categories: { "p1|all|vocals": { weights: { audio, timing, pitch } } } });
    expect(order(w(0, 1, 0))[2]).toBe("f1");
    expect(order(w(0, 0, 1))[2]).toBe("f2");
    expect(order(w(1, 0, 0))[2]).toBe("f0");
  });
});

describe("categories", () => {
  const chords = part("p1", "chords", Array.from({ length: 60 }, (_, i) => [note(i * 4, i, 0.9, 48), note(i * 4 + 1, i, 0.9, 55), note(i * 4 + 2, i, 0.9, 64), note(i * 4 + 3, i, 0.9, 72)]).flat(), "Guitar");

  it("split off recordings that play only the upper notes, when there are enough", () => {
    const upper = (n: Note) => n.key > 60;
    const s = session([chords], Array.from({ length: 12 }, (_, i) => `take ${i}.wav`));
    const some = (k: number) => map(s.files.map((f, i) => analysis(f.id, chords, i < k ? upper : () => true)));
    expect(sortFiles(s, some(3)).categories.map((c) => [c.detail, c.files.length])).toEqual([["", 9], ["upper notes", 3]]);
    // One in twelve is under a tenth, so it stays with the rest.
    expect(sortFiles(s, some(1)).categories.map((c) => c.files.length)).toEqual([12]);
    // All alike: nothing to split from.
    expect(sortFiles(s, some(12)).categories.map((c) => c.files.length)).toEqual([12]);
  });

  it("split off recordings of one stretch of the song", () => {
    const s = session([chords], Array.from({ length: 10 }, (_, i) => `take ${i}.wav`));
    const a = map(s.files.map((f, i) => analysis(f.id, chords, i < 3 ? (_, k) => k >= 120 && k < 200 : () => true)));
    const c = sortFiles(s, a).categories;
    expect(c.map((x) => x.files.length)).toEqual([7, 3]);
    expect(c[1]!.detail).toBe("from 50 to 83 % of the notes");
  });

  it("split drums by which are heard", () => {
    const keys = [36, 38, 42, 42];
    const drums = part("p2", "percussion", Array.from({ length: 80 }, (_, i) => note(i, i / 4, 0.1, keys[i % 4]!)), "Drums");
    const s = session([drums], Array.from({ length: 8 }, (_, i) => `d ${i}.wav`));
    const c = sortFiles(s, map(s.files.map((f, i) => analysis(f.id, drums, (n) => i > 3 || drumClass(n.key) === (i < 2 ? 0 : 1))))).categories;
    expect(c.map((x) => [x.name, x.files.length])).toEqual([["Drums", 4], ["Drums: Kick", 2], ["Drums: Snare", 2]]);
  });

  it("split by name, and join small ones of one family", () => {
    const p = part("p3", "mono", Array.from({ length: 30 }, (_, i) => note(i, i, 0.8, 60)), "Tune");
    const names = [...Array.from({ length: 16 }, (_, i) => `vox ${i}`), "cor-anglais", "english horn", "clarinet"];
    const s = session([p], names);
    const c = sortFiles(s, map(s.files.map((f) => analysis(f.id, p, () => true)))).categories;
    // Two English horns are 10.5 %, one clarinet is not enough alone nor with its family.
    expect(c.map((x) => [x.name, x.files.length])).toEqual([["Tune: Vocals", 17], ["Tune: English horns", 2]]);
    const t = session([p], [...names.slice(0, 16), "cor-anglais", "clarinet 1", "oboe"]);
    expect(sortFiles(t, map(t.files.map((f) => analysis(f.id, p, () => true)))).categories.map((x) => [x.name, x.files.length])).toEqual([["Tune: Vocals", 16], ["Tune: Woodwinds", 3]]);
  });

  it("sort five thousand recordings while a person waits", () => {
    const p = part("p9", "poly", Array.from({ length: 500 }, (_, i) => note(i, i / 2, 0.9, 50 + (i * 7) % 24)), "Piano");
    const s = session([p], Array.from({ length: 5000 }, (_, i) => `take ${i} ${["piano", "vox", "gitar", ""][i % 4]}.wav`));
    const base = analysis("x", p, () => true);
    const a = map(s.files.map((f, i) => ({ ...base, id: f.id, level: -20 - (i % 97) / 10 })));
    const t = performance.now();
    expect(sortFiles(s, a).categories.reduce((n, c) => n + c.files.length, 0)).toBe(5000);
    expect(performance.now() - t).toBeLessThan(3000);
  });

  it("leave out what fits nothing, follow the user's word, and flag what needs a look", () => {
    const s = session([chords], ["a", "b", "c"]);
    const a = map([analysis("f0", chords, () => true), analysis("f1", chords, () => true, { fit: 0.3 }), analysis("f2", chords, () => true, { clean: true })]);
    const r = sortFiles(s, a);
    expect(r.loose.map((x) => x.id)).toEqual(["f1"]);
    expect(flagsOf(s, a.get("f2")!)).toHaveLength(1);
    expect(sortFiles({ ...s, rulings: { f1: { part: "p1" }, f2: { out: true } } }, a).categories[0]!.files.map((f) => f.id).sort()).toEqual(["f0", "f1"]);
  });

  it("flag a voice in which both networks together hear a machine", () => {
    const s = session([chords], ["vox"]);
    const flags = (more: Partial<Analysis>) => flagsOf(s, analysis("f0", chords, () => true, more)).map((f) => f.label);
    expect(flags({ voice: { nisqa: 4, dnsmos: 1 } })).toEqual(["Potential AI voice"]);
    // One of them alone, both a little, a singer through a telephone, and what nobody sings.
    const phone = { ...analysis("f0", null, () => false).sound!, wall: 4_000 };
    for (const none of [{ voice: { nisqa: 3, dnsmos: -3 } }, { voice: { nisqa: 0.2, dnsmos: 0.3 } }, { voice: { nisqa: 4, dnsmos: 1 }, sound: phone }, {}]) expect(flags(none)).toEqual([]);
  });
});

describe("plans", () => {
  const p = part("p1", "percussion", Array.from({ length: 40 }, (_, i) => note(i, i / 2, 0.1, i % 2 ? 38 : 36)), "Drums");
  const s = session([p], Array.from({ length: 40 }, (_, i) => `kit ${i}.wav`));
  const a = map(s.files.map((f, i) => analysis(f.id, p, () => true, {}, i === 0 ? 0 : i * 20)));
  const c = sortFiles(s, a).categories[0]!;

  it("take the rhythm from percussion unless told otherwise", () => {
    expect(rhythmOf(s, "s1", [c]).map((x) => x.id)).toEqual([c.id]);
    expect(rhythmOf({ ...s, rhythm: { s1: [] } }, "s1", [c])).toEqual([]);
    // A category sorted under another name is still its part's lead; a part that is gone leaves the choice open.
    expect(rhythmOf({ ...s, rhythm: { s1: ["p1|gone|x"] } }, "s1", [c]).map((x) => x.id)).toEqual([c.id]);
    expect(rhythmOf({ ...s, rhythm: { s1: ["p7|all|any"] } }, "s1", [c]).map((x) => x.id)).toEqual([c.id]);
    // Sessions from before had one lead or the word "midi".
    const old = (v: string) => readSession(JSON.stringify({ ...s, rhythm: { s1: v } }));
    expect([old("midi"), old("x")].map((r) => (r as Session).rhythm.s1)).toEqual([[], ["x"]]);
    expect(masterOf(s, c)).toEqual({ file: "f0" });
    const g = grooveOf(s.songs[0]!, [{ part: p, pieces: [{ from: 0, to: 5 * RATE, file: "f0" }, { from: 5 * RATE, to: 1e9, file: "f3" }] }], a);
    expect([g[1], g[g.length - 1]]).toEqual([0, 60]);
  });

  it("comp between marks, from tier 1, or with the others from tier 2 down", () => {
    expect(compOf(c, { marks: [100, 50], takes: { "50": "f4", "100": "gone" } }, 200)).toMatchObject([{ from: 0, to: 50, file: "f0" }, { from: 50, to: 100, file: "f4" }, { from: 100, to: 200, file: "f0" }]);
    expect(takesFor(c, false)).toEqual(["f0", "f1"]);
    expect(takesFor(c, true)[0]).toBe("f2");
  });

  it("keep a stretch's take when its marks are added, moved and removed", () => {
    const go = (e: ReturnType<typeof addMark>) => {
      if (!e.ok) throw new Error(e.reason);
      return e.session;
    };
    let t = go(setTake(s, c.id, 0, "f1", "Take"));
    t = go(addMark(t, c.id, 100_000));
    expect(t.categories[c.id]!.takes).toEqual({ "0": "f1", "100000": "f1" });
    t = go(setGains(t, c.id, new Map([[100_000, -3]])));
    t = go(setFade(t, c.id, 100_000, 24_000));
    t = go(setTake(t, c.id, 150_000, "f4", "Take"));
    t = go(moveMark(t, c.id, 100_000, 90_000));
    expect(compOf(c, t.categories[c.id], 200_000).map((x) => [x.from, x.file])).toEqual([[0, "f1"], [90_000, "f4"]]);
    // Its gain and crossfade came along.
    expect(compOf(c, t.categories[c.id], 200_000)).toMatchObject([{ gain: 0, fadeOut: 24_000 }, { gain: -3, fadeIn: 24_000 }]);
    expect(addMark(t, c.id, 90_100)).toMatchObject({ ok: false });
    expect(compOf(c, go(removeMark(t, c.id, 90_000)).categories[c.id], 200_000)).toEqual([{ from: 0, to: 200_000, file: "f1", gain: 0, fadeIn: 0, fadeOut: 0 }]);
  });

  it("pan as many files as asked, each its own way out, evenly to both sides", () => {
    const o = { share: 60, power: 1, seed: 3 };
    const many = { ...c, files: Array.from({ length: 400 }, (_, i) => ({ ...c.files[0]!, id: `x${i}`, tier: 1 + (i % 6) })) };
    const pans = (p: Partial<typeof o>) => [...pansOf([many], { ...o, ...p }).values()].map((u) => panAt(u, p.power ?? o.power));
    const away = pans({}).filter((x) => x !== 0);
    expect(Math.abs(away.length - 240)).toBeLessThanOrEqual(3);
    expect(Math.abs(away.filter((x) => x < 0).length - away.length / 2)).toBeLessThanOrEqual(3);
    // At 1 they lie evenly from left to right; at 0.01 all but a few are hard left or right.
    expect(away.filter((x) => Math.abs(x) < 0.5).length / away.length).toBeCloseTo(0.5, 1);
    expect(pans({ power: 0.01 }).filter((x) => x !== 0 && Math.abs(x) < 0.95).length).toBeLessThan(5);
    expect(new Set(away.map((x) => x.toFixed(6))).size).toBe(away.length);
    expect(pans({ share: 0 }).every((x) => x === 0)).toBe(true);
    expect(pans({ share: 100 }).filter((x) => x === 0)).toHaveLength(0);
    // The best file of every category does not end up on one side.
    const cats = Array.from({ length: 20 }, (_, i) => ({ id: `p${i}|all|kit`, files: many.files.slice(i * 20, i * 20 + 20) }));
    const best = [...pansOf(cats, { ...o, share: 100 }).values()].slice(0, 60);
    expect(Math.abs(best.filter((x) => x < 0).length - 30)).toBeLessThanOrEqual(3);
    expect(pansOf([c], o)).toEqual(pansOf([c], o));
  });

  it("make one stem of all ticked boxes, or split them by category and tier", () => {
    const d: typeof c = { ...c, id: "p2|all|kit", name: "Tune" };
    const make = (o: Partial<Session["out"]>, only: string | null = null) => stemsOf({ ...s, out: { ...s.out, tiers: { [c.id]: [2, 1], [d.id]: [1] }, ...o } }, { categories: [c, d], loose: [], out: [] }, only);
    expect(make({}).map((x) => [x.name, x.from.map((f) => f.files.length)])).toEqual([["One - Drums Drum kits, Tune - mix", [6, 2]]]);
    expect(make({ masters: { [d.id]: true } })[0]!.masters).toEqual([d.id]);
    expect(make({ byCategory: true }).map((x) => x.name)).toEqual(["One - Drums Drum kits - tier 1+2", "One - Tune - tier 1"]);
    expect(make({ byTier: true, masters: { [d.id]: true } }).map((x) => x.name)).toEqual(["One - Drums Drum kits, Tune - tier 1", "One - Drums Drum kits - tier 2", "One - Tune - lead"]);
    expect(make({ byTier: true, byCategory: true })).toHaveLength(3);
    expect(make({}, "another")).toHaveLength(0);
    // Sessions from before keep their boxes and how many files were panned.
    const old = readSession(JSON.stringify({ ...s, out: { tiers: { [c.id]: [1] }, join: "box", left: 20, right: 30, amount: 0.5 } }));
    expect(typeof old === "object" && old.out).toMatchObject({ tiers: { [c.id]: [1] }, byCategory: true, byTier: true, share: 50 });
  });

  it("skip steps that mean nothing for a part, and nudge drums less", () => {
    expect(stepsFor("percussion")).not.toContain("pitch");
    expect(stepsFor("poly")).not.toContain("ride");
    expect(chainOf(s, c.id, "percussion").phase.most).toBe(2);
    expect(chainOf({ ...s, categories: { [c.id]: { chain: { phase: { most: 5 } } } } }, c.id, "percussion").phase.most).toBe(5);
  });

  it("give leads a chain of their own, and every tier of a summed part one pitch mode", () => {
    expect([chainOf(s, c.id, "mono").pitch.mode, chainOf(s, c.id, "mono", "lead").pitch.mode]).toEqual(["pivot", "wow"]);
    const lead = chainOf(s, c.id, "mono", "lead");
    expect([lead.gate.on, lead.shape.on, lead.phase.on, lead.noise.on]).toEqual([false, false, false, true]);
    expect(stepsFor("mono", "lead")).toEqual(["cut", "top", "noise", "pitch", "time", "ride"]);
    const e = setChain(s, null, "lead", "noise", { reduction: 6 }, "Set");
    expect(e.ok && [chainOf(e.session, c.id, "mono", "lead").noise.reduction, chainOf(e.session, c.id, "mono").noise.reduction]).toEqual([6, 18]);
    // Sessions from before had a mode for each tier, and one chain for both.
    const { leadChain: _, ...old } = { ...s, chain: { pitch: { modes: ["dip"], intensity: 0.4 }, shape: { on: false } }, categories: { [c.id]: { chain: { noise: { reduction: 9 } } } } };
    const now = readSession(JSON.stringify(old)) as Session;
    expect(now.leadChain).toEqual({ pitch: { intensity: 0.4 } });
    expect(chainOf(now, c.id, "mono").pitch).toEqual({ on: true, mode: "pivot", intensity: 0.4, speed: 0.7 });
    expect([chainOf(now, c.id, "mono", "lead").noise.reduction, chainOf(now, c.id, "mono").shape.on]).toEqual([9, false]);
    expect(readSession(JSON.stringify(now))).toEqual(now);
  });

  it("send a lead to the parts that are told so", () => {
    const d: typeof c = { ...c, id: "p2|all|kit", name: "Tune" };
    const go = (e: Edit) => (e.ok ? e.session : s);
    expect(feedOf(s, d, [c, d])).toBe(d);
    const t = go(setKeyOf(s, d.id, c.id, "Send"));
    expect(feedOf(t, d, [c, d])).toBe(c);
    // One that is gone gives way to its own; none is none.
    expect(feedOf(t, d, [d])).toBe(d);
    expect(feedOf(go(setKeyOf(t, d.id, null, "None")), d, [c, d])).toBeNull();
    expect(go(setKeyOf(t, d.id, undefined, "Own")).categories[d.id]).toEqual({});
  });

  it("leave something of a take between two Magic crossfades", () => {
    const m = { pitch: true, phase: true, blend: true, cap: 5 };
    const [a, b, end] = [48_000, 72_001, 200_000];
    const p = compOf(c, { marks: [a, b], magic: { [a]: m, [b]: m }, fades: { [a]: 24_001, [b]: 24_001 } }, end);
    expect(p[1]!.to - p[1]!.from - p[1]!.fadeIn / 2 - p[1]!.fadeOut / 2).toBeGreaterThanOrEqual(192);
    expect(p[1]!.fadeIn).toBe(p[0]!.fadeOut);
    expect(p[1]!.fadeIn % 2).toBe(0);
  });

  it("take out of a part what its lead uses, only when there is a lead", () => {
    expect(promotes(s, c)).toBe(false);
    expect(promotes({ ...s, out: { ...s.out, masters: { [c.id]: true } } }, c)).toBe(true);
    const comp: Session = { ...s, categories: { [c.id]: { lead: true, master: { comp: true } } } };
    expect(promotes(comp, c)).toBe(true);
    expect(promotes({ ...comp, out: { ...comp.out, promote: false } }, c)).toBe(false);
    const x = (from: number, to: number, file: string) => ({ from, to, file });
    expect([...promotedOf([x(0, 10, "a"), x(10, 20, "a"), x(20, 30, "b"), x(30, 40, "a")])]).toEqual([["a", [[0, 20], [30, 40]]], ["b", [[20, 30]]]]);
  });

  it("call stems what the user calls them, whatever is ticked", () => {
    const make = (tiers: readonly number[], names: Record<string, string>) => stemsOf({ ...s, out: { ...s.out, byTier: true, tiers: { [c.id]: tiers }, names } }, { categories: [c], loose: [], out: [] });
    const key = make([1], {})[0]!.key;
    expect(make([1, 2], { [key]: " My / kit " }).map((x) => x.name)).toEqual(["My kit", "One - Drums Drum kits - tier 2"]);
    expect(make([1], { [key]: "" })[0]!.name).toBe("One - Drums Drum kits - tier 1");
    expect(make([1, 2], { [key]: "Kit", [make([2], {})[0]!.key]: "kit" }).map((x) => x.name)).toEqual(["Kit", "kit (2)"]);
    // Nor does the number make a name that is taken.
    const [two, three] = [make([2], {})[0]!.key, make([3], {})[0]!.key];
    expect(make([1, 2, 3], { [key]: "Same (2)", [two]: "Same", [three]: "Same" }).map((x) => x.name)).toEqual(["Same (2)", "Same", "Same (3)"]);
  });

  it("keep a Magic crossfade on its line", () => {
    const go = (e: Edit) => {
      if (!e.ok) throw new Error(e.reason);
      return e.session;
    };
    let t = go(addMark(s, c.id, 100_000));
    t = go(setMagic(t, c.id, 100_000, {}, 33_600));
    t = go(setMagic(t, c.id, 100_000, { phase: false }));
    t = go(moveMark(t, c.id, 100_000, 90_000));
    expect(compOf(c, t.categories[c.id], 200_000)[1]).toMatchObject({ from: 90_000, fadeIn: 33_600, magic: { pitch: true, phase: false, blend: true, cap: 5 } });
    expect(compOf(c, go(setMagic(t, c.id, 90_000, null)).categories[c.id], 200_000)[1]).toEqual({ from: 90_000, to: 200_000, file: "f0", gain: 0, fadeIn: 480, fadeOut: 0 });
    expect(setMagic(t, c.id, 5, {})).toMatchObject({ ok: false });
  });
});

describe("MIDI and edits", () => {
  // Format 0: tempo 100, a line on channel 1 with a bend, and drums on channel 10.
  const track = [0, 0xff, 0x51, 3, 0x09, 0x27, 0xc0, 0, 0xe0, 0, 0x50, 0, 0x90, 60, 100, 0, 0x99, 36, 127, 0x83, 0x60, 0x80, 60, 0, 0, 0x89, 36, 0, 0, 0xe0, 0, 0x40, 0, 0x90, 62, 64, 0x83, 0x60, 62, 0, 0, 0xff, 0x2f, 0];
  const bytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, track.length, ...track]);

  it("reads velocity, bends, drums and tempo", () => {
    const m = readMidi(bytes);
    if (typeof m === "string") throw new Error(m);
    expect(m.tracks.map((t) => [t.drums, t.notes.length, guessKind(t)])).toEqual([[false, 2, "mono"], [true, 1, "percussion"]]);
    expect(m.tracks[0]!.notes[0]).toMatchObject({ on: 0, key: 60, fine: 50 });
    expect(m.tracks[0]!.notes[1]!.on).toBeCloseTo(0.6, 6);
    expect(readMidi(new Uint8Array(20))).toContain("no MIDI header");
  });

  it("adds parts, tunes them, refuses in words, and goes back a step at a time", () => {
    const m = readMidi(bytes);
    if (typeof m === "string") throw new Error(m);
    const h = new History(newSession("Test"));
    const one = addSong(h.now, "One");
    if (!one.ok) throw new Error(one.reason);
    h.push(one.session, one.name);
    expect(addSong(h.now, "one")).toMatchObject({ ok: false });
    const two = addMidi(h.now, "s1", m, "tune.mid");
    if (!two.ok) throw new Error(two.reason);
    h.push(two.session, two.name);
    const p = h.now.parts[0]!;
    expect(h.now.songs[0]!.beats[1]).toBe(28_800);
    expect(tuned([note(1, 0, 1, 64)], 0, new Set())[0]!.fine).toBeCloseTo(-13.7, 1);
    const g = withGlide([note(1, 0, 1, 60), note(2, 1, 1, 64)], 1, 100, RATE);
    expect(g[0]).toMatchObject({ glide: { length: 4800, offset: -2400 } });
    expect(withGlide([note(1, 0, 1, 60)], 1, 100, RATE)).toContain("no next note");
    expect(changePart(h.now, p.id, { notes: [{ ...p.notes[0]!, start: -5 }] }, "Move")).toMatchObject({ ok: false });
    expect(h.undo()).toBe("Add 2 tracks");
    expect(h.now.parts).toHaveLength(0);
    expect(h.redo()).toBe("Add 2 tracks");
    expect(readSession(JSON.stringify(h.now))).toEqual(h.now);
    expect(readSession("{")).toContain("damaged");
  });

  it("keep a song's time and places through edits", () => {
    const song = { id: "s1", name: "A", beats: Array.from({ length: 65 }, (_, i) => i * 24_000), perBar: 4 };
    const part: Part = { id: "p1", song: "s1", label: "D", kind: "percussion", hue: 0, notes: Array.from({ length: 64 }, (_, i) => note(i, i / 2, 0.2, 36)) };
    let s: Session = { ...newSession("T"), songs: [song], parts: [part], rulings: { f1: { places: [0, 96_000], on: "p1" }, f2: { places: [5], on: "p9" } } };
    const go = (e: Edit) => {
      if (!e.ok) throw new Error(e.reason);
      return e.session;
    };
    // Tempo after tempo, a steady song stays steady, and its chosen places go along.
    const fast = go(setTempo(s, "s1", 240));
    expect(fast.rulings.f1!.places).toEqual([0, 48_000]);
    let t = s;
    for (const bpm of [97, 140, 93, 160, 71, 180, 60, 133.33]) t = go(setTempo(t, "s1", bpm));
    expect(tempoOf(t.songs[0]!, RATE).steady).toBe(true);
    // Without its first note, the part begins later and the places stay where they were.
    const cut = go(changePart(s, "p1", { notes: part.notes.slice(1) }, "Delete"));
    expect(cut.rulings).toMatchObject({ f1: { places: [-24_000, 72_000] }, f2: { places: [5] } });
    expect(go(changePart(s, "p1", { notes: part.notes.map((n) => ({ ...n, start: n.start + 100 })) }, "Move")).rulings).toEqual(s.rulings);
    // In 7/8 the magnet has eighths, and so every bar line.
    s = go(setMeter(s, "s1", { beats: 7, unit: 8 }));
    expect(onBeat(s.songs[0]!, 10.4 * 24_000)).toBe(10.5 * 24_000);
    expect(byBeats(s.songs[0]!, 0, 3.4 * 24_000)).toBe(3.5 * 24_000);
    // Lines stay inside the song.
    const c = "p1|all|kit";
    const lined = go(addMark(s, c, 96_000));
    expect(moveMark(lined, c, 96_000, 1e9)).toMatchObject({ ok: false });
    expect(addMark(lined, c, 1e9)).toMatchObject({ ok: false });
    // One chord typed over with a line of them.
    s = go(typeChords(go(setMeter(s, "s1", { beats: 4, unit: 4 })), "s1", 0, "C F"));
    s = go(typeChords(s, "s1", 0, "Am Dm", s.songs[0]!.chords![0]!.id));
    expect(s.songs[0]!.chords!.map((x) => [x.symbol, x.start])).toEqual([["Am", 0], ["Dm", 96_000]]);
    expect(readSession(JSON.stringify({ ...s, out: { join: "box" } }))).toMatchObject({ out: { byCategory: true, byTier: true } });
    expect(readSession(JSON.stringify({ ...s, out: { join: "category" } }))).toMatchObject({ out: { byCategory: false, byTier: false } });
  });
});

describe("quantize", () => {
  // 120 beats a minute, a sixteenth is 6,000 samples.
  const song = { id: "s1", name: "One", beats: [0, 24_000], perBar: 4 };
  const eighths = (off = 0, kind: Part["kind"] = "mono") => part("p1", kind, Array.from({ length: 16 }, (_, i) => note(i, i / 4 + (i % 2 ? off : 0), 0.25 - (i % 2 ? off : -off), 60 + i)));
  const of = (p: Part, x = {}): Session => ({ ...session([p], []), songs: [{ ...song, ...x }] });
  const go = (s: Session, div: number, strength = 1, picked?: Set<number>) => {
    const e = quantize(s, "s1", s.parts, div, strength, picked);
    if (!e.ok) throw new Error(e.reason);
    return { ...e, notes: e.session.parts[0]!.notes };
  };

  it("moves straight notes to a swung grid, and swung ones to a straight one", () => {
    const swung = go(of(eighths(), { swing: 2 / 3 }), 2);
    expect(swung.notes.slice(0, 4).map((n) => n.start)).toEqual([0, 16_000, 24_000, 40_000]);
    expect(swung).toMatchObject({ moved: 8, furthest: 4_000, kept: 0, name: "Quantize · p1" });
    // A joined line stays joined.
    expect(swung.notes.slice(0, 15).every((n, i) => n.start + n.length === swung.notes[i + 1]!.start)).toBe(true);
    // Notes written with their swing are at home there, and go back to straight.
    expect(quantize(swung.session, "s1", swung.session.parts, 2)).toMatchObject({ ok: false });
    expect(swingOf(swung.session.songs[0]!, swung.notes, 2)).toBeCloseTo(2 / 3, 1);
    expect(go(of({ ...eighths(), notes: swung.notes }), 2).notes.map((n) => n.start)).toEqual(eighths().notes.map((n) => n.start));
  });

  it("goes halfway, takes only the picked notes, and never puts two on one line", () => {
    expect(go(of(eighths(), { swing: 2 / 3 }), 2, 0.5).notes[1]!.start).toBe(14_000);
    const one = go(of(eighths(), { swing: 2 / 3 }), 2, 1, new Set([3]));
    expect(one.notes.filter((n, i) => n.start !== eighths().notes[i]!.start).map((n) => n.id)).toEqual([3]);
    // Two notes near one line: the nearer has it, the other stays.
    const two = go(of(part("p1", "mono", [note(1, 0.51, 0.02, 60), note(2, 0.56, 0.1, 62)])), 1);
    expect([two.notes.map((n) => n.start), two.kept]).toEqual([[24_000, 26_880], 1]);
    // A picked note never passes one that is not picked.
    const near = part("p1", "mono", [note(1, 0.525, 0.125, 60), note(2, 0.65, 0.2, 62)]);
    expect(quantize(of(near), "s1", [near], 1, 1, new Set([2]))).toMatchObject({ ok: false });
    // In a chord every key goes to the line.
    expect(go(of(part("p1", "poly", [note(1, 0.51, 0.4, 60), note(2, 0.52, 0.4, 64)])), 1).notes.map((n) => n.start)).toEqual([24_000, 24_000]);
    expect(quantize(of(eighths()), "s1", [eighths()], 0)).toMatchObject({ ok: false });
  });
});

describe("the groove", () => {
  const song = { id: "s1", name: "One", beats: [0, 24_000], perBar: 4 };
  const drums = part("d", "percussion", Array.from({ length: 32 }, (_, i) => note(i, i / 4, 0.1, 42)));
  const bass = part("b", "mono", Array.from({ length: 32 }, (_, i) => note(i, i / 2, 0.4, 40)));
  const all = (file: string) => [{ from: 0, to: 1e9, file }];
  const say = (id: string, p: Part, late: (n: Note, i: number) => number) => {
    const a = analysis(id, p, () => true);
    return { ...a, reads: a.reads.map((v, i) => (i % PER_NOTE === 2 ? late(p.notes[Math.floor(i / PER_NOTE)]!, Math.floor(i / PER_NOTE)) : v)) };
  };

  it("keeps swing that comes and goes, and drops one wild hit", () => {
    const g = grooveOf(song, [{ part: drums, pieces: all("d") }], map([say("d", drums, (_, i) => (i === 10 ? 3_500 : i % 2 ? 3_000 : 0))]));
    const late = [...g].filter((_, i) => i % 2);
    expect(late).toEqual(late.map((_, i) => (i % 2 ? 3_000 : 0)));
    // The MIDI and the grid lie there too: the off-beat eighths swing as the drums do.
    expect(playedPart(drums, g).notes.slice(4, 8).map((n) => n.start)).toEqual([48_000, 63_000, 72_000, 87_000]);
    const t = playedSong(song, g);
    expect([sampleAt(t, 2.5), beatAt(t, 63_000), snap(t, 61_000, 2)]).toEqual([63_000, 2.5, 63_000]);
  });

  it("lets the second lead fill in where the first is silent, in the first one's feel", () => {
    // The drums stop at 8 s and play 480 late; the bass goes on, 960 behind them, and drags at the end.
    const a = map([say("d", drums, () => 480), say("b", bass, (n) => (n.start < 12 * RATE ? 1_440 : 2_400))]);
    const g = grooveOf(song, [{ part: drums, pieces: all("d") }, { part: bass, pieces: all("b") }], a);
    const at = (sec: number) => played(g, sec * RATE) - sec * RATE;
    expect([at(1), at(7.5), at(10), at(14)]).toEqual([480, 480, 480, 1_440]);
    // With the bass first it sets the feel, and the drums fill nothing.
    const other = grooveOf(song, [{ part: bass, pieces: all("b") }, { part: drums, pieces: all("d") }], a);
    expect([played(other, RATE) - RATE, other.length / 2]).toEqual([1_440, 32]);
    expect(grooveOf(song, [], a)).toHaveLength(0);
  });

  it("finds a written place again, and leaves notes nobody moved as they were written", () => {
    const g = grooveOf(song, [{ part: drums, pieces: all("d") }], map([say("d", drums, (_, i) => (i % 2 ? 2_000 : -500))]));
    for (const x of [0, 5_000, 13_333, 100_001, 380_000, 900_000]) expect(fromPlayed(g, played(g, x))).toBeCloseTo(x, 3);
    const seen = playedPart(bass, g).notes;
    expect(writtenNotes(bass, g, seen)).toEqual(bass.notes);
    const moved = writtenNotes(bass, g, seen.map((n) => (n.id === 3 ? { ...n, start: Math.round(played(g, 60_000)) } : n)));
    expect(Math.abs(moved[3]!.start - 60_000)).toBeLessThanOrEqual(1);
    expect(moved[3]!.length).toBe(bass.notes[3]!.length);
    // Stretched at its end, a note starts where it did, also the one the groove would put before the song.
    const long = writtenNotes(bass, g, seen.map((n) => (n.id === 0 ? { ...n, length: n.length + 2_000 } : n)));
    expect([long[0]!.start, long[0]!.length > bass.notes[0]!.length]).toEqual([0, true]);
  });

  it("gives a hit beside a mark to the take that plays it", () => {
    const a = map([say("x", drums, () => 3_000), say("y", drums, () => 2_900)]);
    const g = grooveOf(song, [{ part: drums, pieces: [{ from: 0, to: 98_000, file: "x" }, { from: 98_000, to: 1e9, file: "y" }] }], a);
    expect(g[g.indexOf(96_000) + 1]).toBe(2_900);
  });
});
