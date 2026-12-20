import { describe, expect, it } from "vitest";
import { addEffect, addSource, addTrack, chordStrings, createProject, followSchedule, parseChord, placeClip, setChords, type Edit, type Project } from "./index.ts";

// Owner's list, 2026-12-20: Bloom's "Follow chords".
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
const chord = (symbol: string, from: number, to: number) => ({ from, to, ...parseChord(symbol)! });
const named = (s: string) => [...s].flatMap((x, k) => (x === "1" ? [k] : []));

describe("Follow chords", () => {
  it("a chord's strings are every string of its notes, A0 to C8, bass included", () => {
    // A major: A, C#, E. A0 is string 0, C#1 string 4, E1 string 7.
    const a = chordStrings(parseChord("A")!);
    expect(named(a).slice(0, 3)).toEqual([0, 4, 7]);
    expect(named(a).length).toBe(8 + 7 + 7);
    // A bass outside the chord rings too: C/D adds every D string.
    expect(named(chordStrings(parseChord("C/D")!)).length).toBe(named(chordStrings(parseChord("C")!)).length + 7);
  });

  it("A major then A minor keeps A and E on, takes C# off and puts C on; an empty stretch turns every string off", () => {
    const sch = followSchedule([chord("A", 0, 100), chord("Am", 100, 200)], 0, 300);
    expect(sch.map((e) => e.at)).toEqual([0, 100, 200]);
    const [maj, min, gap] = sch.map((e) => e.strings);
    const common = named(maj!).filter((k) => min![k] === "1");
    expect(common.every((k) => [0, 7].includes(k % 12))).toBe(true); // A (0) and E (7) strings
    expect(named(maj!).filter((k) => min![k] !== "1").every((k) => k % 12 === 4)).toBe(true); // C#
    expect(named(min!).filter((k) => maj![k] !== "1").every((k) => k % 12 === 3)).toBe(true); // C
    expect(gap).toBe("0".repeat(88));
    // A buffer starting before the first chord opens with every string off.
    expect(followSchedule([chord("A", 50, 100)], 0, 100)[0]).toEqual({ at: 0, strings: "0".repeat(88) });
  });

  it("a new Bloom follows the chord lane when it holds chords, and not when it is empty", () => {
    let p = ok(addSource(createProject(48_000), { name: "V", fingerprint: "v", length: 48_000 as never, channels: 1 }));
    p = ok(addTrack(p, "V"));
    p = ok(placeClip(p, p.tracks[0]!.id, p.pool[0]!.id, 0));
    const id = p.tracks[0]!.clips[0]!.id;
    const loomOf = (q: Project) => (q.tracks[0]!.clips[0]!.effects[0] as { loom?: { follow?: boolean } }).loom;
    expect(loomOf(ok(addEffect(p, id, "bloom")))?.follow).toBeUndefined();
    const withChords = ok(setChords(p, [{ id: "k1", start: 0, length: 48_000, symbol: "Am" }]));
    expect(loomOf(ok(addEffect(withChords, id, "bloom")))?.follow).toBe(true);
  });
});
