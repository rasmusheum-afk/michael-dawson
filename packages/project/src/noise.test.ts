// The Noise editor's areas after the owner's spectrogram noise editor artifact
// (docs/spec/modules/noise-editor.md): at most 12, as the artifact draws; a thirteenth is refused
// in words and changes nothing, while a project from before the cap keeps its areas and can still
// move and delete them.
import { describe, expect, it } from "vitest";
import { addSource, addTrack, placeClip } from "./edits.ts";
import { NOISE_MAX_AREAS, addEffect, setNoiseAreas } from "./desk.ts";
import { createProject, samples, type Edit, type NoiseArea, type NoiseModule, type Project } from "./index.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function withNoise(): { p: Project; clip: string; id: string } {
  let p = createProject(48_000);
  const t = addTrack(p, "Room");
  p = ok(t);
  const s = addSource(p, { name: "room", fingerprint: "r", length: samples(480_000), channels: 2 });
  p = ok(s);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", samples(0));
  p = ok(c);
  const clip = c.ok ? c.id! : "";
  const m = addEffect(p, clip, "noise");
  p = ok(m);
  return { p, clip, id: m.ok ? m.id! : "" };
}

const area = (i: number): NoiseArea => ({ kind: i % 3 === 0 ? "treat" : "noise", from: samples(i * 10_000), to: samples(i * 10_000 + 5_000), low: 20, high: 22_000 });
const noise = (p: Project) => p.tracks[0]!.clips[0]!.effects.find((m) => m.kind === "noise") as NoiseModule;

describe("the Noise editor's areas", () => {
  it("holds 12 and refuses a thirteenth in words, changing nothing", () => {
    const { p, clip, id } = withNoise();
    expect(NOISE_MAX_AREAS).toBe(12);
    const twelve = Array.from({ length: 12 }, (_, i) => area(i));
    const q = ok(setNoiseAreas(p, clip, id, twelve));
    expect(noise(q).areas).toHaveLength(12);
    const r = setNoiseAreas(q, clip, id, [...twelve, area(12)]);
    expect(r).toEqual({ ok: false, reason: "The Noise editor holds 12 areas at most. Delete one to draw another." });
  });

  it("lets a project from before the cap keep, move and delete its areas", () => {
    const { p, clip, id } = withNoise();
    const fourteen = Array.from({ length: 14 }, (_, i) => area(i));
    // As a project saved before the cap holds them.
    const old: Project = { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, effects: c.effects.map((m) => (m.kind === "noise" ? { ...m, areas: fourteen } : m)) })) })) };
    const moved = fourteen.map((a, i) => (i === 3 ? { ...a, from: samples(a.from + 100), to: samples(a.to + 100) } : a));
    expect(noise(ok(setNoiseAreas(old, clip, id, moved))).areas[3]!.from).toBe(30_100);
    expect(noise(ok(setNoiseAreas(old, clip, id, fourteen.slice(1)))).areas).toHaveLength(13);
  });
});
