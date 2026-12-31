import { Engine, FADE, READING, SEAM, sings, spanOf, WORKING_LUFS, type Held, type Part } from "@md/ledley";
import { encodeMp3 } from "../../../web/src/workers/mp3.ts";
import { LEAST_FIT, NEAR_FIT, PEAK, type FromWorker, type Job, type Join, type Piece, type Results, type Source, type ToWorker } from "./jobs.ts";
import { readPlain, wavFile, type Audio } from "./readAudio.ts";
import { fetchRender, keep } from "./renders.ts";

const scope = self as unknown as { onmessage: ((e: MessageEvent<ToWorker>) => void) | null; postMessage(m: FromWorker, t?: Transferable[]): void };
let module: WebAssembly.Module;
let engine: Engine;
let rate = 48_000;
let parts: readonly Part[] = [];
let keys: readonly string[] = [];
let lead = "";

/** A fresh engine: memory in WebAssembly grows and never shrinks, and a failure can leave it broken. */
function renew(): void {
  engine = new Engine(module);
  engine.setParts(parts, rate);
  lead = "";
}

async function open(s: Source): Promise<Audio> {
  const a = "audio" in s ? s.audio : readPlain(await s.file.arrayBuffer(), s.file.name);
  if (!a.channels[0]?.length) throw new Error("It is empty.");
  for (const c of a.channels) {
    const i = c.findIndex((v) => !Number.isFinite(v));
    if (i >= 0) throw new Error(`It is damaged ${(i / a.rate).toFixed(2)} s in: a sample there is not a number.`);
  }
  return a;
}
async function take(s: Source): Promise<Held> {
  const a = await open(s);
  return engine.take(a.channels, a.rate, rate);
}

/** The recording, laid again at each of `copies` samples after its start. */
function spread(x: Held, copies: readonly number[] | undefined): Held {
  if (!copies?.length) return x;
  const one = engine.read(x);
  const out = new Float32Array(one.length + Math.max(...copies));
  for (const at of [0, ...copies]) for (let i = 0; i < one.length; i++) out[at + i]! += one[i]!;
  engine.free(x);
  return engine.hold(out);
}

/** A render laid out over `length` samples. */
async function lay(name: string, length = 0): Promise<Held> {
  const r = await fetchRender(name);
  const x = new Float32Array(length || r.from + r.x.length);
  x.set(r.x.subarray(0, Math.max(0, x.length - r.from)), Math.min(r.from, x.length));
  return engine.hold(x);
}
const put = (name: string, x: Held) => keep(name, engine.read(x));

/** The Magic crossfades between these stretches, one after the other: a take that was slid into phase
 *  stays slid until its end. */
async function joinsOf(pieces: readonly Piece[], length: number): Promise<Map<number, Join>> {
  const out = new Map<number, Join>();
  const held = new Map<string, { x: Held; powers: Float64Array }>();
  const get = async (name: string) => {
    let h = held.get(name);
    if (!h) {
      const x = await lay(name, length);
      held.set(name, (h = { x, powers: engine.powers(x, rate) }));
    }
    return h;
  };
  let read = 0;
  try {
    for (let i = 1; i < pieces.length; i++) {
      const [a, b] = [pieces[i - 1]!, pieces[i]!];
      const before = read;
      read = 0;
      if (!b.magic) continue;
      const half = Math.round(b.fadeIn / 2);
      const [from, to] = [Math.max(0, b.from - half), Math.min(length, b.from + half)];
      if (a.name === b.name && before === 0) {
        out.set(b.from, { ok: false, reason: "Both sides are the same take: there is nothing to cross over.", from, to });
        continue;
      }
      const [p, q] = [await get(a.name), await get(b.name)];
      const gains = [engine.match(p.powers, a.from, a.to, rate) + a.gain, engine.match(q.powers, b.from, b.to, rate) + b.gain] as const;
      const r = engine.join(p.x, q.x, rate, { from, to, line: b.from, gains, read: before, margin: Math.round(SEAM * rate) }, b.magic);
      if (r.ok) read = r.shift;
      out.set(b.from, { ...r, from, to });
      for (const [name, h] of held) if (name !== b.name) {
        engine.free(h.x);
        held.delete(name);
      }
    }
  } finally {
    for (const h of held.values()) engine.free(h.x);
  }
  return out;
}

async function run<K extends Job["do"]>(job: Extract<Job, { do: K }>): Promise<Results[K]>;
async function run(j: Job): Promise<Results[Job["do"]]> {
  switch (j.do) {
    case "analyse": {
      const file = await open(j.source);
      // Before its channels are mixed and its rate changed: both bend what was cut flat.
      const clip = engine.clipped(file.channels);
      let x = engine.take(file.channels, file.rate, rate);
      const fits = engine.find(x, parts.length, rate);
      const k = j.on === null ? -1 : parts.findIndex((p) => p.id === j.on);
      // Two tracks with the same chords fit the same recording: then its name decides.
      const said = fits.find((f) => f.fit >= fits[0]!.fit - NEAR_FIT && j.named.includes(parts[f.part]!.id));
      const best = k >= 0 ? fits.find((f) => f.part === k) : (said ?? fits[0]);
      const on = best && (k >= 0 || best.fit >= LEAST_FIT) ? best : null;
      const voice = sings(j.path, on ? parts[on.part]!.label : "") ? engine.voice(x, rate) : null;
      const places = on ? engine.places(on, rate) : [];
      const origin = on ? (parts[on.part]!.notes[0]?.start ?? 0) : 0;
      let copies: number[] = [];
      let read = on;
      let span = 0;
      if (on && j.places?.length) {
        // Each place to the sample, then all of them together as one longer recording.
        const each = j.places.map((p) => engine.measure(x, rate, { ...on, offset: origin + p }));
        span = spanOf(parts[on.part]!, each[0]!.reads);
        const at = [...new Set(each.map((m) => Math.round(m.offset)))].sort((a, b) => a - b);
        copies = at.slice(1).map((p) => p - at[0]!);
        x = spread(x, copies);
        read = { ...on, offset: at[0]! };
      }
      const m = engine.measure(x, rate, read);
      if (on && !j.places?.length) span = spanOf(parts[on.part]!, m.reads);
      const seconds = x.length / rate;
      engine.free(x);
      const other = fits.find((f) => f.part !== on?.part);
      return {
        id: j.id, part: on ? parts[on.part]!.id : null, ...(on ? { of: keys[on.part]! } : {}), offset: on ? m.offset : 0, octave: on?.octave ?? 0, fit: best?.fit ?? 0, rival: on?.rival ?? 0,
        ...(on ? { origin, places, span } : {}), ...(copies.length ? { copies } : {}),
        next: other ? { part: parts[other.part]!.id, fit: other.fit } : null,
        seconds, level: m.level, floor: m.floor, sound: { clip, ...m.sound }, by: READING, ...(voice ? { voice } : {}), clean: m.clean, comb: m.comb, lufs: m.lufs, reads: on ? m.reads : [],
      };
    }
    case "render": {
      const raw = spread(await take(j.source), j.at.copies);
      const { out: x, report: first } = engine.first(raw, rate, j.part, j.at, j.chain, j.groove, j.length);
      engine.free(raw);
      let second = null;
      if (j.lead) {
        if (lead !== j.lead) {
          const l = await lay(j.lead, j.length);
          engine.lead(l, rate);
          engine.free(l);
          lead = j.lead;
        }
        second = engine.second(x, rate, j.moved, j.chain);
      }
      // Last, so that nothing after it can bring back what it shut out.
      if (j.chain.gate.on) engine.gate(x, rate, j.moved, j.at.octave, j.chain);
      const bytes = await put(j.out, x);
      engine.free(x);
      return { first, second, bytes };
    }
    case "joins":
      return joinsOf(j.pieces, j.length);
    case "comp": {
      const joins = await joinsOf(j.pieces, j.length);
      const out = engine.hold(j.length);
      const seam = 2 * Math.round(SEAM * rate);
      const [short, plain] = [Math.round(FADE * rate), [] as string[]];
      for (const name of new Set(j.pieces.map((p) => p.name))) {
        const x = await lay(name, j.length);
        const powers = engine.powers(x, rate);
        j.pieces.forEach((p, i) => {
          if (p.name !== name) return;
          const next = j.pieces[i + 1];
          const [a, b] = [joins.get(p.from), next && joins.get(next.from)];
          const gain = engine.match(powers, p.from, p.to, rate) + p.gain;
          engine.splice(out, x, a?.ok ? a.to : p.from, b?.ok ? b.from : p.to, gain, a ? (a.ok ? seam : short) : p.fadeIn, b ? (b.ok ? seam : short) : p.fadeOut, a?.ok ? a.shift : 0);
        });
        engine.free(x);
      }
      for (const [at, r] of joins) {
        if (!r.ok) {
          plain.push(`${(at / rate).toFixed(2)} s: ${r.reason}`);
          continue;
        }
        const x = new Float32Array(j.length);
        const from = r.from - seam / 2;
        for (let i = Math.max(0, -from); i < r.x.length && from + i < j.length; i++) x[from + i] = r.x[i]!;
        const h = engine.hold(x);
        engine.splice(out, h, r.from, r.to, 0, seam, seam);
        engine.free(h);
      }
      // As every file leaves step six: a stretch turned far up is held, never cut off.
      engine.limit(out, rate, -1);
      const bytes = await put(j.out, out);
      engine.free(out);
      return { bytes, plain };
    }
    case "loose": {
      const x = await take(j.source);
      engine.finish(x, null, rate, WORKING_LUFS, -1);
      const bytes = await put(j.out, x);
      engine.free(x);
      return { bytes };
    }
    case "sum": {
      let length = j.length;
      const cache = new Map<string, Awaited<ReturnType<typeof fetchRender>>>();
      if (!length) for (const i of j.items) {
        const r = await fetchRender(i.name);
        length = Math.max(length, r.from + r.x.length);
        if (j.items.length === 1) cache.set(i.name, r);
      }
      cache.clear();
      const l = engine.hold(length);
      const r = j.set.stereo ? engine.hold(length) : null;
      for (const i of j.items) {
        const x = await lay(i.name, length);
        for (const [from, to] of i.cuts) engine.carve(x, from, to, FADE * rate);
        if (j.set.highPass) engine.lowCut(x, rate, j.set.highPass);
        if (r) {
          const [a, b] = engine.pan(i.pan, j.set.power);
          engine.add(l, x, a);
          engine.add(r, x, b);
        } else engine.add(l, x);
        engine.free(x);
      }
      const read = engine.finish(l, r, rate, j.set.target, j.set.ceiling);
      if (!j.to) {
        const sound = [engine.read(l), ...(r ? [engine.read(r)] : [])];
        engine.free(l, r);
        return { ...read, seconds: length / rate, sound };
      }
      const f = j.set.format;
      let file: Blob;
      if (f === "mp3") file = new Blob([await encodeMp3(engine.read(l), r && engine.read(r), rate)], { type: "audio/mpeg" });
      else if (f === "wav32") {
        const [a, b] = [engine.read(l), r && engine.read(r)];
        const v = new Float32Array(length * (b ? 2 : 1));
        if (b) for (let i = 0; i < length; i++) {
          v[2 * i] = a[i]!;
          v[2 * i + 1] = b[i]!;
        }
        else v.set(a);
        file = wavFile(new Uint8Array(v.buffer), 32, r ? 2 : 1, rate);
      } else file = wavFile(engine.pcm(l, r, f === "wav16" ? 16 : 24, 1), f === "wav16" ? 16 : 24, r ? 2 : 1, rate);
      engine.free(l, r);
      const w = await (await j.to.folder.getFileHandle(j.to.name, { create: true })).createWritable();
      await w.write(file);
      await w.close();
      return { ...read, seconds: length / rate, sound: null };
    }
    case "load": {
      let from = 0;
      let x: Float32Array<ArrayBuffer>;
      if (typeof j.from === "string") ({ from, x } = await fetchRender(j.from));
      else {
        const h = spread(await take(j.from), j.copies);
        x = engine.read(h);
        engine.free(h);
      }
      const peaks = new Float32Array(Math.ceil(x.length / PEAK));
      for (let i = 0; i < x.length; i++) {
        x[i]! *= j.gain;
        const v = Math.abs(x[i]!);
        const k = (i / PEAK) | 0;
        if (v > peaks[k]!) peaks[k] = v;
      }
      let powers = new Float64Array(0);
      if (j.length) {
        // On the song, as it is spliced, so that what is heard is as loud as what is made.
        const at = typeof j.from === "string" ? from : Math.round(j.at);
        const song = new Float32Array(j.length);
        for (let i = Math.max(0, -at); i < x.length && at + i < j.length; i++) song[at + i] = x[i]!;
        const h = engine.hold(song);
        powers = engine.powers(h, rate);
        engine.free(h);
      }
      return { from, x, peaks, powers };
    }
  }
}

scope.onmessage = async (e) => {
  const m = e.data;
  if ("start" in m) {
    module = m.start;
    renew();
  } else if ("parts" in m) {
    ({ parts, rate, keys } = m);
    renew();
  } else {
    let stale = false;
    try {
      const value = await run(m.job as Extract<Job, { do: "load" }>);
      const sum = value as unknown as Results["sum"];
      scope.postMessage({ n: m.n, ok: true, value }, m.job.do === "load" ? [value.x.buffer, value.peaks.buffer] : m.job.do === "sum" ? (sum.sound ?? []).map((x) => x.buffer) : []);
    } catch (err) {
      // A stopped engine is replaced, so the next recording is not lost with this one.
      const trap = err instanceof WebAssembly.RuntimeError || err instanceof RangeError;
      scope.postMessage({ n: m.n, ok: false, reason: trap ? "The engine ran out of memory or stopped on it." : err instanceof Error ? err.message : String(err) });
      stale = true;
    }
    // After the answer, so that it is never lost: jobs wait in line behind this.
    if (stale || engine.bytes > 900 * 2 ** 20) {
      try {
        renew();
      } catch {}
    }
  }
};
