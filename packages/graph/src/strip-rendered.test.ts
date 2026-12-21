// Version 8: Chorus and Delay on channel strips; Chorus, Delay and Bloom on auxes (owner's list).
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addAux, addModule, addSource, addTrack, createProject, effectsOf, fxGroupOf, modulesFor, placeClip, setSend, type Edit, type Project } from "@md/project";
import { renderAux } from "./aux.ts";
import { renderClipFx } from "./clipfx.ts";
import type { SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
const RATE = 48_000;
function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}
const id = (e: Edit) => (e.ok ? e.id! : "");

function setup() {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Click", fingerprint: "c", length: RATE as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Vox");
  p = ok(t);
  p = ok(placeClip(p, id(t), id(s), 0));
  p = ok(placeClip(p, id(t), id(s), 2 * RATE));
  const x = new Float32Array(RATE);
  x[100] = 0.8;
  return { p, track: id(t), sources: new Map<string, SourceAudio>([[id(s), { channels: [engine.load(x)] }]]) };
}

describe("rendered modules on strips", () => {
  it("lists what each strip holds", () => {
    expect(modulesFor(false)).toEqual(expect.arrayContaining(["eq", "comp", "rider", "sat", "chorus", "delay"]));
    expect(modulesFor(true)).toEqual(expect.arrayContaining(["eq", "comp", "sat", "chorus", "delay", "reverb", "bloom"]));
  });
  it("a channel's Delay runs over all its clips at once, from the first, and echoes past the click", () => {
    const { p: p0, track, sources } = setup();
    const d = addModule(p0, track, "delay");
    const p = ok(d);
    const t = p.tracks[0]!;
    for (const c of t.clips) expect(effectsOf(p, c).map((m) => m.kind)).toEqual(["delay"]);
    const g = fxGroupOf(p, t, t.clips[1]!.id);
    expect(g?.leader).toBe(t.clips[0]!.id);
    const out = renderClipFx(engine, p, t, t.clips[0]!, sources)!;
    // Something after the click, and the render covers both clips.
    expect(out[0]!.length).toBeGreaterThanOrEqual(3 * RATE);
    let late = 0;
    for (let i = 2000; i < RATE; i++) late = Math.max(late, Math.abs(out[0]![i]!));
    expect(late).toBeGreaterThan(1e-3);
  });
  it("an aux's Delay renders the sends with echoes", () => {
    const { p: p0, track, sources } = setup();
    const a = addAux(p0);
    let p = ok(a);
    p = ok(addModule(p, id(a), "delay"));
    p = ok(setSend(p, track, id(a), 0));
    const out = renderAux(engine, p, id(a), sources);
    let late = 0;
    for (let i = 2000; i < RATE; i++) late = Math.max(late, Math.abs(out.l[i]!));
    expect(late).toBeGreaterThan(1e-3);
  });
});
