// The Pitch guide's melody bank (the owner's Pitch guide, 2026-12-20): melodies kept on their
// own, with their fine pitch and glides, to put under other clips. Kept in this browser under the
// guide's own key and in the guide's own file format, so a bank file moves between the guide and
// Michael Dawson. A saved melody's times are seconds from the clip's start. Everything read back
// from storage or from a file is checked (the guide's cleanMelody). Saving, renaming, deleting
// and importing happen only on the person's press; nothing is written silently.
import type { MelodyNote } from "@md/project";

export const BANK_KEY = "pitchguide.bank.v1";
export const BANK_FORMAT = "pitch-guide-melody-bank";
const BANK_MAX = 2000;

export interface BankNote {
  readonly id: number;
  readonly t: number;
  readonly d: number;
  readonly m: number;
  readonly f: number;
}
export interface BankGlide {
  readonly a: number;
  readonly b: number;
  readonly t0: number;
  readonly t1: number;
  readonly c: readonly [number, number, number, number];
}
export interface BankEntry {
  readonly id: string;
  readonly name: string;
  readonly created: number;
  readonly updated: number;
  readonly audio: string;
  readonly notes: readonly BankNote[];
  readonly glides: readonly BankGlide[];
}

const num = (v: unknown, lo: number, hi: number, d: number): number => {
  const x = Number(v);
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d;
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** The guide's cleanMelody: notes in order, none overlapping, glides only between known notes. */
export function cleanMelody(raw: unknown): { notes: BankNote[]; glides: BankGlide[] } | null {
  const m = raw as { notes?: unknown; glides?: unknown } | null;
  if (!m || !Array.isArray(m.notes)) return null;
  const seen = new Set<number>();
  const notes: { id: number; t: number; d: number; m: number; f: number }[] = [];
  for (const n of (m.notes as unknown[]).slice(0, BANK_MAX)) {
    const o = n as Record<string, unknown> | null;
    if (!o) continue;
    const id = Math.round(num(o.id, 1, 1e9, NaN));
    const t = num(o.t, 0, 36000, NaN);
    const d = num(o.d, 0.01, 3600, NaN);
    if (!Number.isFinite(id) || !Number.isFinite(t) || !Number.isFinite(d) || seen.has(id)) continue;
    seen.add(id);
    notes.push({ id, t: r3(t), d: r3(d), m: Math.round(num(o.m, 0, 127, 60)), f: Math.round(num(o.f, -50, 50, 0)) });
  }
  if (!notes.length) return null;
  notes.sort((a, b) => a.t - b.t);
  for (let i = 0; i + 1 < notes.length; i++) {
    const n = notes[i]!;
    if (n.t + n.d > notes[i + 1]!.t + 1e-9) n.d = Math.max(0.01, r3(notes[i + 1]!.t - n.t));
  }
  const glides: BankGlide[] = [];
  for (const g of (Array.isArray(m.glides) ? (m.glides as unknown[]) : []).slice(0, BANK_MAX / 2)) {
    const o = g as Record<string, unknown> | null;
    if (!o || o.a === o.b || !seen.has(o.a as number) || !seen.has(o.b as number)) continue;
    const t0 = num(o.t0, 0, 36000, NaN);
    const t1 = num(o.t1, 0, 36000, NaN);
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 < t0 + 0.02) continue;
    const c = Array.isArray(o.c) && o.c.length === 4 ? o.c : null;
    glides.push({
      a: o.a as number,
      b: o.b as number,
      t0: r3(t0),
      t1: r3(t1),
      c: c ? [num(c[0], 0, 1, 0.45), num(c[1], -0.8, 1.8, 0), num(c[2], 0, 1, 0.55), num(c[3], -0.8, 1.8, 1)] : [0.45, 0, 0.55, 1],
    });
  }
  return { notes, glides };
}

/** One stored item, checked (the guide's bankEntry). */
export function bankEntry(id: unknown, raw: unknown): BankEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const mel = cleanMelody(raw);
  if (!mel) return null;
  const o = raw as Record<string, unknown>;
  const name = String(o.name ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || "Untitled";
  const created = num(o.created, 0, 4e12, 0);
  return { id: String(id), name, created, updated: num(o.updated, 0, 4e12, created), audio: String(o.audio ?? "").slice(0, 80), notes: mel.notes, glides: mel.glides };
}

/** Lane notes (in time order) as a bank melody, seconds from `from`. */
export function toBank(notes: readonly MelodyNote[], rate: number, from: number): { notes: BankNote[]; glides: BankGlide[] } {
  const out = notes.map((n, i) => ({ id: i + 1, t: r3(Math.max(0, n.start - from) / rate), d: r3(n.length / rate), m: n.key, f: n.fine ?? 0 }));
  const glides: BankGlide[] = [];
  notes.forEach((n, i) => {
    const b = notes[i + 1];
    if (!n.glide || !b) return;
    const t0 = (b.start + n.glide.offset - from) / rate;
    glides.push({ a: i + 1, b: i + 2, t0: r3(Math.max(0, t0)), t1: r3(Math.max(0, t0) + n.glide.length / rate), c: [n.glide.x1, n.glide.y1, n.glide.x2, n.glide.y2] });
  });
  return { notes: out, glides };
}

/** A bank melody as lane notes from `from` (samples), in time order; glides that no longer fit
 *  are dropped by the caller's fixGlides. */
export function fromBank(e: { readonly notes: readonly BankNote[]; readonly glides: readonly BankGlide[] }, rate: number, from: number): MelodyNote[] {
  const ns = [...e.notes].sort((a, b) => a.t - b.t);
  const at = (t: number) => from + Math.round(t * rate);
  return ns.map((n, i) => {
    const start = at(n.t);
    const next = ns[i + 1];
    const length = Math.max(1, Math.min(Math.round(n.d * rate), next ? at(next.t) - start : Infinity));
    const g = next ? e.glides.find((x) => x.a === n.id && x.b === next.id) : undefined;
    const base: MelodyNote = { key: n.m, start, length, ...(n.f ? { fine: n.f } : {}) };
    if (!g || !next) return base;
    const t0 = at(g.t0);
    return { ...base, glide: { offset: t0 - at(next.t), length: Math.max(1, at(g.t1) - t0), x1: g.c[0], y1: g.c[1], x2: g.c[2], y2: g.c[3] } };
  });
}

/** What the list shows about an item: "8 notes · 4.2 s · 2 glides · 1 fine-tuned · 20 Dec". */
export function bankMeta(e: Pick<BankEntry, "notes" | "glides" | "audio" | "updated">): string {
  const ns = e.notes;
  const t0 = Math.min(...ns.map((n) => n.t));
  const t1 = Math.max(...ns.map((n) => n.t + n.d));
  const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const p = [pl(ns.length, "note"), `${(t1 - t0).toFixed(1)} s`];
  if (e.glides.length) p.push(pl(e.glides.length, "glide"));
  const fine = ns.filter((n) => n.f).length;
  if (fine) p.push(`${fine} fine-tuned`);
  if (e.audio) p.push(`for ${e.audio}`);
  if (e.updated) p.push(new Date(e.updated).toLocaleDateString(undefined, { day: "numeric", month: "short" }));
  return p.join(" · ");
}

/** The bank as kept in this browser; an empty list when there is none or it cannot be read. */
export function loadBank(): BankEntry[] {
  try {
    const a: unknown = JSON.parse(localStorage.getItem(BANK_KEY) ?? "[]");
    return (Array.isArray(a) ? a : []).map((x: { id?: unknown }) => bankEntry(x?.id, x)).filter((x): x is BankEntry => x !== null);
  } catch {
    return [];
  }
}

/** Keep the bank in this browser. Throws, in plain words, when the browser will not. */
export function saveBank(items: readonly BankEntry[]): void {
  try {
    localStorage.setItem(BANK_KEY, JSON.stringify(items));
  } catch {
    throw new Error("This browser would not store it. Export the bank to keep a copy.");
  }
}

/** The guide's bank file. */
export const bankFileText = (items: readonly BankEntry[]): string =>
  JSON.stringify({ format: BANK_FORMAT, version: 1, melodies: items.map(({ id: _id, ...body }) => body) }, null, 1);

/** The melodies in a bank file, checked; throws "That file is not a melody bank." otherwise. */
export function readBankFile(text: string): BankEntry[] {
  const o = ((): { format?: unknown; melodies?: unknown } | null => {
    try {
      return JSON.parse(text) as { format?: unknown; melodies?: unknown } | null;
    } catch {
      return null;
    }
  })();
  const list = o && o.format === BANK_FORMAT && Array.isArray(o.melodies) ? (o.melodies as unknown[]) : null;
  if (!list) throw new Error("That file is not a melody bank.");
  return list.map((x, i) => bankEntry(`f${i}`, x)).filter((x): x is BankEntry => x !== null);
}

export const bankId = (): string => `b${Date.now().toString(36)}${Math.floor(performance.now() * 1000).toString(36)}`;
