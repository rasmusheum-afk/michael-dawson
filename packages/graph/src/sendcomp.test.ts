// Phase 6 proofs for send compensation (game plan, Aux: "Two sends on one channel solve within
// their caps, and a shared aux marks every feeder out of date"; draft pp. 69–71).
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addAux, addModule, addSource, addTrack, createProject, lockSendComp, placeClip, setReverb, QUAD_DEFAULT, setSend, setSendComp, type Edit, type Project, type ReverbQuad } from "@md/project";
import { renderMix, type SourceAudio } from "./mix.ts";
import { renderAux } from "./aux.ts";
import { sendCompKey, solveSendComp } from "./sendcomp.ts";
import { ProjectGraph, scNode } from "./project-graph.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
const idOf = (e: Edit) => (e.ok ? e.id! : "");

/** The aux's Reverb as made before a new Reverb was the Quad Reverb (formats 17 to 32): the four
 *  engines and the puck. */
function fourEngines(p: Project, auxId: string, quad: ReverbQuad): Project {
  return {
    ...p,
    auxes: p.auxes.map((a) =>
      a.id !== auxId
        ? a
        : {
            ...a,
            modules: a.modules.map((m) => {
              if (m.kind !== "reverb") return m;
              const { quadReverb: _q, ...rest } = m;
              return { ...rest, quad };
            }),
          },
    ),
  };
}

/** A broad test signal through the engine's own sine, three seconds. */
function broad(rate: number): Float32Array {
  const n = rate * 3;
  const a = new Float32Array(n);
  for (let k = 0; k < 20; k++) {
    const f = 80 * Math.pow(100, k / 19);
    for (let i = 0; i < n; i++) a[i]! += 0.03 * engine.sine(i + k * 131, f, rate);
  }
  return a;
}

function setup(rate: number) {
  let p = createProject(rate);
  const s = addSource(p, { name: "Keys", fingerprint: "k", length: (rate * 3) as never, channels: 1 });
  p = ok(s);
  const ids: string[] = [];
  for (const n of ["Keys", "Pad"]) {
    const t = addTrack(p, n);
    p = ok(t);
    ids.push(idOf(t));
    p = ok(placeClip(p, idOf(t), idOf(s), 0));
  }
  const auxes: string[] = [];
  for (const decay of [1.2, 3]) {
    const a = addAux(p);
    p = ok(a);
    auxes.push(idOf(a));
    const r = addModule(p, idOf(a), "reverb");
    p = ok(r);
    p = ok(setReverb(p, idOf(a), idOf(r), { decayS: decay, mix: 1 }));
    // The puck in the Hall's corner, so Decay sets the tail as these tests were written for.
    p = fourEngines(p, idOf(a), { ...QUAD_DEFAULT, x: 1, y: 0 });
  }
  // Keys sends to both auxes, Pad only to the second (a shared aux).
  p = ok(setSend(p, ids[0]!, auxes[0]!, -12));
  p = ok(setSend(p, ids[0]!, auxes[1]!, -14));
  p = ok(setSend(p, ids[1]!, auxes[1]!, -6));
  p = ok(setSendComp(p, ids[0]!, { mode: "level" }));
  p = ok(setSendComp(p, ids[1]!, { mode: "level" }));
  const sources = new Map<string, SourceAudio>([[idOf(s), { channels: [engine.load(broad(rate))] }]]);
  return { p, ids, auxes, sources };
}

const loud = (m: { l: Float32Array; r: Float32Array }) => {
  const l = engine.load(m.l);
  const r = engine.load(m.r);
  try {
    return engine.integratedLoudness(l, r, 48_000);
  } finally {
    engine.free(l);
    engine.free(r);
  }
};

describe("send compensation", () => {
  for (const rate of [44_100, 48_000]) {
    it(`two sends on one channel solve jointly within their caps at ${rate} Hz, the same twice`, () => {
      const { p, ids, sources } = setup(rate);
      const t = p.tracks[0]!;
      const s = solveSendComp(engine, p, t, sources);
      for (const g of s.gainsDb) expect(Math.abs(g)).toBeLessThanOrEqual(4 + 1e-9);
      expect(Math.abs(s.offsetDb)).toBeLessThanOrEqual(3 + 1e-9);
      expect(s.offsetDb).toBeLessThan(0); // the returns made it louder
      if (!s.limited) expect(Math.abs(s.residualLu)).toBeLessThan(0.3);
      expect(solveSendComp(engine, p, t, sources)).toEqual(s);
      expect(sendCompKey(p, t, engine.version)).not.toBeNull();
      void ids;
    });
  }

  it("brings the channel with its returns back to its dry loudness in the mix", () => {
    const { p, ids, auxes, sources } = setup(48_000);
    // Only Keys heard, with both its auxes.
    const q: Project = { ...p, tracks: p.tracks.map((t) => (t.id === ids[1] ? { ...t, mute: true } : t)) };
    const solo = { ...q, tracks: q.tracks.map((t) => ({ ...t, sends: t.id === ids[0] ? t.sends : [] })) };
    const rendered = new Map(auxes.map((a) => [a, renderAux(engine, solo, a, sources)]));
    const n = 48_000 * 2;
    const dry = loud(renderMix(engine, { ...q, auxes: [] , tracks: q.tracks.map((t) => ({ ...t, sends: [] })) }, sources, 0, n));
    const wet = loud(renderMix(engine, q, sources, 0, n, { auxes: rendered }));
    const s = solveSendComp(engine, q, q.tracks[0]!, sources);
    const fixed = loud(renderMix(engine, q, sources, 0, n, { auxes: rendered, compensation: new Map([[ids[0]!, s]]) }));
    expect(wet - dry).toBeGreaterThan(0.5);
    expect(Math.abs(fixed - dry)).toBeLessThan(Math.abs(wet - dry) / 3);
  });

  it("a shared aux marks every channel that feeds it; Lock keeps the solve and stops re-solving", () => {
    const { p, ids, auxes, sources } = setup(48_000);
    const g = new ProjectGraph(engine.version);
    g.sync(p);
    for (const id of ids) g.scState(id, g.key(scNode(id)), "solid");
    // Changing the shared aux (the second) marks both feeders; the first aux only Keys.
    const shared = ok(setReverb(p, auxes[1]!, p.auxes[1]!.modules[0]!.id, { decayS: 4 }));
    expect(g.sync(shared).filter((x) => x.startsWith("sc:")).sort()).toEqual(ids.map(scNode).sort());
    for (const id of ids) g.scState(id, g.key(scNode(id)), "solid");
    const first = ok(setReverb(shared, auxes[0]!, shared.auxes[0]!.modules[0]!.id, { decayS: 2 }));
    expect(g.sync(first).filter((x) => x.startsWith("sc:"))).toEqual([scNode(ids[0]!)]);
    // Locked, the solve is kept in the project and the node goes.
    const s = solveSendComp(engine, first, first.tracks[0]!, sources);
    const locked = ok(lockSendComp(first, ids[0]!, s));
    expect(locked.tracks[0]!.sendComp!.locked!.gainsDb).toEqual(s.gainsDb);
    g.sync(locked);
    expect(g.has(scNode(ids[0]!))).toBe(false);
    expect(setSendComp(locked, ids[0]!, { strength: 0.5 }).ok).toBe(false);
  });
});
