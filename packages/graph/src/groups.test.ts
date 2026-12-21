// Group buses (owner's notes, 2026-12-10; build prompt, The Desk): a group sums the channels sent
// to it, runs its own chain and fader, and goes on to the master.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addGroup, addModule, addSource, addTrack, createProject, dbToGain, parseProject, placeClip, removeChannel, setCompLoom, setFaderDb, setFormat, setModuleAutoGain, setOutput, type Edit, type LanePoint, type Project } from "@md/project";
import { renderMix, type SourceAudio } from "./mix.ts";
import { LiveChains } from "./chains.ts";
import { chainBypassed } from "./bypass.ts";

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

/** Two channels, each one clip of its own tone, panned to the centre. */
function twoChannels() {
  let p = createProject(RATE);
  const sources = new Map<string, SourceAudio>();
  const ids: string[] = [];
  for (const [name, hz] of [["Kick", 60], ["Snare", 200]] as const) {
    const s = addSource(p, { name, fingerprint: name, length: N as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, name);
    p = ok(t);
    p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
    const a = new Float32Array(N);
    for (let i = 0; i < N; i++) a[i] = 0.3 * engine.sine(i, hz, RATE);
    sources.set(s.ok ? s.id! : "", { channels: [engine.load(a)] });
    ids.push(t.ok ? t.id! : "");
  }
  return { p, sources, ids };
}

describe("group buses", () => {
  it("a channel sent to a group at unity sounds exactly as it did going straight to the master", () => {
    const { p, sources, ids } = twoChannels();
    const before = renderMix(engine, p, sources, 0, N);
    const g = addGroup(p);
    const q = ok(setOutput(ok(g), ids[0]!, g.ok ? g.id! : ""));
    const after = renderMix(engine, q, sources, 0, N);
    expect(engine.hash(after.l)).toBe(engine.hash(before.l));
    expect(engine.hash(after.r)).toBe(engine.hash(before.r));
  });

  it("the group's fader scales only the channels it sums", () => {
    const { p, sources, ids } = twoChannels();
    const g = addGroup(p);
    const gid = g.ok ? g.id! : "";
    let q = ok(setOutput(ok(g), ids[0]!, gid));
    q = ok(setFaderDb(q, gid, -6));
    const mix = renderMix(engine, q, sources, 0, N);
    // The snare alone, plus the kick alone at the group's gain.
    const kickOnly = renderMix(engine, { ...q, tracks: q.tracks.map((t) => (t.id === ids[1] ? { ...t, mute: true } : t)) }, sources, 0, N);
    const snareOnly = renderMix(engine, { ...q, tracks: q.tracks.map((t) => (t.id === ids[0] ? { ...t, mute: true } : t)) }, sources, 0, N);
    const straight = renderMix(engine, ok(setOutput(q, ids[0]!, null)), sources, 0, N);
    let worst = 0;
    for (let i = 0; i < N; i++) {
      worst = Math.max(worst, Math.abs(mix.l[i]! - (kickOnly.l[i]! + snareOnly.l[i]!)));
      // Kick through the group is the straight kick times the group gain.
      const straightKick = straight.l[i]! - snareOnly.l[i]!;
      worst = Math.max(worst, Math.abs(kickOnly.l[i]! - straightKick * dbToGain(-6)));
    }
    expect(worst).toBeLessThan(1e-6);
  });

  it("muting a group silences its channels; soloing it solos them", () => {
    const { p, sources, ids } = twoChannels();
    const g = addGroup(p);
    const gid = g.ok ? g.id! : "";
    const q = ok(setOutput(ok(g), ids[0]!, gid));
    const muted = { ...q, groups: q.groups!.map((x) => ({ ...x, mute: true })) };
    const snareOnly = renderMix(engine, { ...q, tracks: q.tracks.map((t) => (t.id === ids[0] ? { ...t, mute: true } : t)) }, sources, 0, N);
    expect(engine.hash(renderMix(engine, muted, sources, 0, N).l)).toBe(engine.hash(snareOnly.l));
    const soloed = { ...q, groups: q.groups!.map((x) => ({ ...x, solo: true })) };
    const kickOnly = renderMix(engine, { ...q, tracks: q.tracks.map((t) => (t.id === ids[1] ? { ...t, mute: true } : t)) }, sources, 0, N);
    expect(engine.hash(renderMix(engine, soloed, sources, 0, N).l)).toBe(engine.hash(kickOnly.l));
  });

  it("solo through groups: a soloed channel plays alone through its group's chain and fader, even when the group is muted", () => {
    const { p, sources, ids } = twoChannels();
    const g = addGroup(p);
    const gid = g.ok ? g.id! : "";
    // Both channels into the group, the group down 6 dB.
    const q0 = ok(setOutput(ok(setOutput(ok(g), ids[0]!, gid)), ids[1]!, gid));
    const q = { ...q0, groups: q0.groups!.map((x) => ({ ...x, gain: dbToGain(-6) })) };
    const solo = { ...q, tracks: q.tracks.map((t) => (t.id === ids[0] ? { ...t, solo: true } : t)) };
    const kickOnly = renderMix(engine, { ...q, tracks: q.tracks.map((t) => (t.id === ids[1] ? { ...t, mute: true } : t)) }, sources, 0, N);
    const a = renderMix(engine, solo, sources, 0, N);
    expect(engine.hash(a.l)).toBe(engine.hash(kickOnly.l));
    expect(a.l.some((v) => v !== 0)).toBe(true);
    const mutedGroup = { ...solo, groups: solo.groups!.map((x) => ({ ...x, mute: true })) };
    expect(engine.hash(renderMix(engine, mutedGroup, sources, 0, N).l)).toBe(engine.hash(kickOnly.l));
  });

  it("hold B: a strip's whole chain bypassed sounds as the strip with no modules; ⇧B bypasses every strip", () => {
    const { p, sources, ids } = twoChannels();
    const g = addGroup(p);
    const gid = g.ok ? g.id! : "";
    let q = ok(setOutput(ok(g), ids[0]!, gid));
    const bare = renderMix(engine, q, sources, 0, N);
    for (const id of [ids[0]!, ids[1]!, gid]) {
      q = ok(addModule(q, id, "comp"));
      q = ok(addModule(q, id, "eq"));
    }
    const full = renderMix(engine, q, sources, 0, N);
    expect(engine.hash(full.l)).not.toBe(engine.hash(bare.l));
    const all = chainBypassed(q, "all");
    expect(engine.hash(renderMix(engine, all, sources, 0, N).l)).toBe(engine.hash(bare.l));
    // One strip: only its modules are off; the recipe itself is untouched.
    const one = chainBypassed(q, [ids[1]!]);
    expect(one.tracks[1]!.modules.every((m) => m.bypass)).toBe(true);
    expect(one.tracks[0]!.modules.some((m) => !m.bypass)).toBe(true);
    expect(q.tracks[1]!.modules.some((m) => !m.bypass)).toBe(true);
  });

  it("a group runs its own live modules, and offers EQ, Compressor and Saturation", () => {
    const { p, ids } = twoChannels();
    const g = addGroup(p);
    const gid = g.ok ? g.id! : "";
    const q = ok(setOutput(ok(g), ids[0]!, gid));
    expect(addModule(q, gid, "comp").ok).toBe(true);
    expect(addModule(q, gid, "reverb").ok).toBe(false);
    // Saturation is late by its oversampling, which a group does not make up yet.
    expect(addModule(q, gid, "sat").ok).toBe(true); // owner's list, 2026-12-19
  });

  it("a group runs the Compressor on time, without its lookahead: fully dry, the group is its sum bit for bit", () => {
    const { p, sources, ids } = twoChannels();
    const g = addGroup(p);
    const gid = g.ok ? g.id! : "";
    const routed = ok(setOutput(ok(g), ids[0]!, gid));
    const c = addModule(routed, gid, "comp");
    const cid = c.ok ? c.id! : "";
    const dry = ok(setCompLoom(ok(c), gid, cid, { mix: 0 }));
    const chains = new LiveChains(engine, RATE);
    try {
      const out = renderMix(engine, dry, sources, 0, N, { chains });
      expect(chains.latency(gid)).toBe(0);
      const plain = renderMix(engine, routed, sources, 0, N);
      expect(engine.hash(out.l)).toBe(engine.hash(plain.l));
      expect(engine.hash(out.r)).toBe(engine.hash(plain.r));
    } finally {
      chains.dispose();
    }
    // Wet, it turns the group down (auto-gain off, so the turn-down is heard).
    const wet = renderMix(engine, ok(setModuleAutoGain(ok(setCompLoom(dry, gid, cid, { mix: 1, threshold: -40, ratio: 4, knee: 0 })), gid, cid, false)), sources, 0, N);
    const plain = renderMix(engine, routed, sources, 0, N);
    const peak = (x: Float32Array) => x.subarray(N / 2).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(20 * Math.log10(peak(wet.l) / peak(plain.l))).toBeLessThan(-3);
  });

  it("a muted group's chain keeps running, so unmuting it mid-play sounds as if it never was muted", () => {
    const { p, sources, ids } = twoChannels();
    const g = addGroup(p);
    const gid = g.ok ? g.id! : "";
    const q = ok(addModule(ok(setOutput(ok(g), ids[0]!, gid)), gid, "comp"));
    const muted = { ...q, groups: q.groups!.map((x) => ({ ...x, mute: true })) };
    const half = N / 2;
    const a = new LiveChains(engine, RATE);
    const b = new LiveChains(engine, RATE);
    try {
      renderMix(engine, muted, sources, 0, half, { chains: a });
      const after = renderMix(engine, q, sources, half, half, { chains: a });
      renderMix(engine, q, sources, 0, half, { chains: b });
      const never = renderMix(engine, q, sources, half, half, { chains: b });
      expect(engine.hash(after.l)).toBe(engine.hash(never.l));
      expect(engine.hash(after.r)).toBe(engine.hash(never.r));
    } finally {
      a.dispose();
      b.dispose();
    }
  });

  it("holding D hears only what a ride removed: the group's chain and fader stay out of it", () => {
    const { p, sources, ids } = twoChannels();
    const g = addGroup(p);
    const gid = g.ok ? g.id! : "";
    const routed = ok(setFaderDb(ok(addModule(ok(setOutput(ok(g), ids[0]!, gid)), gid, "comp")), gid, -12));
    const straight = ok(setOutput(routed, ids[0]!, null));
    const rides = new Map<string, readonly LanePoint[]>([[ids[0]!, [{ at: 0 as never, db: -6 }]]]);
    const d = (q: Project) => renderMix(engine, q, sources, 0, N, { rides, rideRemoved: ids[0]! });
    expect(engine.hash(d(routed).l)).toBe(engine.hash(d(straight).l));
  });

  it("in Binaural a group adds no pan of its own: a panned group gives its channels its place (owner's list, 2026-12-19)", () => {
    const { p, sources, ids } = twoChannels();
    const g = addGroup(p);
    const gid = g.ok ? g.id! : "";
    const q = ok(setFormat(ok(setOutput(ok(g), ids[0]!, gid)), "binaural"));
    const left = { ...q, groups: q.groups!.map((x) => ({ ...x, pan: -1 })) };
    const placed = { ...q, tracks: q.tracks.map((t) => (t.id === ids[0] ? { ...t, pan: 0, position: { linked: false, place: { az: -90, el: 0, dist: 1.2 }, passes: [], active: -1 } } : t)) };
    expect(engine.hash(renderMix(engine, left, sources, 0, N).l)).toBe(engine.hash(renderMix(engine, placed, sources, 0, N).l));
    expect(engine.hash(renderMix(engine, left, sources, 0, N).l)).not.toBe(engine.hash(renderMix(engine, q, sources, 0, N).l));
  });

  it("removing a group sends its channels to the master; the file keeps the routing", () => {
    const { p, ids } = twoChannels();
    const g = addGroup(p);
    const gid = g.ok ? g.id! : "";
    const q = ok(setOutput(ok(g), ids[0]!, gid));
    const back = parseProject(JSON.parse(JSON.stringify(q)));
    expect(back.ok && back.value.tracks[0]!.out).toBe(gid);
    const gone = ok(removeChannel(q, gid));
    expect(gone.groups).toEqual([]);
    expect(gone.tracks[0]!.out).toBeUndefined();
    expect(setOutput(q, ids[0]!, "nope").ok).toBe(false);
  });
});

describe("group pan over strip pan (owner's list, 2026-12-19)", () => {
  const panned = (q: Project, id: string, pan: number): Project => ({
    ...q,
    tracks: q.tracks.map((t) => (t.id === id ? { ...t, pan } : t)),
    groups: (q.groups ?? []).map((g) => (g.id === id ? { ...g, pan } : g)),
  });
  it("a panned group places its channels: their own pans no longer count", () => {
    const { p, sources, ids } = twoChannels();
    const g = addGroup(p);
    const gid = g.ok ? g.id! : "";
    let q = ok(setOutput(ok(g), ids[0]!, gid));
    q = ok(setOutput(q, ids[1]!, gid));
    const groupLeft = panned(q, gid, -1);
    const a = renderMix(engine, panned(panned(groupLeft, ids[0]!, 1), ids[1]!, 0.5), sources, 0, N);
    const b = renderMix(engine, groupLeft, sources, 0, N);
    expect(engine.hash(a.l)).toBe(engine.hash(b.l));
    expect(engine.hash(a.r)).toBe(engine.hash(b.r));
  });
  it("a group left in the centre keeps its channels' own pans", () => {
    const { p, sources, ids } = twoChannels();
    const g = addGroup(p);
    const gid = g.ok ? g.id! : "";
    const q = ok(setOutput(ok(g), ids[0]!, gid));
    const a = renderMix(engine, panned(q, ids[0]!, 1), sources, 0, N);
    const b = renderMix(engine, q, sources, 0, N);
    expect(engine.hash(a.l)).not.toBe(engine.hash(b.l));
  });
});
