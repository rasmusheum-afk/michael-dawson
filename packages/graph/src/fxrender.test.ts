// FX as renders (owner's notes, 2026-12-10): the selection's draft effects are rendered into new
// audio, put in as a take over exactly the selection; the original stays a take underneath; it
// can be rendered again over the result; auto-gain matches each stretch's loudness.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addEffect, addSource, addTrack, createProject, fxHostFromArea, fxSourceId, hostOf, putTake, resolveTrack, setFade, placeClip, renderFxInto, setEqBands, stepTake, togglePolarity, type Edit, type Project } from "@md/project";
import { freeTrack, renderMix, renderTrack, type SourceAudio } from "./mix.ts";
import { renderFxSelection } from "./fxrender.ts";
import { renderClipFx } from "./clipfx.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const RATE = 48_000;
const N = RATE * 2;

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function setup() {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Keys", fingerprint: "keys", length: N as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Keys");
  p = ok(t);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0);
  p = ok(c);
  const a = new Float32Array(N);
  for (let i = 0; i < N; i++) a[i] = 0.25 * engine.sine(i, 440, RATE);
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(a)] }]]);
  return { p, clip: c.ok ? c.id! : "", sources };
}

/** Put a render in as the channel's take, with its audio loaded under the new source. */
function commit(p: Project, host: string, sources: Map<string, SourceAudio>, autoGain = true, tag = "r") {
  const made = renderFxSelection(engine, p, host, sources, autoGain);
  const edit = renderFxInto(p, host, made.map((m, i) => ({ trackId: m.trackId, name: `render ${tag}${i}`, fingerprint: `${tag}${i}`, length: m.channels[0]!.length, channels: m.channels.length, origin: m.origin, spans: m.spans })));
  const q = ok(edit);
  made.forEach((m, i) => {
    const src = q.pool.find((x) => x.fingerprint === `${tag}${i}`)!;
    sources.set(src.id, { channels: m.channels.map((x) => engine.load(x)) });
  });
  return { q, made, ids: edit.ok ? edit.ids ?? [] : [] };
}

describe("FX rendered into the channel", () => {
  it("polarity on an area renders −x over exactly the area; nothing says it is on afterwards; the original is a take", () => {
    const { p, sources } = setup();
    const from = RATE / 2;
    const to = RATE;
    const host = fxHostFromArea(p, 0, 0, from, to, 1);
    const q0 = ok(host);
    const hostId = host.ok ? host.id! : "";
    const withFx = ok(togglePolarity(q0, hostId));
    const before = renderMix(engine, p, sources, 0, N);
    const { q, ids } = commit(withFx, hostId, sources);
    expect(hostOf(q, hostId)?.modules ?? []).toEqual([]);
    expect(ids.length).toBe(1);
    const take = q.tracks[0]!.takes.find((k) => k.id === ids[0])!;
    expect([take.start, take.start + take.length]).toEqual([from, to]);
    const after = renderMix(engine, q, sources, 0, N);
    // Inside the area, away from the take's short edge fades, every sample is the negative.
    const edge = RATE / 50;
    let worst = 0;
    for (let i = from + edge; i < to - edge; i++) worst = Math.max(worst, Math.abs(after.l[i]! + before.l[i]!));
    expect(worst).toBeLessThan(1e-6);
    // Outside it nothing changed.
    for (let i = 0; i < from - edge; i++) worst = Math.max(worst, Math.abs(after.l[i]! - before.l[i]!));
    for (let i = to + edge; i < N; i++) worst = Math.max(worst, Math.abs(after.l[i]! - before.l[i]!));
    expect(worst).toBeLessThan(1e-6);
    // ↑ goes back to the original.
    const back = stepTake(q, 0, from, to, -1);
    const orig = renderMix(engine, ok(back.edit), sources, 0, N);
    expect(engine.hash(orig.l)).toBe(engine.hash(before.l));
  });

  it("an effect renders again over its own result: polarity twice is the original inside the area", () => {
    const { p, sources } = setup();
    const from = RATE / 2;
    const to = RATE;
    const before = renderMix(engine, p, sources, 0, N);
    let q = p;
    for (const tag of ["a", "b"]) {
      const host = fxHostFromArea(q, 0, 0, from, to, 1);
      // The second time, the area is the take put in the first time.
      const hostId = host.ok ? host.id! : host.reason.slice(6);
      const base = host.ok ? host.project : q;
      q = commit(ok(togglePolarity(base, hostId)), hostId, sources, true, tag).q;
    }
    const after = renderMix(engine, q, sources, 0, N);
    let worst = 0;
    for (let i = from + RATE / 50; i < to - RATE / 50; i++) worst = Math.max(worst, Math.abs(after.l[i]! - before.l[i]!));
    expect(worst).toBeLessThan(1e-6);
    // Both renders are takes of the channel: the original and two more.
    expect(q.pool.filter((s) => s.family === q.tracks[0]!.family).length).toBe(2);
  });

  it("auto-gain matches a loud EQ boost to the selection's own loudness; off, the boost stays", () => {
    const { p, clip, sources } = setup();
    const e = addEffect(p, clip, "eq");
    const id = e.ok ? e.id! : "";
    const boosted = ok(setEqBands(ok(e), clip, id, [{ kind: "peaking", freq: 440, q: 1, gainDb: 12, on: true }]));
    const peak = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const on = renderFxSelection(engine, boosted, clip, sources, true)[0]!;
    const off = renderFxSelection(engine, boosted, clip, sources, false)[0]!;
    // The tone is 0.25 peak: matched it stays near 0.25; unmatched it is about 4 times louder.
    expect(peak(on.channels[0]!)).toBeGreaterThan(0.22);
    expect(peak(on.channels[0]!)).toBeLessThan(0.28);
    expect(peak(off.channels[0]!)).toBeGreaterThan(0.9);
    expect(on.gains[0]!).toBeLessThan(0.3);
    expect(off.gains[0]!).toBe(1);
  });

  it("a whole clip rendered with its polarity flipped cancels a copy of it exactly, edges included", () => {
    const { p, clip, sources } = setup();
    // A second channel with the same clip at the same place.
    const t2 = addTrack(p, "Copy");
    let q = ok(t2);
    const c2 = placeClip(q, t2.ok ? t2.id! : "", q.pool[0]!.id, 0);
    q = ok(c2);
    const copy = c2.ok ? c2.id! : "";
    const { q: r } = commit(ok(togglePolarity(q, copy)), copy, sources);
    const take = r.tracks[1]!.takes[0]!;
    // Nothing plays across its edges, so the take adds no fade: the render holds the clip's own.
    expect(take.held).toEqual({ in: take.sourceStart, out: take.sourceStart + take.length });
    const mix = renderMix(engine, r, sources, 0, N);
    expect(mix.l.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBe(0);
    void clip;
  });

  it("a take's fade pulled to nothing keeps the micro-fade; only a render's held edge plays as it is", () => {
    const { p, sources } = setup();
    const s2 = addSource(p, { name: "Keys 2", fingerprint: "keys2", length: N as never, channels: 1, family: p.tracks[0]!.family ?? p.tracks[0]!.id, origin: 0, synced: true });
    let q = ok(s2);
    const k = putTake(q, 0, RATE / 4, RATE, s2.ok ? s2.id! : "");
    q = ok(k);
    const kid = k.ok ? k.id! : "";
    const micro = RATE / 100;
    const fadeOf = (x: Project) => resolveTrack(x.tracks[0]!, RATE).find((c) => c.clip === kid)!.fadeIn;
    // A recorded take pulled to no fade still gets the default, so its edge cannot click.
    const pulled = ok(setFade(q, kid, "in", 0));
    expect(fadeOf(pulled)).toBe(micro);
    // A render's held edge already holds the fade: none is added while the edge stays put.
    const take = pulled.tracks[0]!.takes[0]!;
    const held = { ...pulled, tracks: [{ ...pulled.tracks[0]!, takes: [{ ...take, held: { in: take.sourceStart } }] }] };
    expect(fadeOf(held)).toBe(0);
    // Trimmed, the edge moves off the held point and the micro-fade is back.
    const trimmed = { ...held, tracks: [{ ...held.tracks[0]!, takes: [{ ...held.tracks[0]!.takes[0]!, start: (take.start + 100) as never, sourceStart: (take.sourceStart + 100) as never, length: (take.length - 100) as never }] }] };
    expect(fadeOf(trimmed)).toBe(micro);
  });

  it("F on an area inside a take changes nothing until something is rendered: the cut take joins exactly", () => {
    const { p, sources } = setup();
    const s2 = addSource(p, { name: "Keys 2", fingerprint: "keys2", length: N as never, channels: 1, family: p.tracks[0]!.family ?? p.tracks[0]!.id, origin: 0, synced: true });
    let q = ok(s2);
    const b = new Float32Array(N);
    for (let i = 0; i < N; i++) b[i] = 0.2 * engine.sine(i, 660, RATE);
    sources.set(s2.ok ? s2.id! : "", { channels: [engine.load(b)] });
    q = ok(putTake(q, 0, RATE / 4, (3 * RATE) / 2, s2.ok ? s2.id! : ""));
    const before = renderMix(engine, q, sources, 0, N);
    const host = fxHostFromArea(q, 0, 0, RATE / 2, RATE, 1);
    const cut = host.ok ? host.project : q;
    expect(cut.tracks[0]!.takes.length).toBeGreaterThan(1);
    const after = renderMix(engine, cut, sources, 0, N);
    expect(engine.hash(after.l)).toBe(engine.hash(before.l));
  });

  it("the same audio rendered at another place goes in at its own place, not where the Library first had it", () => {
    const { p, sources } = setup();
    // A second channel playing the same recording one second later.
    const t2 = addTrack(p, "Copy");
    let q = ok(t2);
    const c2 = placeClip(q, t2.ok ? t2.id! : "", q.pool[0]!.id, RATE);
    q = ok(c2);
    const first = commit(ok(togglePolarity(q, q.tracks[0]!.clips[0]!.id)), q.tracks[0]!.clips[0]!.id, sources, true, "same");
    // Rendered again on the copy, the audio is the same file, already in the Library at 0.
    const copy = c2.ok ? c2.id! : "";
    const second = commit(ok(togglePolarity(first.q, copy)), copy, sources, true, "same");
    const take = second.q.tracks[1]!.takes[0]!;
    expect([take.start, take.sourceStart, take.length]).toEqual([RATE, 0, N]);
  });

  it("auto-gain scales only the selection's processed audio: a clip under the tail keeps its own level", () => {
    const { p, clip, sources } = setup();
    // Another recording right after the clip, not selected; the reverb's tail rings over it.
    const s2 = addSource(p, { name: "Pad", fingerprint: "pad", length: N as never, channels: 1 });
    let q = ok(s2);
    q = ok(placeClip(q, q.tracks[0]!.id, s2.ok ? s2.id! : "", N));
    const b = new Float32Array(N);
    for (let i = 0; i < N; i++) b[i] = 0.2 * engine.sine(i, 660, RATE);
    sources.set(s2.ok ? s2.id! : "", { channels: [engine.load(b)] });
    const withFx = ok(addEffect(q, clip, "reverb"));
    const made = renderFxSelection(engine, withFx, clip, sources, true)[0]!;
    const g = made.gains[0]!;
    expect(g).not.toBe(1);
    expect(made.spans[0]!.to).toBeGreaterThan(N);
    // Expected: the clip's processed audio times the gain, and the next clip exactly as it was.
    const t = withFx.tracks[0]!;
    const wet = renderClipFx(engine, withFx, t, t.clips.find((c) => c.id === clip)!, sources)!;
    const tried = new Map(sources);
    tried.set(fxSourceId(clip), { channels: wet.map((x) => engine.load(x.map((v) => v * g))) });
    const want = renderTrack(engine, withFx, t, tried, made.origin, made.channels[0]!.length);
    try {
      const wl = engine.read(want.l);
      let worst = 0;
      for (let i = 0; i < wl.length; i++) worst = Math.max(worst, Math.abs(made.channels[0]![i]! - wl[i]!));
      expect(worst).toBeLessThan(1e-6);
    } finally {
      freeTrack(engine, want);
    }
  });

  it("a reverb's tail after the clip is rendered too: the take runs to the tail's end and plays what was tried", () => {
    const { p, clip, sources } = setup();
    const withFx = ok(addEffect(p, clip, "reverb"));
    const t = withFx.tracks[0]!;
    const wet = renderClipFx(engine, withFx, t, t.clips[0]!, sources)!;
    const end = wet[0]!.length;
    expect(end).toBeGreaterThan(N);
    // What was heard while trying it: the clip's processed audio from its cache, tail included.
    const tried = new Map(sources);
    tried.set(fxSourceId(clip), { channels: wet.map((x) => engine.load(x)) });
    const span = end + RATE / 10;
    const heard = renderMix(engine, withFx, tried, 0, span);
    const { q, made } = commit(withFx, clip, sources, false);
    expect(made[0]!.spans).toEqual([{ from: 0, to: end, joinIn: false, joinOut: false }]);
    const take = q.tracks[0]!.takes[0]!;
    expect([take.start, take.start + take.length]).toEqual([0, end]);
    const after = renderMix(engine, q, sources, 0, span);
    let worst = 0;
    for (let i = 0; i < span; i++) worst = Math.max(worst, Math.abs(after.l[i]! - heard.l[i]!), Math.abs(after.r[i]! - heard.r[i]!));
    expect(worst).toBeLessThan(1e-6);
  });
});
