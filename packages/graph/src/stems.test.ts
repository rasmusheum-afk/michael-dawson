// Stems in one pass (owner's list for version 8): one per channel, group bus and aux, all from
// the same sample, and together they make the mix before the master.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addAux, addGroup, addModule, addSource, addTrack, createProject, placeClip, setOutput, setPan, setSend, type Edit, type Project } from "@md/project";
import { renderAllAuxes, renderRange, exportEnd } from "./export.ts";
import { sameSides, stemFileNames, stemProject, stemTargets } from "./stems.ts";
import type { SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
const RATE = 48_000;
const N = RATE / 2;
function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function song() {
  let p = createProject(RATE);
  const sources = new Map<string, SourceAudio>();
  const ids: string[] = [];
  for (const [name, hz] of [["Kick", 60], ["Snare", 200], ["Vox", 330]] as const) {
    const s = addSource(p, { name, fingerprint: name, length: N as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, name);
    p = ok(t);
    p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
    const a = new Float32Array(N);
    for (let i = 0; i < N; i++) a[i] = 0.2 * engine.sine(i, hz, RATE);
    sources.set(s.ok ? s.id! : "", { channels: [engine.load(a)] });
    ids.push(t.ok ? t.id! : "");
  }
  const g = addGroup(p);
  const gid = g.ok ? g.id! : "";
  p = ok(setOutput(ok(setOutput(ok(g), ids[0]!, gid)), ids[1]!, gid));
  p = ok(addModule(p, gid, "comp"));
  const a = addAux(p);
  const aux = a.ok ? a.id! : "";
  p = ok(setSend(ok(a), ids[2]!, aux, -6));
  p = ok(setPan(p, ids[1]!, -0.5));
  return { p, sources, ids, gid, aux };
}

describe("stems", () => {
  it("lists every channel, group bus and aux; names are safe and unique", () => {
    const { p } = song();
    expect(stemTargets(p).map((t) => [t.kind, t.name])).toEqual([["channel", "Kick"], ["channel", "Snare"], ["channel", "Vox"], ["group", "Group 1"], ["aux", "Aux 1"]]);
    expect([...stemFileNames([{ id: "a", kind: "channel", name: "Vox/Lead" }, { id: "b", kind: "channel", name: "vox-lead" }]).values()]).toEqual(["Vox-Lead", "vox-lead 2"]);
  });

  it("ungrouped channels, groups and auxes add up to the mix before the master, sample for sample from the same start", async () => {
    const { p, sources, ids, gid, aux } = song();
    const auxes = renderAllAuxes(engine, p, sources);
    const to = exportEnd(p, auxes, sources);
    const mix = (await renderRange(engine, p, sources, auxes, 0, to, undefined, undefined, undefined, undefined, { premaster: true }))!;
    const stem = async (id: string) => (await renderRange(engine, stemProject(p, id)!, sources, auxes, 0, to, undefined, undefined, undefined, undefined, { premaster: true }))!;
    const parts = await Promise.all([ids[2]!, gid, aux].map(stem));
    for (const s of parts) expect(s.l.length).toBe(mix.l.length);
    let worst = 0;
    for (let i = 0; i < to; i++) worst = Math.max(worst, Math.abs(mix.l[i]! - (parts[0]!.l[i]! + parts[1]!.l[i]! + parts[2]!.l[i]!)), Math.abs(mix.r[i]! - (parts[0]!.r[i]! + parts[1]!.r[i]! + parts[2]!.r[i]!)));
    expect(worst).toBeLessThan(1e-6);
    // A centred mono channel is the same on both sides: written as one channel. A panned one is not.
    const kick = await stem(ids[0]!);
    const snare = await stem(ids[1]!);
    expect(sameSides(kick.l, kick.r)).toBe(true);
    expect(sameSides(snare.l, snare.r)).toBe(false);
    // A channel's stem goes straight out, not through its group: it is heard even with the group muted.
    const muted = { ...p, groups: p.groups!.map((g) => ({ ...g, mute: true })), tracks: p.tracks.map((t) => ({ ...t, mute: true })) };
    const k2 = (await renderRange(engine, stemProject(muted, ids[0]!)!, sources, auxes, 0, to, undefined, undefined, undefined, undefined, { premaster: true }))!;
    expect(engine.hash(k2.l)).toBe(engine.hash(kick.l));
    expect(stemProject(p, "nope")).toBeNull();
  });
});
