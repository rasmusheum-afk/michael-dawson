import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addAux, addModule, removeChannel, addSource, addTrack, createProject, placeClip, setEqBands, setReverb, setSend, type Edit, type Project, type ReverbModule } from "@md/project";
import { renderAux } from "./aux.ts";
import { reverbTail } from "./reverb.ts";
import { renderMix, type SourceAudio } from "./mix.ts";
import { auxNode, ProjectGraph, sendNode } from "./project-graph.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const RATE = 48_000;

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function idOf(e: Edit): string {
  if (!e.ok || !e.id) throw new Error("no id");
  return e.id;
}

/** Two channels sending to one aux with a Reverb. */
function setup() {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Click", fingerprint: "f", length: (RATE / 2) as never, channels: 1 });
  p = ok(s);
  const ids: string[] = [];
  for (const n of ["Bass", "Keys"]) {
    const t = addTrack(p, n);
    p = ok(t);
    ids.push(idOf(t));
    p = ok(placeClip(p, idOf(t), idOf(s), 0));
  }
  const a = addAux(p);
  p = ok(a);
  const aux = idOf(a);
  const r = addModule(p, aux, "reverb");
  p = ok(r);
  for (const t of ids) p = ok(setSend(p, t, aux, -6));
  const x = new Float32Array(RATE / 2);
  x[100] = 0.8;
  x[12_000] = -0.5;
  const sources = new Map<string, SourceAudio>([[idOf(s), { channels: [engine.load(x)] }]]);
  return { p, ids, aux, reverb: idOf(r), sources };
}

describe("auxes", () => {
  it("a shared aux marks every feeding channel out of date, and a channel edit marks only its own send", () => {
    const { p, ids, aux, reverb } = setup();
    const g = new ProjectGraph(1);
    g.sync(p);
    expect(g.state(auxNode(aux))).toBe("hatched");
    expect(g.rendered(aux, g.key(auxNode(aux)))).toBe(true);
    for (const t of ids) expect(g.state(sendNode(t, aux))).toBe("solid");

    const q = ok(setReverb(p, aux, reverb, { decayS: 3 }));
    const marked = g.sync(q);
    expect(marked.sort()).toEqual([auxNode(aux), ...ids.map((t) => sendNode(t, aux))].sort());
    g.rendered(aux, g.key(auxNode(aux)));

    const e = addModule(q, ids[0]!, "eq");
    const r = ok(setEqBands(ok(e), ids[0]!, idOf(e), [{ kind: "peaking", freq: 500, q: 1, gainDb: 6, on: true }]));
    expect(g.sync(r).sort()).toEqual([auxNode(aux), sendNode(ids[0]!, aux)].sort());
    expect(g.state(sendNode(ids[1]!, aux))).toBe("solid");
    // A render that started before a change is not accepted.
    expect(g.rendered(aux, "stale")).toBe(false);
  });

  it("renders the song plus the tail, the same bits twice, ending on silence", () => {
    const { p, aux, sources } = setup();
    const a = renderAux(engine, p, aux, sources);
    const b = renderAux(engine, p, aux, sources);
    expect(engine.hash(a.l)).toBe(engine.hash(b.l));
    const rev = p.auxes[0]!.modules[0]! as ReverbModule;
    expect(rev.quadReverb).toBeDefined();
    expect(a.l.length).toBe(RATE / 2 + reverbTail(engine, rev, RATE));
    // A new Reverb is the Quad Reverb: its tail ends below −120 dB, not on exact zero
    // (reverb-quad.test.ts).
    expect(Math.abs(a.l[a.l.length - 1]!)).toBeLessThan(1e-6);
    expect(a.l.some((x) => Math.abs(x) > 1e-4)).toBe(true);
  });

  it("the mix plays the aux render through its fader, and a muted aux adds nothing", () => {
    const { p, aux, sources } = setup();
    const auxes = new Map([[aux, renderAux(engine, p, aux, sources)]]);
    const dry = renderMix(engine, p, sources, 0, RATE);
    const wet = renderMix(engine, p, sources, 0, RATE, { auxes });
    expect(engine.hash(wet.l)).not.toBe(engine.hash(dry.l));
    // After the dry clip ends, only the reverb tail is left.
    expect(dry.l.slice(RATE / 2).every((x) => x === 0)).toBe(true);
    expect(wet.l.slice(RATE / 2).some((x) => Math.abs(x) > 1e-5)).toBe(true);
    const muted = { ...p, auxes: p.auxes.map((a) => ({ ...a, mute: true })) };
    expect(engine.hash(renderMix(engine, muted, sources, 0, RATE, { auxes }).l)).toBe(engine.hash(dry.l));
  });

  it("removing an aux removes the sends to it, and reverb is refused on a channel", () => {
    const { p, ids, aux } = setup();
    expect(addModule(p, ids[0]!, "reverb").ok).toBe(false);
    expect(setSend(p, aux, aux, 0).ok).toBe(false);
    const q = ok(removeChannel(p, aux));
    expect(q.auxes).toHaveLength(0);
    expect(q.tracks.every((t) => t.sends.length === 0)).toBe(true);
  });
});
