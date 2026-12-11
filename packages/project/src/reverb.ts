// Reverb after the owner's Quad Reverb artifact (owner's notes, 2026-12-10: "All FX should
// closely match their corresponding artifacts both in processing and interface";
// reference/demos/quad-reverb.html; docs/spec/modules/reverb.md): its settings, presets and their
// edits. Each edit is one named step: a dial, a switch, the puck, a territory node, the order, a
// trim handle, an envelope dot, a preset.

import { QUAD_SPACES, withModule } from "./desk.ts";
import type { Edit, Project, QuadReverb, ReverbModule } from "./model.ts";

/** The artifact's `defShares`: early sound leans to Room and Plate, late sound to Hall and Space. */
const AGE_SHARES: QuadReverb["age"] = [
  [0.55, 0.05, 0.3, 0.1],
  [0.4, 0.15, 0.3, 0.15],
  [0.15, 0.3, 0.3, 0.25],
  [0.05, 0.4, 0.2, 0.35],
  [0.02, 0.45, 0.13, 0.4],
  [0.01, 0.47, 0.12, 0.4],
];
/** Even shares at every node (the artifact's frequency territory, and both territories' Even). */
export const REVERB_EVEN_SHARES: QuadReverb["freq"] = Array.from({ length: 6 }, () => [0.25, 0.25, 0.25, 0.25] as const);

/** The artifact's `baseState`, with its engines' seeds (Hall 7, Plate 3, Space 5): what its
 *  presets are written over. */
export const QUAD_REVERB_BASE: QuadReverb = {
  room: { size: 0.5, absorb: 45, spread: 50, sx: 0.25, sy: 0.5, lx: 0.72, ly: 0.5 },
  hall: { decayS: 2.6, density: 0.7, motion: 0.35, low: 1.15, high: 0.6, buildMs: 25, seed: 7 },
  plate: { spring: false, decayS: 1.7, tone: 0.2, splash: 0.3, colour: 0.4, dx: 0.3, dy: 0.35, px: 0.7, py: 0.65, seed: 3 },
  space: { lib: "church", trimStart: 0, trimEnd: 1, env: [0, 0, 0, 0], stretch: 1, pitch: 0, tone: 0, swell: 0, seed: 5 },
  bal: { x: 0.5, y: 0.5 },
  trim: [0, 0, 0, 0],
  mute: [false, false, false, false],
  solo: [false, false, false, false],
  order: [0, 1, 2, 3],
  age: AGE_SHARES,
  freq: REVERB_EVEN_SHARES,
  size: 0,
  tone: 0,
  neg: { carve: 0.35, align: false, clarity: 3, holdMs: 90, hp: 20, lp: 20_000, width: 1, preMs: 0, mix: 0.3 },
};

/** What a preset changes, as the artifact writes its presets (over its `baseState`). */
export interface ReverbPreset {
  readonly room?: Partial<QuadReverb["room"]>;
  readonly hall?: Partial<QuadReverb["hall"]>;
  readonly plate?: Partial<QuadReverb["plate"]>;
  readonly space?: Partial<QuadReverb["space"]>;
  readonly bal?: Partial<QuadReverb["bal"]>;
  readonly neg?: Partial<QuadReverb["neg"]>;
}

/** The artifact's presets, in its order. */
export const REVERB_PRESETS: readonly { readonly name: string; readonly set: ReverbPreset }[] = [
  { name: "Warm hall", set: { hall: { decayS: 2.8, low: 1.3, high: 0.5, buildMs: 30 }, bal: { x: 0.62, y: 0.5 }, neg: { mix: 0.3 } } },
  { name: "Small booth", set: { room: { size: 0.12, absorb: 70 }, hall: { decayS: 0.7, high: 0.4 }, plate: { decayS: 0.5 }, space: { lib: "tiled", stretch: 0.8 }, bal: { x: 0.2, y: 0.28 }, neg: { mix: 0.22, carve: 0.25 } } },
  { name: "Steel plate", set: { plate: { decayS: 2.4, tone: 0.4, splash: 0.25, colour: 0.6 }, hall: { decayS: 1.2 }, bal: { x: 0.15, y: 0.82 }, neg: { mix: 0.32, hp: 150 } } },
  { name: "Cathedral", set: { hall: { decayS: 6.5, low: 1.4, high: 0.4, buildMs: 60 }, space: { lib: "church" }, bal: { x: 0.85, y: 0.6 }, neg: { mix: 0.4, preMs: 35 } } },
  { name: "Cinematic swell", set: { hall: { decayS: 5, buildMs: 90 }, space: { lib: "cave", swell: 0.55, stretch: 0.9, tone: -0.2 }, bal: { x: 0.8, y: 0.85 }, neg: { mix: 0.45, preMs: -80, clarity: 4 } } },
];

/** A preset over the artifact's `baseState` (its `applyPreset`). This module's seeds stay, and so
 *  does a chosen impulse response, still offered in the Space's menu. With `keepMix` (a Reverb on
 *  an aux, which returns only the reverb) the Mix stays too, as the artifact keeps Match
 *  loudness. */
export function quadReverbPreset(q: QuadReverb, set: ReverbPreset, keepMix = false): QuadReverb {
  const b = QUAD_REVERB_BASE;
  return {
    ...b,
    room: { ...b.room, ...set.room },
    hall: { ...b.hall, ...set.hall, seed: q.hall.seed },
    plate: { ...b.plate, ...set.plate, seed: q.plate.seed },
    space: { ...b.space, ...set.space, seed: q.space.seed, ...(q.space.file !== undefined ? { file: q.space.file } : {}) },
    bal: { ...b.bal, ...set.bal },
    neg: { ...b.neg, ...set.neg, ...(keepMix ? { mix: q.neg.mix } : {}) },
  };
}

/** A new Reverb's settings: the artifact's start, Warm hall. */
export const QUAD_REVERB_DEFAULTS: QuadReverb = quadReverbPreset(QUAD_REVERB_BASE, REVERB_PRESETS[0]!.set);

/** Which preset these settings are, or null when they are custom. With `keepMix` (on an aux),
 *  whatever the Mix. */
export function reverbPresetOf(q: QuadReverb, keepMix = false): string | null {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return REVERB_PRESETS.find((p) => same(quadReverbPreset(q, p.set, keepMix), q))?.name ?? null;
}

/** The least the Space's trim handles keep apart (the artifact's 0.04 of the response). */
export const REVERB_MIN_TRIM = 0.04;

/** Why the Quad Reverb settings cannot be kept, or null (the artifact's dial ranges). */
export function checkQuadReverb(q: QuadReverb): string | null {
  const within = (v: unknown, a: number, b: number) => typeof v === "number" && v >= a && v <= b;
  const seed = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 4_294_967_295;
  const four = (a: unknown, ok: (v: unknown) => boolean) => Array.isArray(a) && a.length === 4 && a.every(ok);
  const flag = (v: unknown) => typeof v === "boolean";
  const nodes = (a: unknown) => Array.isArray(a) && a.length === 6 && a.every((n) => four(n, (v) => within(v, 0, 1)) && Math.abs(n[0] + n[1] + n[2] + n[3] - 1) <= 1e-6);
  const r = q.room;
  if (!within(r.size, 0, 1)) return "Room size goes from 0 to 100 %.";
  if (!within(r.absorb, 0, 100)) return "Absorb goes from 0 to 100 %.";
  if (!within(r.spread, 0, 100)) return "Spread goes from 0 to 100 %.";
  if (![r.sx, r.sy, r.lx, r.ly].every((v) => within(v, 0, 1))) return "The source and the listener stay inside the room.";
  const h = q.hall;
  if (!within(h.decayS, 0.4, 12)) return "Hall decay goes from 0.4 to 12 s.";
  if (!within(h.density, 0, 1)) return "Density goes from 0 to 100 %.";
  if (!within(h.motion, 0, 1)) return "Motion goes from 0 to 100 %.";
  if (!within(h.low, 0.4, 2.5)) return "Low decay goes from ×0.40 to ×2.50.";
  if (!within(h.high, 0.2, 1.5)) return "High decay goes from ×0.20 to ×1.50.";
  if (!within(h.buildMs, 0, 150)) return "Build goes from 0 to 150 ms.";
  const pl = q.plate;
  if (!flag(pl.spring)) return "The plate is a plate or a spring.";
  if (!within(pl.decayS, 0.3, 8)) return "Plate decay goes from 0.3 to 8 s.";
  if (!within(pl.tone, -1, 1)) return "Plate tone goes from −1 to +1.";
  if (!within(pl.splash, 0, 1) || !within(pl.colour, 0, 1)) return "Splash and Colour go from 0 to 100 %.";
  if (![pl.dx, pl.dy, pl.px, pl.py].every((v) => within(v, 0, 1))) return "The drive and the pickup stay on the plate.";
  const sp = q.space;
  if (sp.lib !== "file" && !QUAD_SPACES.includes(sp.lib)) return "That space is not in the library.";
  if (sp.file !== undefined && !(typeof sp.file === "object" && sp.file !== null && typeof sp.file.name === "string" && sp.file.name !== "" && typeof sp.file.fingerprint === "string" && sp.file.fingerprint !== "")) return "An impulse response is a file in the Library's Impulses folder.";
  if (sp.lib === "file" && sp.file === undefined) return "Choose an impulse response from the Library's Impulses folder first.";
  if (!within(sp.trimStart, 0, 1) || !within(sp.trimEnd, 0, 1) || sp.trimEnd - sp.trimStart < REVERB_MIN_TRIM - 1e-9) return "The trim handles stay on the response, at least 4 % of it apart.";
  if (!four(sp.env, (v) => within(v, -24, 6))) return "The envelope's dots go from −24 to +6 dB.";
  if (!within(sp.stretch, 0.5, 2)) return "Stretch goes from ×0.50 to ×2.";
  if (!within(sp.pitch, -12, 12)) return "Pitch goes from −12 to +12 semitones.";
  if (!within(sp.tone, -1, 1)) return "Space tone goes from −1 to +1.";
  if (!within(sp.swell, 0, 1)) return "Swell goes from 0 to 100 %.";
  if (!seed(h.seed) || !seed(pl.seed) || !seed(sp.seed)) return "A seed is a whole number from 0 to 4294967295.";
  if (!within(q.bal?.x, 0, 1) || !within(q.bal?.y, 0, 1)) return "The Blend puck stays inside its square.";
  if (!four(q.trim, (v) => within(v, -24, 6))) return "Trim goes from −24 to +6 dB.";
  if (!four(q.mute, flag) || !four(q.solo, flag)) return "Each engine's Mute and Solo are on or off.";
  if (!four(q.order, (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 3) || new Set(q.order).size !== 4) return "The priority order holds each engine once.";
  if (!nodes(q.age)) return "Each age node shares the whole tail among the four engines.";
  if (!nodes(q.freq)) return "Each frequency node shares the whole spectrum among the four engines.";
  if (!within(q.size, -1, 1)) return "Size goes from −1 to +1.";
  if (!within(q.tone, -1, 1)) return "Tone goes from −1 to +1.";
  const n = q.neg;
  if (!within(n.carve, 0, 1)) return "Carve goes from 0 to 100 %.";
  if (!flag(n.align)) return "Align is on or off.";
  if (!within(n.clarity, 0, 9)) return "Clarity goes from 0 to 9 dB.";
  if (!within(n.holdMs, 0, 400)) return "Hold goes from 0 to 400 ms.";
  if (!within(n.hp, 20, 1000)) return "Low cut goes from 20 Hz (off) to 1 kHz.";
  if (!within(n.lp, 2000, 20_000)) return "High cut goes from 2 kHz to 20 kHz (off).";
  if (!within(n.width, 0, 2)) return "Width goes from 0 to 200 %.";
  if (!within(n.preMs, -200, 300)) return "Pre-delay goes from −200 to +300 ms.";
  if (!within(n.mix, 0, 1)) return "Mix goes from 0 to 100 %.";
  return null;
}

/** A change to the Quad Reverb settings, each part merged into its own. */
export interface QuadReverbPatch {
  readonly room?: Partial<QuadReverb["room"]>;
  readonly hall?: Partial<QuadReverb["hall"]>;
  readonly plate?: Partial<QuadReverb["plate"]>;
  readonly space?: Partial<QuadReverb["space"]>;
  readonly bal?: Partial<QuadReverb["bal"]>;
  readonly trim?: QuadReverb["trim"];
  readonly mute?: QuadReverb["mute"];
  readonly solo?: QuadReverb["solo"];
  readonly order?: QuadReverb["order"];
  readonly age?: QuadReverb["age"];
  readonly freq?: QuadReverb["freq"];
  readonly size?: number;
  readonly tone?: number;
  readonly neg?: Partial<QuadReverb["neg"]>;
}

/** The settings after a patch. A part the patch leaves alone stays the same object, so a view
 *  that draws only that part need not draw again. */
export function patchQuadReverb(q: QuadReverb, patch: QuadReverbPatch): QuadReverb {
  return {
    ...q,
    ...(patch.trim ? { trim: patch.trim } : {}),
    ...(patch.mute ? { mute: patch.mute } : {}),
    ...(patch.solo ? { solo: patch.solo } : {}),
    ...(patch.order ? { order: patch.order } : {}),
    ...(patch.age ? { age: patch.age } : {}),
    ...(patch.freq ? { freq: patch.freq } : {}),
    ...(patch.size !== undefined ? { size: patch.size } : {}),
    ...(patch.tone !== undefined ? { tone: patch.tone } : {}),
    room: patch.room ? { ...q.room, ...patch.room } : q.room,
    hall: patch.hall ? { ...q.hall, ...patch.hall } : q.hall,
    plate: patch.plate ? { ...q.plate, ...patch.plate } : q.plate,
    space: patch.space ? { ...q.space, ...patch.space } : q.space,
    bal: patch.bal ? { ...q.bal, ...patch.bal } : q.bal,
    neg: patch.neg ? { ...q.neg, ...patch.neg } : q.neg,
  };
}

/** Change the Reverb after the Quad Reverb artifact: one step. The settings must stay in range
 *  (refused in words otherwise). */
export function setQuadReverb(p: Project, hostId: string, moduleId: string, patch: QuadReverbPatch | ((q: QuadReverb) => QuadReverb | string)): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "reverb" || !m.quadReverb) return "That module is not the Quad Reverb.";
    const next = typeof patch === "function" ? patch(m.quadReverb) : patchQuadReverb(m.quadReverb, patch);
    if (typeof next === "string") return next;
    const why = checkQuadReverb(next);
    if (why) return why;
    return { ...m, quadReverb: next } satisfies ReverbModule;
  });
}

/** Switch an older Reverb to the Quad Reverb artifact's (one step): the artifact's start, Warm
 *  hall, at this Reverb's mix, so one on an aux stays all reverb. */
export function switchToQuadReverb(p: Project, hostId: string, moduleId: string): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "reverb") return "That module is not Reverb.";
    if (m.quadReverb) return m;
    return { ...m, quadReverb: { ...QUAD_REVERB_DEFAULTS, neg: { ...QUAD_REVERB_DEFAULTS.neg, mix: m.mix } } } satisfies ReverbModule;
  });
}

/** Where the renderers find an impulse response's audio, by its content's fingerprint. */
export function impulseSourceId(fingerprint: string): string {
  return `impulse:${fingerprint}`;
}
