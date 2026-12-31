import { describe, expect, it } from "vitest";
import { newSession, setKeyOf, sortFiles, type Analysis, type Edit, type Note, type Part, type Session } from "@md/ledley";
import { partKey, planCategory } from "./plan.ts";

const RATE = 48_000;
const part = (id: string, kind: Part["kind"], key: number): Part => ({ id, song: "s1", label: id, kind, hue: 0, notes: Array.from({ length: 8 }, (_, i): Note => ({ id: i + key * 100, start: i * RATE, length: RATE / 2, key, fine: 0, velocity: 0.8 })) });
const [kit, bass] = [part("Kit", "percussion", 36), part("Bass", "mono", 40)];
const read = (id: string, p: Part, late: (i: number) => number, heard: (i: number) => boolean = () => true): Analysis => ({
  id, part: p.id, of: partKey(p), offset: 0, octave: 0, fit: 0.9, rival: 0, next: null, seconds: 10, level: -20, floor: -70, clips: 0, air: 25, follows: 0.9, clean: false, comb: 0, lufs: -20,
  reads: p.notes.flatMap((_, i) => (heard(i) ? [1, 1, late(i), 0, -20, 100] : [1, 0, null, null, -90, 0])),
});
const s: Session = { ...newSession("T"), songs: [{ id: "s1", name: "One", beats: Array.from({ length: 33 }, (_, i) => (i * RATE) / 2), perBar: 4 }], parts: [kit, bass], files: ["kit.wav", "bass.wav"].map((n, i) => ({ id: `f${i}`, path: n, name: n, size: 1, modified: 1 })) };
const analyses = new Map([read("f0", kit, () => 480, (i) => i < 5), read("f1", bass, (i) => (i < 5 ? 0 : 1500))].map((a) => [a.id, a]));
const go = (x: Session, e: Edit) => (e.ok ? e.session : x);
const plans = (x: Session) => {
  const sorted = sortFiles(x, analyses);
  return sorted.categories.map((c) => planCategory(x, sorted, analyses, 1, c));
};

describe("plans", () => {
  it("let two parts be matched to each other's leads", () => {
    const [a, b] = plans(s).map((p) => p.category.id) as [string, string];
    const both = plans(go(s, setKeyOf(go(s, setKeyOf(s, a, b, "Send")), b, a, "Send")));
    expect(both.map((p) => p.files[0]!.job.lead)).toEqual([both[1]!.lead, both[0]!.lead]);
    // What a lead is matched to changes nothing in the lead.
    expect(both.map((p) => p.lead)).toEqual(plans(s).map((p) => p.lead));
  });

  it("name a summed file by where its notes are heard, also when it sets the groove itself", () => {
    const [a, b] = plans(s).map((p) => p.category.id) as [string, string];
    const [one, two] = [{ ...s, rhythm: { s1: [a] } }, { ...s, rhythm: { s1: [a, b] } }].map((x) => plans(x)[0]!);
    const at = (p: typeof one) => p!.files[0]!.job.moved.notes.map((n) => n.start);
    expect(at(one)).not.toEqual(at(two));
    expect(one!.files[0]!.out).not.toBe(two!.files[0]!.out);
    expect(one!.takes[0]!.out).toBe(two!.takes[0]!.out);
  });
});
