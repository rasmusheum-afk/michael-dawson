// FX as renders (owner's notes, 2026-12-10): the selection's draft effects are rendered into new
// audio, put in as a clip over exactly the selection; ↑ ↓ swap the original back; it
// can be rendered again over the result; auto-gain holds the selection as loud as it was, with one
// gain over the whole selection, as the owner's LUFS compressor artifact does over a whole file.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addEffect, addSource, addTrack, createProject, fxHostFromArea, fxSourceId, hostOf, layOver, makeSet, resolveTrack, setFade, withHostAutoGain, placeClip, renderFxInto, setEqBands, swapEntries, swapIn, togglePolarity, type Edit, type Project } from "@md/project";
import { freeTrack, fxGain, renderMix, renderTrack, type SourceAudio } from "./mix.ts";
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

/** Put a render in as a clip of the channel, with its audio loaded under the new source. */
function commit(p0: Project, host: string, sources: Map<string, SourceAudio>, autoGain = true, tag = "r") {
  const p = autoGain ? p0 : withHostAutoGain(p0, host, false);
  const made = renderFxSelection(engine, p, host, sources);
  const edit = renderFxInto(p, host, made.map((m, i) => ({ trackId: m.trackId, name: `render ${tag}${i}`, fingerprint: `${tag}${i}`, length: m.channels[0]!.length, channels: m.channels.length, origin: m.origin, spans: m.spans })));
  const q = ok(edit);
  made.forEach((m, i) => {
    const src = q.pool.find((x) => x.fingerprint === `${tag}${i}`)!;
    sources.set(src.id, { channels: m.channels.map((x) => engine.load(x)) });
  });
  return { q, made, ids: edit.ok ? edit.ids ?? [] : [] };
}

describe("FX rendered into the channel", () => {
  it("polarity on an area renders −x over exactly the area; nothing says it is on afterwards; the original swaps back in", () => {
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
    const take = q.tracks[0]!.clips.find((k) => k.id === ids[0])!;
    expect([take.start, take.start + take.length]).toEqual([from, to]);
    const after = renderMix(engine, q, sources, 0, N);
    // Inside the area, away from the clip's short edge fades, every sample is the negative.
    const edge = RATE / 50;
    let worst = 0;
    for (let i = from + edge; i < to - edge; i++) worst = Math.max(worst, Math.abs(after.l[i]! + before.l[i]!));
    expect(worst).toBeLessThan(1e-6);
    // Outside it nothing changed.
    for (let i = 0; i < from - edge; i++) worst = Math.max(worst, Math.abs(after.l[i]! - before.l[i]!));
    for (let i = to + edge; i < N; i++) worst = Math.max(worst, Math.abs(after.l[i]! - before.l[i]!));
    expect(worst).toBeLessThan(1e-6);
    // The unprocessed file is the first thing ↑ ↓ offer, at the same moment.
    const st = { ti: 0, from, to };
    const first = swapEntries(q, st)[0]!;
    expect(first.source).toBe(p.pool[0]!.id);
    const orig = renderMix(engine, ok(swapIn(q, st, first.source, first.zero)), sources, 0, N);
    worst = 0;
    for (let i = 0; i < N; i++) worst = Math.max(worst, Math.abs(orig.l[i]! - before.l[i]!));
    expect(worst).toBeLessThan(1e-6);
  });

  it("an effect renders again over its own result: polarity twice is the original inside the area", () => {
    const { p, sources } = setup();
    const from = RATE / 2;
    const to = RATE;
    const before = renderMix(engine, p, sources, 0, N);
    let q = p;
    for (const tag of ["a", "b"]) {
      const host = fxHostFromArea(q, 0, 0, from, to, 1);
      // The second time, the area is the clip put in the first time.
      const hostId = host.ok ? host.id! : host.reason.slice(6);
      const base = host.ok ? host.project : q;
      q = commit(ok(togglePolarity(base, hostId)), hostId, sources, true, tag).q;
    }
    const after = renderMix(engine, q, sources, 0, N);
    let worst = 0;
    for (let i = from + RATE / 50; i < to - RATE / 50; i++) worst = Math.max(worst, Math.abs(after.l[i]! - before.l[i]!));
    expect(worst).toBeLessThan(1e-6);
    // Both renders are filed under the channel.
    expect(q.pool.filter((s) => s.family === q.tracks[0]!.family).length).toBe(2);
  });

  it("auto-gain matches a loud EQ boost to the selection's own loudness; off, the boost stays", () => {
    const { p, clip, sources } = setup();
    const e = addEffect(p, clip, "eq");
    const id = e.ok ? e.id! : "";
    const boosted = ok(setEqBands(ok(e), clip, id, [{ kind: "peaking", freq: 440, q: 1, gainDb: 12, on: true }]));
    const peak = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const on = renderFxSelection(engine, boosted, clip, sources)[0]!;
    const off = renderFxSelection(engine, withHostAutoGain(boosted, clip, false), clip, sources)[0]!;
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
    const take = r.tracks[1]!.clips[0]!;
    // Nothing plays across its edges, so the clip adds no fade: the render holds the clip's own.
    expect(take.held).toEqual({ in: take.sourceStart, out: take.sourceStart + take.length });
    const mix = renderMix(engine, r, sources, 0, N);
    expect(mix.l.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBe(0);
    void clip;
  });

  it("a clip's fade pulled to nothing keeps the micro-fade; only a render's held edge plays as it is", () => {
    const { p, sources } = setup();
    const s2 = addSource(p, { name: "Keys 2", fingerprint: "keys2", length: N as never, channels: 1, family: p.tracks[0]!.family ?? p.tracks[0]!.id, origin: 0, synced: true });
    let q = ok(s2);
    const k = layOver(q, 0, RATE / 4, RATE, s2.ok ? s2.id! : "", 0);
    q = ok(k);
    const kid = k.ok ? k.id! : "";
    const micro = RATE / 100;
    const fadeOf = (x: Project) => resolveTrack(x.tracks[0]!, RATE, x.pool).find((c) => c.clip === kid)!.fadeIn;
    // A clip pulled to no fade still gets the default, so its edge cannot click.
    const pulled = ok(setFade(q, kid, "in", 0));
    expect(fadeOf(pulled)).toBe(micro);
    // A render's held edge already holds the fade: none is added while the edge stays put.
    const take = pulled.tracks[0]!.clips.find((c) => c.id === kid)!;
    const as = (c: Partial<typeof take>) => ({ ...pulled, tracks: [{ ...pulled.tracks[0]!, clips: pulled.tracks[0]!.clips.map((x) => (x.id === kid ? { ...x, ...c } : x)) }] });
    const held = as({ held: { in: take.sourceStart } });
    expect(fadeOf(held)).toBe(0);
    // Trimmed, the edge moves off the held point and the micro-fade is back.
    const trimmed = as({ held: { in: take.sourceStart }, start: (take.start + 100) as never, sourceStart: (take.sourceStart + 100) as never, length: (take.length - 100) as never });
    expect(fadeOf(trimmed)).toBe(micro);
  });

  it("F on an area inside a swapped-in clip changes nothing until something is rendered: the cut joins exactly", () => {
    const { p, sources } = setup();
    const s2 = addSource(p, { name: "Keys 2", fingerprint: "keys2", length: N as never, channels: 1, family: p.tracks[0]!.family ?? p.tracks[0]!.id, origin: 0, synced: true });
    let q = ok(s2);
    const b = new Float32Array(N);
    for (let i = 0; i < N; i++) b[i] = 0.2 * engine.sine(i, 660, RATE);
    sources.set(s2.ok ? s2.id! : "", { channels: [engine.load(b)] });
    q = ok(layOver(q, 0, RATE / 4, (3 * RATE) / 2, s2.ok ? s2.id! : "", 0));
    const before = renderMix(engine, q, sources, 0, N);
    const host = fxHostFromArea(q, 0, 0, RATE / 2, RATE, 1);
    const cut = host.ok ? host.project : q;
    expect(cut.tracks[0]!.clips.length).toBeGreaterThan(q.tracks[0]!.clips.length);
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
    const take = second.q.tracks[1]!.clips[0]!;
    expect([take.start, take.sourceStart, take.length]).toEqual([RATE, 0, N]);
  });

  it("auto-gain is one gain for the selection: the render is what was tried, and a clip under the tail keeps its own level", () => {
    const { p, clip, sources } = setup();
    // Another recording right after the clip, not selected; the reverb's tail rings over it.
    const s2 = addSource(p, { name: "Pad", fingerprint: "pad", length: N as never, channels: 1 });
    let q = ok(s2);
    q = ok(placeClip(q, q.tracks[0]!.id, s2.ok ? s2.id! : "", N));
    const b = new Float32Array(N);
    for (let i = 0; i < N; i++) b[i] = 0.2 * engine.sine(i, 660, RATE);
    sources.set(s2.ok ? s2.id! : "", { channels: [engine.load(b)] });
    const withFx = ok(addEffect(q, clip, "reverb"));
    const made = renderFxSelection(engine, withFx, clip, sources)[0]!;
    expect(made.gains[0]!).not.toBe(1);
    expect(made.spans[0]!.to).toBeGreaterThan(N);
    // What was tried: the clip's processed audio from its cache at the selection's gain, and the
    // next clip as it was.
    const t = withFx.tracks[0]!;
    const energy = { dry: 0, wet: 0 };
    const wet = renderClipFx(engine, withFx, t, t.clips.find((c) => c.id === clip)!, sources, undefined, energy)!;
    const tried = new Map(sources);
    tried.set(fxSourceId(clip), { channels: wet.map((x) => engine.load(x)), energy });
    expect(fxGain(engine, withFx, t.clips.find((c) => c.id === clip)!, tried)).toBe(made.gains[0]!);
    const want = renderTrack(engine, withFx, t, tried, made.origin, made.channels[0]!.length);
    try {
      const wl = engine.read(want.l);
      expect(engine.hash(wl)).toBe(engine.hash(made.channels[0]!));
    } finally {
      freeTrack(engine, want);
    }
    // Off, the reverb keeps the level it gives.
    const off = renderFxSelection(engine, withHostAutoGain(withFx, clip, false), clip, sources)[0]!;
    expect(off.gains[0]!).toBe(1);
  });

  it("a reverb's tail after the clip is rendered too: the clip runs to the tail's end and plays what was tried", () => {
    const { p, clip, sources } = setup();
    const withFx = ok(addEffect(p, clip, "reverb"));
    const t = withFx.tracks[0]!;
    const energy = { dry: 0, wet: 0 };
    const wet = renderClipFx(engine, withFx, t, t.clips[0]!, sources, undefined, energy)!;
    const end = wet[0]!.length;
    expect(end).toBeGreaterThan(N);
    // What was heard while trying it: the clip's processed audio from its cache, tail included.
    const tried = new Map(sources);
    tried.set(fxSourceId(clip), { channels: wet.map((x) => engine.load(x)), energy });
    const span = end + RATE / 10;
    const heard = renderMix(engine, withFx, tried, 0, span);
    const { q, made } = commit(withFx, clip, sources);
    expect(made[0]!.spans).toEqual([{ from: 0, to: end, joinIn: false, joinOut: false }]);
    const take = q.tracks[0]!.clips[0]!;
    expect([take.start, take.start + take.length]).toEqual([0, end]);
    const after = renderMix(engine, q, sources, 0, span);
    let worst = 0;
    for (let i = 0; i < span; i++) worst = Math.max(worst, Math.abs(after.l[i]! - heard.l[i]!), Math.abs(after.r[i]! - heard.r[i]!));
    expect(worst).toBeLessThan(1e-6);
  });

  it("a mono clip a reverb makes stereo is held at the level the mono channel played it", () => {
    const { p, clip, sources } = setup();
    const withFx = ok(addEffect(p, clip, "reverb"));
    const t = withFx.tracks[0]!;
    const energy = { dry: 0, wet: 0 };
    const wet = renderClipFx(engine, withFx, t, t.clips[0]!, sources, undefined, energy)!;
    expect(wet.length).toBe(2);
    const tried = new Map(sources);
    tried.set(fxSourceId(clip), { channels: wet.map((x) => engine.load(x)), energy });
    // The mono channel played the clip at −3 dB on each side; the stereo result plays on both
    // sides at full level: what is heard, summed over both sides, is as loud as before.
    const span = wet[0]!.length;
    const E = (m: { l: Float32Array<ArrayBuffer>; r: Float32Array<ArrayBuffer> }) => {
      const l = engine.load(m.l);
      const r = engine.load(m.r);
      try {
        return engine.kEnergy(l, r, RATE);
      } finally {
        engine.free(l);
        engine.free(r);
      }
    };
    expect(E(renderMix(engine, withFx, tried, 0, span)) / E(renderMix(engine, p, sources, 0, span))).toBeCloseTo(1, 4);
  });

  it("a set's effect is matched with one gain: an EQ that lifts one clip and not the other keeps the lift", () => {
    // Two clips on one channel, equally loud: a 440 Hz tone, then a 3 kHz tone.
    let { p, clip, sources } = setup();
    const s2 = addSource(p, { name: "Bell", fingerprint: "bell", length: N as never, channels: 1 });
    p = ok(s2);
    const b = new Float32Array(N);
    for (let i = 0; i < N; i++) b[i] = 0.25 * engine.sine(i, 3_000, RATE);
    sources = new Map(sources);
    sources.set(s2.ok ? s2.id! : "", { channels: [engine.load(b)] });
    const c2 = placeClip(p, p.tracks[0]!.id, s2.ok ? s2.id! : "", N);
    p = ok(c2);
    const set = makeSet(p, [clip, c2.ok ? c2.id! : ""], 2);
    p = ok(set);
    const setId = p.sets[0]!.id;
    const e = addEffect(p, setId, "eq");
    const withFx = ok(setEqBands(ok(e), setId, e.ok ? e.id! : "", [{ kind: "peaking", freq: 440, q: 4, gainDb: 12, on: true }]));
    const made = renderFxSelection(engine, withFx, setId, sources)[0]!;
    expect(made.gains[0]!).toBe(made.gains[1]!);
    const dry = renderTrack(engine, p, p.tracks[0]!, sources, made.origin, made.channels[0]!.length);
    const at = (x: Float32Array, from: number, to: number) => {
      const l = engine.load(x.slice(from - made.origin, to - made.origin) as Float32Array<ArrayBuffer>);
      try {
        return engine.integratedLoudness(l, null, RATE);
      } finally {
        engine.free(l);
      }
    };
    const apart = (x: Float32Array) => at(x, RATE / 2, N) - at(x, N + RATE / 2, 2 * N);
    // The 12 dB lift is kept (each clip matched on its own would have taken it back)...
    expect(apart(made.channels[0]!) - apart(engine.read(dry.l))).toBeGreaterThan(11);
    // ...and the set as a whole is as loud as it was.
    const E = (x: Float32Array) => {
      const l = engine.load(x.slice() as Float32Array<ArrayBuffer>);
      try {
        return engine.kEnergy(l, null, RATE);
      } finally {
        engine.free(l);
      }
    };
    try {
      expect(E(made.channels[0]!) / E(engine.read(dry.l))).toBeCloseTo(1, 3);
    } finally {
      freeTrack(engine, dry);
    }
  });

  it("effects on several clips run wholesale: one render from the first clip's start to the last one's tail, put in as one longer take (owner's list, 2026-12-20)", () => {
    // Two half-second clips on one channel with a second of silence between them, made a set,
    // with a Delay on the set.
    let { p, clip, sources } = setup();
    const t = p.tracks[0]!;
    p = { ...p, tracks: [{ ...t, clips: [{ ...t.clips[0]!, length: (RATE / 2) as never }] }] };
    const c2 = placeClip(p, t.id, p.pool[0]!.id, RATE * 3 / 2, RATE / 2, RATE / 2);
    p = ok(c2);
    const second = c2.ok ? c2.id! : "";
    p = ok(makeSet(p, [clip, second], 2));
    const setId = p.sets[0]!.id;
    const withFx = withHostAutoGain(ok(addEffect(p, setId, "delay")), setId, false);
    const tr = withFx.tracks[0]!;
    // The first clip leads: its render holds both clips and the gap; the second renders nothing.
    expect(renderClipFx(engine, withFx, tr, tr.clips[1]!, sources)).toBeNull();
    const lead = renderClipFx(engine, withFx, tr, tr.clips[0]!, sources)!;
    expect(lead[0]!.length).toBeGreaterThan(2 * RATE);
    // Put in as one take covering both clips, the gap and the tail.
    const tried = new Map(sources);
    tried.set(fxSourceId(clip), { channels: lead.map((x) => engine.load(x)) });
    const { made, ids } = commit(withFx, setId, new Map(sources), false);
    expect(made[0]!.spans.length).toBe(1);
    expect(made[0]!.spans[0]!.from).toBe(0);
    expect(made[0]!.spans[0]!.to).toBeGreaterThan(2 * RATE);
    expect(ids.length).toBe(1);
    // The Delay is linear, so the wholesale render is each clip's echoes added: the second clip
    // is heard once, inside the leader's render, never again on its own.
    const solo = (keep: string) => {
      const q = { ...withFx, tracks: [{ ...tr, clips: tr.clips.filter((c) => c.id === keep) }], sets: [] };
      const host = keep;
      const r = ok(addEffect(q, host, "delay"));
      const w = renderClipFx(engine, withHostAutoGain(r, host, false), r.tracks[0]!, r.tracks[0]!.clips[0]!, sources)!;
      return { w: w[0]!, at: r.tracks[0]!.clips[0]!.start };
    };
    const a = solo(clip);
    const b2 = solo(second);
    const heard = renderTrack(engine, withFx, tr, tried, 0, 3 * RATE);
    try {
      const got = engine.read(heard.l);
      let worst = 0;
      for (let i = 0; i < 3 * RATE; i++) {
        const want = (a.w[i - a.at] ?? 0) + (b2.w[i - b2.at] ?? 0);
        worst = Math.max(worst, Math.abs(got[i]! - want));
      }
      expect(worst).toBeLessThan(1e-5);
    } finally {
      freeTrack(engine, heard);
    }
  });
});
