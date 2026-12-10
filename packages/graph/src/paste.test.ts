import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addSource, addTrack, copyArea, createProject, pasteAt, placeClip, replaceTrack, type Edit, type Project } from "@md/project";
import { freeTrack, renderTrack, type SourceAudio } from "./mix.ts";

// A copy pasted on another channel plays the same samples as the audio it was copied from (owner's
// notes, 2026-12-10: "doesn't copy the exact same audio"), before either channel's modules: a
// whole clip with its fades and gain bit for bit, a render's held edges kept with no second fade,
// and a span cut from inside a clip equal but for the short fades at its two cut edges.

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const R = 48_000;
const FADE = 480; // DEFAULT_FADE_MS, 10 ms

function ok<T extends Edit>(e: T): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** A signal with no repeats, so any offset in the paste shows: a seeded walk through the engine's sine. */
function signal(n: number): Float32Array {
  const a = new Float32Array(n);
  let s = 12_345;
  for (let i = 0; i < n; i++) {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    a[i] = 0.4 * engine.sine(i, 180 + (i % 977), R) + 0.1 * (s / 2_147_483_648 - 0.5);
  }
  return a;
}

function setup(): { p: Project; sources: Map<string, SourceAudio> } {
  let p = createProject(R);
  const s = addSource(p, { name: "Vox", fingerprint: "v", length: (6 * R) as never, channels: 1 });
  p = ok(s);
  p = ok(addTrack(p, "Vox"));
  p = ok(addTrack(p, "Gtr"));
  p = ok(placeClip(p, p.tracks[0]!.id, (s as { id: string }).id, R));
  // A clip gain and a long fade-in of its own, so both must travel with the copy.
  const t = p.tracks[0]!;
  p = replaceTrack(p, 0, { ...t, clips: t.clips.map((c) => ({ ...c, gain: 0.7, fadeIn: 2_400 as never })) });
  return { p, sources: new Map([[(s as { id: string }).id, { channels: [engine.load(signal(6 * R))] }]]) };
}

function same(p: Project, sources: Map<string, SourceAudio>, fromA: number, fromB: number, n: number, skip = 0): void {
  const a = renderTrack(engine, p, p.tracks[0]!, sources, fromA, n);
  const b = renderTrack(engine, p, p.tracks[1]!, sources, fromB, n);
  try {
    const x = engine.read(a.l);
    const y = engine.read(b.l);
    let diff = 0;
    for (let i = skip; i < n - skip; i++) if (x[i] !== y[i]) diff++;
    expect(diff).toBe(0);
  } finally {
    freeTrack(engine, a);
    freeTrack(engine, b);
  }
}

describe("a paste on another channel plays the copied audio", () => {
  it("a whole clip, with its gain and fades, bit for bit", () => {
    const { p, sources } = setup();
    const c = p.tracks[0]!.clips[0]!;
    const cb = copyArea(p, 0, 0, c.start, c.start + c.length);
    if (!cb.ok) throw new Error(cb.reason);
    const T = 3 * R + 1_234;
    const q = ok(pasteAt(p, cb.clipboard, 1, T));
    same(q, sources, c.start, T, c.length);
  });

  it("a render's held edges stay held: no second fade on the copy", () => {
    const { p: p0, sources } = setup();
    const t = p0.tracks[0]!;
    const p = replaceTrack(p0, 0, { ...t, clips: t.clips.map((c) => ({ ...c, fadeIn: null, held: { in: c.sourceStart, out: (c.sourceStart + c.length) as never } })) });
    const c = p.tracks[0]!.clips[0]!;
    const cb = copyArea(p, 0, 0, c.start, c.start + c.length);
    if (!cb.ok) throw new Error(cb.reason);
    expect(cb.clipboard.rows[0]![0]!.heldIn).toBe(true);
    expect(cb.clipboard.rows[0]![0]!.heldOut).toBe(true);
    const T = 2 * R + 77;
    const q = ok(pasteAt(p, cb.clipboard, 1, T));
    same(q, sources, c.start, T, c.length);
  });

  it("a span cut from inside a clip: the same samples but for the short fades at its cut edges", () => {
    const { p, sources } = setup();
    const from = R + R / 2 + 321;
    const n = R;
    const cb = copyArea(p, 0, 0, from, from + n);
    if (!cb.ok) throw new Error(cb.reason);
    const T = 4 * R;
    const q = ok(pasteAt(p, cb.clipboard, 1, T));
    same(q, sources, from, T, n, FADE);
  });
});
