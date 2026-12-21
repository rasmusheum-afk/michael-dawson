// Version 8 (owner's list): "Automation in binaural should link to stereo; when in binaural, the
// source moves from being closer to the right ear, to being closer to the left ear, this should
// correspond to a regular left-right pan in stereo – if, and only if linked."
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addMotionLane, addSource, addTrack, createProject, placeClip, setMotionPoints, setPanPlusLink, type Edit, type Project } from "@md/project";
import { renderMix, type SourceAudio } from "./mix.ts";
import { panLaneKey } from "./panner.ts";

const FS = 48_000;
const NS = 2 * FS;
let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function session(link: 0 | 1): { p: Project; sources: Map<string, SourceAudio> } {
  let p = createProject(FS);
  const s = addSource(p, { name: "v.wav", fingerprint: "v", length: NS as never, channels: 1 });
  p = ok(s);
  const a = addTrack(p, "Voice");
  p = ok(a);
  const id = a.ok ? a.id! : "";
  p = ok(placeClip(p, id, s.ok ? s.id! : "", 0));
  p = ok(addMotionLane(p, id));
  // A pass from the right ear to the left ear over the two seconds.
  p = ok(setMotionPoints(p, id, [{ az: 90, el: 0, dist: 1.2, at: 0 as never }, { az: -90, el: 0, dist: 1.2, at: (NS - 1) as never }]));
  if (link === 0) p = ok(setPanPlusLink(p, id, "pos", 0));
  const dc = new Float32Array(NS).fill(0.5);
  return { p, sources: new Map([[s.ok ? s.id! : "", { channels: [engine.load(dc)] }]]) };
}

const energy = (x: Float32Array, a: number, b: number) => {
  let e = 0;
  for (let i = a; i < b; i++) e += x[i]! * x[i]!;
  return e;
};

describe("a linked Motion pass pans in Stereo", () => {
  it("linked: right ear to left ear is a pan from right to left", () => {
    const { p, sources } = session(1);
    const m = renderMix(engine, p, sources, 0, NS);
    const q = NS / 8;
    expect(energy(m.r, 0, q)).toBeGreaterThan(10 * energy(m.l, 0, q));
    expect(energy(m.l, NS - q, NS)).toBeGreaterThan(10 * energy(m.r, NS - q, NS));
    // The middle is near the centre.
    const mid = [NS / 2 - 1000, NS / 2 + 1000] as const;
    expect(Math.abs(energy(m.l, ...mid) - energy(m.r, ...mid)) / energy(m.l, ...mid)).toBeLessThan(0.1);
    // The cache key names the pass, so a new pass renders afresh.
    expect(JSON.stringify(panLaneKey(p, p.tracks[0]!))).toContain("\"az\":90");
  });
  it("unlinked: the pass moves only the Binaural render; Stereo stays where the pan is", () => {
    const { p, sources } = session(0);
    const m = renderMix(engine, p, sources, 0, NS);
    for (const [a, b] of [[0, NS / 8], [NS - NS / 8, NS]] as const) {
      const l = energy(m.l, a, b), r = energy(m.r, a, b);
      expect(Math.abs(l - r) / l).toBeLessThan(1e-6);
    }
  });
});
