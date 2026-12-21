import { describe, expect, it } from "vitest";
import { EXAMPLE_VOICES, exampleBeat, exampleProject } from "./example.ts";
import { createProject, MASTER_ID } from "./index.ts";

const sounds = EXAMPLE_VOICES.map((voice, i) => ({ voice, fingerprint: `f${i}`, length: 33 * 28_800, channels: 1 }));

describe("the example song", () => {
  it("is four named, coloured channels with a keyed Compressor, an EQ, a Reverb aux, a ride and chords", () => {
    const r = exampleProject(48_000, sounds);
    if (!r.ok) throw new Error(r.reason);
    const p = r.project;
    expect(p.tracks.map((t) => t.name)).toEqual(["Kick", "Bass", "Keys", "Hats"]);
    expect(new Set(p.tracks.map((t) => t.hue)).size).toBe(4);
    expect(p.tracks.every((t) => (t.out ?? MASTER_ID) === MASTER_ID || t.out === undefined)).toBe(true);
    const bass = p.tracks[1]!;
    const comp = bass.modules.find((m) => m.kind === "comp");
    expect(comp && "key" in comp ? comp.key : null).toBe(p.tracks[0]!.id);
    expect(p.tracks[2]!.modules.some((m) => m.kind === "eq")).toBe(true);
    expect(p.auxes[0]!.name).toBe("Room");
    expect(p.auxes[0]!.modules.some((m) => m.kind === "reverb")).toBe(true);
    expect(p.tracks[2]!.sends[0]!.aux).toBe(p.auxes[0]!.id);
    expect(p.tracks[2]!.lanes[0]!.passes[0]!.length).toBe(4);
    expect((p.chords ?? []).map((c) => c.symbol)).toEqual(["Am", "F", "C", "G", "Am", "F", "C", "G"]);
    expect(p.version).toBe(0);
  });

  it("refuses, naming the sound, when one is missing", () => {
    const r = exampleProject(48_000, sounds.slice(0, 3));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("Hats");
  });

  it("uses a whole-sample beat at the straight tempo", () => {
    expect(exampleBeat(createProject(48_000))).toBe(28_800);
  });
});

describe("the example's beats", () => {
  it("fall on the grid's own samples, or the example is refused", () => {
    expect(exampleProject(44_100, sounds).ok).toBe(true);
    expect(exampleProject(8_001, sounds).ok).toBe(false);
  });
});
