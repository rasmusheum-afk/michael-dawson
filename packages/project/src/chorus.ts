// Chorus after the owner's Quad Chorus artifact (owner's notes, 2026-12-10: "All FX should
// closely match their corresponding artifacts both in processing and interface";
// reference/demos/quad-chorus.html; docs/spec/modules/chorus.md): its settings, presets and their
// edits. Each edit is one named step: a dial, a switch, a take, a lane node, a speed change, a
// territory node, a microphone, a preset. Lanes and the Leslie's speed changes sit along the
// host's span from 0 to 1, as the artifact's sit along its loop.

import { CHORUS_SYNC, withModule } from "./desk.ts";
import type { ChorusModule, ChorusNode, ChorusQuad, ChorusSeg, Edit, Project } from "./model.ts";

const flatLane = (): readonly ChorusNode[] => [{ u: 0, db: 0 }, { u: 1, db: 0 }];

/** The artifact's `baseState` ("Everything": all four modules, gently). */
export const CHORUS_QUAD_DEFAULTS: ChorusQuad = {
  pow: [true, true, true, true],
  mute: [false, false, false, false],
  solo: [false, false, false, false],
  feed: [false, false, false, false],
  trim: [0, 0, 0, 0],
  bal: { x: 0.5, y: 0.5 },
  freq: Array.from({ length: 6 }, () => [0.25, 0.25, 0.25, 0.25] as const),
  lanes: [flatLane(), flatLane(), flatLane(), flatLane()],
  neg: { centre: false, separate: false, monoSafe: 0, hp: 100, lp: 20_000, width: 1, mix: 0.45 },
  dbl: { mode: "tape", delay: 28, wow: 10, rate: 0.6, flutter: 2, age: 0.25, scatter: 25, slew: 200, pan: 0.6, seed: 1 },
  cho: { voices: 8, detune: 12, scatter: 22, vib: 10, vibRate: 5.6, formant: 1.5, width: 0.8, air: 1, takes: [1], take: 0 },
  chr: { rate: 0.7, sync: false, depth: 2.5, delay: 13, voices: 2, stereo: 1, colour: 0.25, feedback: 0 },
  les: { segs: [{ u: 0, v: 1 }, { u: 0.375, v: 2 }, { u: 0.75, v: 1 }], inertia: 1, balance: 0, drive: 0.2, xover: 800, mics: [{ x: -0.6, y: 0.7 }, { x: 0.6, y: 0.7 }] },
};

/** A new Chorus's state: the defaults with its own Doubler wobble and Choir take. */
export function chorusQuadFor(seed: number): ChorusQuad {
  const s = (seed % 1_000_000) + 1;
  return { ...CHORUS_QUAD_DEFAULTS, dbl: { ...CHORUS_QUAD_DEFAULTS.dbl, seed: s }, cho: { ...CHORUS_QUAD_DEFAULTS.cho, takes: [s], take: 0 } };
}

/** What a preset changes, as the artifact writes its presets (over its defaults). */
export interface ChorusPreset {
  readonly pow?: ChorusQuad["pow"];
  readonly feed?: ChorusQuad["feed"];
  readonly bal?: Partial<ChorusQuad["bal"]>;
  readonly neg?: Partial<ChorusQuad["neg"]>;
  readonly dbl?: Partial<ChorusQuad["dbl"]>;
  readonly cho?: Partial<ChorusQuad["cho"]>;
  readonly chr?: Partial<ChorusQuad["chr"]>;
  readonly les?: Partial<ChorusQuad["les"]>;
}

/** The artifact's presets and their tips. */
export const CHORUS_PRESETS: readonly { readonly name: string; readonly tip: string; readonly set: ChorusPreset }[] = [
  { name: "Everything", tip: "All four modules, gently.", set: {} },
  { name: "Revolver double", tip: "Tape double only. Best on a sung phrase.", set: { pow: [true, false, false, false], dbl: { delay: 34, wow: 14, rate: 0.55, flutter: 3, age: 0.5, pan: 0.7 }, bal: { x: 0.1, y: 0.1 }, neg: { mix: 0.5 } } },
  { name: "Organ swell", tip: "Chorus into Leslie. Best on organ chords.", set: { pow: [false, false, true, true], feed: [false, false, false, true], chr: { rate: 0.5, depth: 2, delay: 11, voices: 2, colour: 0 }, les: { drive: 0.3, inertia: 1.2 }, bal: { x: 0.6, y: 0.8 }, neg: { mix: 0.75, hp: 60 } } },
  { name: "Gospel choir", tip: "Choir and chorus. Best on a sung phrase.", set: { pow: [false, true, true, false], cho: { voices: 16, detune: 16, scatter: 30, vib: 14, formant: 2.5, width: 0.9, air: 2 }, chr: { rate: 0.4, depth: 2, delay: 15, voices: 3, colour: 0.1 }, bal: { x: 0.6, y: 0.4 }, neg: { mix: 0.55 } } },
  { name: "Juno shimmer", tip: "Chorus only, with BBD colour. Best on guitar.", set: { pow: [false, false, true, false], chr: { rate: 0.9, depth: 3.2, delay: 12, voices: 2, stereo: 1, colour: 0.6 }, bal: { x: 0.2, y: 0.9 }, neg: { mix: 0.5 } } },
  { name: "Wide pad", tip: "Choir and slow chorus, centred. Best on organ chords.", set: { pow: [false, true, true, false], cho: { voices: 12, detune: 10, scatter: 18, vib: 6, formant: 1, width: 1, air: 3 }, chr: { rate: 0.25, depth: 3.5, delay: 16, voices: 4, colour: 0.2, feedback: 0.2 }, bal: { x: 0.5, y: 0.6 }, neg: { mix: 0.6, centre: true } } },
];

/** A preset over the defaults (the artifact's `applyPreset`), keeping this module's own wobble
 *  and takes so two Choruses on the same preset still differ. */
export function chorusPreset(q: ChorusQuad, set: ChorusPreset): ChorusQuad {
  const d = CHORUS_QUAD_DEFAULTS;
  return {
    ...d,
    pow: set.pow ?? d.pow,
    feed: set.feed ?? d.feed,
    bal: { ...d.bal, ...set.bal },
    neg: { ...d.neg, ...set.neg },
    dbl: { ...d.dbl, ...set.dbl, seed: q.dbl.seed },
    cho: { ...d.cho, ...set.cho, takes: q.cho.takes, take: q.cho.take },
    chr: { ...d.chr, ...set.chr },
    les: { ...d.les, ...set.les },
  };
}

/** Which preset these settings are, or null when they are custom. */
export function chorusPresetOf(q: ChorusQuad): string | null {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return CHORUS_PRESETS.find((p) => same(chorusPreset(q, p.set), q))?.name ?? null;
}

/** The note a rate snaps to at `bpm` (the artifact's `snapNote` over its `SYNC`, the same notes
 *  as `CHORUS_SYNC`): the nearest in ratio. Only division and comparison, so the choice is the
 *  same everywhere. */
export function chorusNote(hz: number, bpm: number): (typeof CHORUS_SYNC)[number] {
  let best: (typeof CHORUS_SYNC)[number] = CHORUS_SYNC[0];
  let far = Infinity;
  for (const n of CHORUS_SYNC) {
    const at = bpm / 60 / n.beats;
    const r = hz > at ? hz / at : at / hz;
    if (r < far) {
      far = r;
      best = n;
    }
  }
  return best;
}

/** The most speed changes and lane nodes the artifact's editing keeps apart (1 % and 0.4 %). */
export const CHORUS_MAX_SEGS = 64;
export const CHORUS_MAX_NODES = 64;

/** Why the Quad Chorus settings cannot be kept, or null (the artifact's dial ranges). */
export function checkChorusQuad(q: ChorusQuad): string | null {
  const within = (v: unknown, a: number, b: number) => typeof v === "number" && v >= a && v <= b;
  const whole = (v: unknown, a: number, b: number) => Number.isInteger(v) && (v as number) >= a && (v as number) <= b;
  const four = (a: unknown, ok: (v: unknown) => boolean) => Array.isArray(a) && a.length === 4 && a.every(ok);
  const flag = (v: unknown) => typeof v === "boolean";
  if (!four(q.pow, flag) || !four(q.mute, flag) || !four(q.solo, flag) || !four(q.feed, flag)) return "Each module's switches are on or off.";
  if (q.feed[0]) return "The Doubler is first: there is no module before it to feed from.";
  if (!four(q.trim, (v) => within(v, -24, 6))) return "Trim goes from −24 to +6 dB.";
  if (!within(q.bal?.x, 0, 1) || !within(q.bal?.y, 0, 1)) return "The Blend puck stays inside its square.";
  if (!Array.isArray(q.freq) || q.freq.length !== 6 || !q.freq.every((n) => four(n, (v) => within(v, 0, 1)) && Math.abs(n[0] + n[1] + n[2] + n[3] - 1) <= 1e-6)) return "Each territory node shares the whole spectrum among the four modules.";
  if (!Array.isArray(q.lanes) || q.lanes.length !== 4) return "Each module has one level lane.";
  for (const lane of q.lanes) {
    if (!Array.isArray(lane) || lane.length < 2 || lane.length > CHORUS_MAX_NODES) return `A level lane has 2 to ${CHORUS_MAX_NODES} nodes.`;
    if (lane[0]!.u !== 0 || lane[lane.length - 1]!.u !== 1 || lane.some((nd, i) => !within(nd.u, 0, 1) || !within(nd.db, -24, 6) || (i > 0 && nd.u < lane[i - 1]!.u))) return "A level lane runs from the start to the end, from −24 to +6 dB.";
  }
  const n = q.neg;
  if (!flag(n.centre) || !flag(n.separate)) return "Centre and Separate are on or off.";
  if (!within(n.monoSafe, 0, 1)) return "Mono-safe goes from 0 to 100 %.";
  if (!within(n.hp, 20, 1000)) return "Low cut goes from 20 Hz (off) to 1 kHz.";
  if (!within(n.lp, 2000, 20_000)) return "High cut goes from 2 kHz to 20 kHz (off).";
  if (!within(n.width, 0, 2)) return "Width goes from 0 to 200 %.";
  if (!within(n.mix, 0, 1)) return "Mix goes from 0 to 100 %.";
  const d = q.dbl;
  if (d.mode !== "tape" && d.mode !== "natural") return "The Doubler is Tape or Natural.";
  if (!within(d.delay, -40, 90)) return "The Doubler's delay goes from −40 ms (ahead of the lead) to 90 ms.";
  if (!within(d.wow, 0, 40)) return "Wow goes from 0 to 40 cents.";
  if (!within(d.rate, 0.1, 2)) return "Wow rate goes from 0.1 to 2 Hz.";
  if (!within(d.flutter, 0, 12)) return "Flutter goes from 0 to 12 cents.";
  if (!within(d.age, 0, 1)) return "Age goes from 0 to 100 %.";
  if (!within(d.scatter, 0, 60)) return "Scatter goes from 0 to ±60 ms.";
  if (!within(d.slew, 50, 600)) return "Slew goes from 50 to 600 ms.";
  if (!within(d.pan, -1, 1)) return "The Doubler's pan goes from full left to full right.";
  if (!whole(d.seed, 0, 4e9)) return "A seed is a whole number.";
  const c = q.cho;
  if (!whole(c.voices, 2, 24)) return "The Choir has 2 to 24 voices.";
  if (!within(c.detune, 0, 40)) return "Detune goes from 0 to 40 cents.";
  if (!within(c.scatter, 0, 60)) return "Timing goes from 0 to 60 ms.";
  if (!within(c.vib, 0, 40)) return "Vibrato goes from 0 to 40 cents.";
  if (!within(c.vibRate, 3, 8)) return "Vibrato rate goes from 3 to 8 Hz.";
  if (!within(c.formant, 0, 6)) return "Formant goes from 0 to ±6 semitones.";
  if (!within(c.width, 0, 1)) return "The Choir's width goes from 0 to 100 %.";
  if (!within(c.air, 0, 6)) return "Air goes from 0 to +6 dB.";
  if (!Array.isArray(c.takes) || c.takes.length < 1 || c.takes.length > 4 || !c.takes.every((s) => whole(s, 0, 4e9))) return "The Choir keeps one to four takes, each a whole-number seed.";
  if (!whole(c.take, 0, c.takes.length - 1)) return "The take heard is one of the Choir's takes.";
  const s = q.chr;
  if (!within(s.rate, 0.05, 8)) return "The Chorus's rate goes from 0.05 to 8 Hz.";
  if (!flag(s.sync)) return "Sync is on or off.";
  if (!within(s.depth, 0.2, 8)) return "Depth goes from 0.2 to 8 ms.";
  if (!within(s.delay, 3, 30)) return "The Chorus's delay goes from 3 to 30 ms.";
  if (!whole(s.voices, 1, 4)) return "The Chorus has 1 to 4 voices.";
  if (!within(s.stereo, 0, 1)) return "Stereo goes from 0 to 100 %.";
  if (!within(s.colour, 0, 1)) return "Colour goes from 0 to 100 %.";
  if (!within(s.feedback, -0.6, 0.6)) return "Feedback goes from −0.60 to +0.60.";
  const l = q.les;
  if (!Array.isArray(l.segs) || l.segs.length < 1 || l.segs.length > CHORUS_MAX_SEGS) return `The Leslie's speed lane has 1 to ${CHORUS_MAX_SEGS} parts.`;
  if (l.segs[0]!.u !== 0 || l.segs.some((g, i) => !(g.u >= 0 && g.u < 1) || ![0, 1, 2].includes(g.v) || (i > 0 && g.u <= l.segs[i - 1]!.u))) return "Each part of the speed lane starts after the one before, at Stop, Slow or Fast.";
  if (!within(l.inertia, 0.3, 3)) return "Inertia goes from ×0.30 to ×3.";
  if (!within(l.balance, -1, 1)) return "Horn and drum balance goes from drum +6 dB to horn +6 dB.";
  if (!within(l.drive, 0, 1)) return "Drive goes from 0 to 100 %.";
  if (!within(l.xover, 400, 1200)) return "The crossover goes from 400 to 1200 Hz.";
  if (!Array.isArray(l.mics) || l.mics.length !== 2 || !l.mics.every((m) => within(m.x, -1.3, 1.3) && within(m.y, 0.35, 1.2))) return "The microphones stay in front of the cabinet.";
  return null;
}

/** A change to the Quad Chorus settings, each part merged into its own. */
export interface ChorusQuadPatch {
  readonly pow?: ChorusQuad["pow"];
  readonly mute?: ChorusQuad["mute"];
  readonly solo?: ChorusQuad["solo"];
  readonly feed?: ChorusQuad["feed"];
  readonly trim?: ChorusQuad["trim"];
  readonly bal?: Partial<ChorusQuad["bal"]>;
  readonly freq?: ChorusQuad["freq"];
  readonly lanes?: ChorusQuad["lanes"];
  readonly neg?: Partial<ChorusQuad["neg"]>;
  readonly dbl?: Partial<ChorusQuad["dbl"]>;
  readonly cho?: Partial<ChorusQuad["cho"]>;
  readonly chr?: Partial<ChorusQuad["chr"]>;
  readonly les?: Partial<ChorusQuad["les"]>;
}

/** The settings after a patch. */
export function patchChorusQuad(q: ChorusQuad, patch: ChorusQuadPatch): ChorusQuad {
  return {
    ...q,
    ...(patch.pow ? { pow: patch.pow } : {}),
    ...(patch.mute ? { mute: patch.mute } : {}),
    ...(patch.solo ? { solo: patch.solo } : {}),
    ...(patch.feed ? { feed: patch.feed } : {}),
    ...(patch.trim ? { trim: patch.trim } : {}),
    ...(patch.freq ? { freq: patch.freq } : {}),
    ...(patch.lanes ? { lanes: patch.lanes } : {}),
    bal: { ...q.bal, ...patch.bal },
    neg: { ...q.neg, ...patch.neg },
    dbl: { ...q.dbl, ...patch.dbl },
    cho: { ...q.cho, ...patch.cho },
    chr: { ...q.chr, ...patch.chr },
    les: { ...q.les, ...patch.les },
  };
}

/** Change the Chorus after the Quad Chorus artifact: one step. The settings must stay in range
 *  (refused in words otherwise), and at least one module stays on. */
export function setChorusQuad(p: Project, hostId: string, moduleId: string, patch: ChorusQuadPatch | ((q: ChorusQuad) => ChorusQuad | string)): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "chorus" || !m.quad) return "That module is not the Quad Chorus.";
    const next = typeof patch === "function" ? patch(m.quad) : patchChorusQuad(m.quad, patch);
    if (typeof next === "string") return next;
    if (!next.pow.some(Boolean)) return "One module stays on. To hear none of them, turn Mix down or bypass Chorus.";
    const why = checkChorusQuad(next);
    if (why) return why;
    return { ...m, quad: next } satisfies ChorusModule;
  });
}

/** Switch an older Chorus to the Quad Chorus artifact's (one step): its own seeds stay. */
export function switchToQuadChorus(p: Project, hostId: string, moduleId: string): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "chorus") return "That module is not Chorus.";
    if (m.quad) return m;
    return { ...m, quad: { ...CHORUS_QUAD_DEFAULTS, dbl: { ...CHORUS_QUAD_DEFAULTS.dbl, seed: m.doubler.seed }, cho: { ...CHORUS_QUAD_DEFAULTS.cho, takes: [m.choir.seed], take: 0 } } };
  });
}

/** The next seed for a new wobble or a new take: the same each time from the same seed. */
export function nextChorusSeed(seed: number): number {
  return ((seed * 1_103_515_245 + 12_345) % 2_147_483_647) % 4_000_000_000;
}

/** A new take for the Choir (the artifact's "New take"): up to four are kept; past four, the one
 *  heard is cast again. */
export function newChorusTake(q: ChorusQuad): ChorusQuad {
  const c = q.cho;
  const seed = nextChorusSeed(Math.max(...c.takes));
  if (c.takes.length < 4) return { ...q, cho: { ...c, takes: [...c.takes, seed], take: c.takes.length } };
  return { ...q, cho: { ...c, takes: c.takes.map((s, i) => (i === c.take ? seed : s)) } };
}

/** The Leslie's speed lane split at `u` (the artifact's `splitAt`): the new part takes the other
 *  running speed (Slow ↔ Fast; from Stop, Slow). Null when `u` is within 1 % of a change. */
export function splitChorusSpeed(segs: readonly ChorusSeg[], u: number): { segs: readonly ChorusSeg[]; at: number } | null {
  let k = 0;
  while (k + 1 < segs.length && segs[k + 1]!.u < u) k++;
  const lo = segs[k]!.u;
  const hi = k + 1 < segs.length ? segs[k + 1]!.u : 1;
  if (u - lo < 0.01 || hi - u < 0.01 || segs.length >= CHORUS_MAX_SEGS) return null;
  const v: ChorusSeg["v"] = segs[k]!.v === 1 ? 2 : 1;
  return { segs: [...segs.slice(0, k + 1), { u, v }, ...segs.slice(k + 1)], at: k + 1 };
}
