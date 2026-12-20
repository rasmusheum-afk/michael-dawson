// A melody lane (owner's notes, 2026-12-10: "melody has its own lane which displays nothing until
// expanded. When melody is expanded is it increases a lot, so it can fit a piano-roll displaying
// the MIDI"). Its notes come from a MIDI file or are drawn here; open, a piano roll shows them over
// time, a row per semitone with the black keys shaded and every C named.
//
// The Pitch guide reads this lane as its melody (owner's notes, 2026-12-19: "the melody lane
// needs the same features: glissando and microtonality"), so it edits as the guide's roll does:
// click a note to pick it (⇧ adds), drag it to move it (⌥ moves the pitch by cents), ↑ ↓ move a
// semitone (⇧ 10 ¢, ⌥ 1 ¢), ← → 10 ms (⇧ 100 ms), Delete removes, double-click draws a note.
// A + between neighbours close enough adds a glide; a picked glide shows two round handles that
// bend it. Every change is one named step.
//
// Owner's list, 2026-12-20: "drag-and-highlight and drag-and-pull". A drag on empty roll draws a
// box that picks every note it touches (⇧ adds to the pick); a drag on a note's start or end pulls
// that edge, longer or shorter, up to its neighbours (the melody is one note at a time).
import { useRef, useState, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from "react";
import { fixGlides, glideBounds, glideWhyNot, melodiesOf, melodyNoteName, moveMelodyNotes, newGlide, noteCents, setMelodyNotes, type MelodyNote, type Project } from "@md/project";
import { tAt, xOf } from "../geometry.ts";
import { alpha, readPalette } from "../paint.ts";
import { act, laneColour, useLaneCanvas, type LaneBodyProps } from "./common.ts";

const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const BLACK = new Set([1, 3, 6, 8, 10]);
const KEYS_W = 30;
const HANDLE_R = 5;

/** "C4" for MIDI key 60. */
export const keyName = (k: number): string => `${NAMES[k % 12]}${Math.floor(k / 12) - 1}`;

/** The keys the roll shows: the notes' range with two semitones to spare, at least an octave. */
function keyRange(keys: readonly number[]): { lo: number; hi: number } {
  if (keys.length === 0) return { lo: 60, hi: 72 };
  let lo = Math.min(...keys) - 2;
  let hi = Math.max(...keys) + 2;
  while (hi - lo < 12) {
    lo--;
    hi++;
  }
  return { lo: Math.max(0, lo), hi: Math.min(127, hi) };
}

/** A cubic Bézier easing (CSS's cubic-bezier) at x. */
function easeAt(x: number, x1: number, y1: number, x2: number, y2: number): number {
  const bez = (a: number, b: number, t: number) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (bez(x1, x2, mid) < x) lo = mid;
    else hi = mid;
  }
  return bez(y1, y2, (lo + hi) / 2);
}

/** How near a note's start or end, in pixels, a press pulls that edge. */
const EDGE_PX = 5;
/** The shortest a pulled note gets, in seconds. */
const MIN_NOTE_S = 0.02;

/** A note's edge pulled to `at` (a time in samples), held between its neighbours and at least
 *  MIN_NOTE_S long; null when nothing changes. Notes stay in time order. */
export function pullMelodyEdge(notes: readonly MelodyNote[], i: number, edge: "start" | "end", at: number, rate: number): MelodyNote[] | null {
  const n = notes[i];
  if (!n) return null;
  const min = Math.round(MIN_NOTE_S * rate);
  const prev = notes[i - 1];
  const next = notes[i + 1];
  const end = n.start + n.length;
  let out: MelodyNote;
  if (edge === "end") {
    const hiEnd = next ? next.start : Infinity;
    const e2 = Math.round(Math.min(hiEnd, Math.max(n.start + min, at)));
    if (e2 === end) return null;
    out = { ...n, length: e2 - n.start };
  } else {
    const loStart = prev ? prev.start + prev.length : 0;
    const s2 = Math.round(Math.max(loStart, Math.min(end - min, at)));
    if (s2 === n.start) return null;
    out = { ...n, start: s2, length: end - s2 };
  }
  return notes.map((x, j) => (j === i ? out : x));
}

/** The notes a box touches, by index: from time a to b (samples) and pitch lo to hi (cents). */
export function notesInBox(notes: readonly MelodyNote[], a: number, b: number, lo: number, hi: number): number[] {
  const [t0, t1] = a <= b ? [a, b] : [b, a];
  const [c0, c1] = lo <= hi ? [lo, hi] : [hi, lo];
  return notes.flatMap((n, i) => (n.start <= t1 && n.start + n.length >= t0 && noteCents(n) + 50 >= c0 && noteCents(n) - 50 <= c1 ? [i] : []));
}

type Drag =
  | { readonly kind: "box"; readonly x0: number; readonly y0: number; x1: number; y1: number; readonly base: readonly string[] }
  | { readonly kind: "edge"; readonly i: number; readonly edge: "start" | "end"; readonly origin: Project; moved: boolean; label: string; edit: ((q: Project) => ReturnType<typeof setMelodyNotes>) | null }
  | { readonly kind: "move"; readonly x0: number; readonly y0: number; readonly origin: Project; readonly pick: readonly number[]; moved: boolean; label: string; edit: ((q: Project) => ReturnType<typeof setMelodyNotes>) | null }
  | { readonly kind: "handle"; readonly which: 1 | 2; readonly i: number; readonly origin: Project; moved: boolean; label: string; edit: ((q: Project) => ReturnType<typeof setMelodyNotes>) | null };

export function MelodyLane(props: LaneBodyProps) {
  const { project: p, view: v, row, width } = props;
  const lane = melodiesOf(p).find((m) => m.id === row.melody) ?? null;
  const notes = lane?.notes ?? [];
  const h = row.h;
  const name = lane?.name ?? "Melody";
  /** Picked notes, by start and key (view state, never a step); the picked glide by its note. */
  const [pick, setPick] = useState<readonly string[]>([]);
  const [glide, setGlide] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  /** Bumped while a box is drawn, so the roll repaints it. */
  const [boxTick, setBoxTick] = useState(0);
  const idOf = (n: MelodyNote) => `${n.start}:${n.key}`;
  const picked = notes.map((n, i) => (pick.includes(idOf(n)) ? i : -1)).filter((i) => i >= 0);
  const gi = glide ? notes.findIndex((n) => idOf(n) === glide && n.glide) : -1;

  const { lo, hi } = keyRange(notes.map((n) => n.key));
  const rows = hi - lo + 1;
  const rh = (h - 6) / rows;
  /** The centre of a pitch (MIDI cents) on the roll. */
  const yC = (c: number) => 3 + (hi - c / 100) * rh + rh / 2;
  const cAt = (y: number) => (hi - (y - 3 - rh / 2) / rh) * 100;
  const X = (t: number) => xOf(p, v, t);

  /** Where a glide runs and its two handles. */
  const glideGeo = (i: number) => {
    const a = notes[i]!;
    const b = notes[i + 1];
    const g = a.glide;
    if (!b || !g) return null;
    const t0 = b.start + g.offset;
    const t1 = t0 + g.length;
    const ca = noteCents(a);
    const cb = noteCents(b);
    return { t0, t1, ca, cb, h1: { x: X(t0 + g.x1 * g.length), y: yC(ca + (cb - ca) * g.y1) }, h2: { x: X(t0 + g.x2 * g.length), y: yC(ca + (cb - ca) * g.y2) } };
  };

  const ref = useLaneCanvas(width, h, (g, el) => {
    if (!row.open) return; // slim: nothing until it is opened
    const c = readPalette(el);
    const col = laneColour(el, "melody");
    for (let k = lo; k <= hi; k++) {
      const y = 3 + (hi - k) * rh;
      g.fillStyle = BLACK.has(k % 12) ? alpha(c.text, 0.05) : alpha(c.text, 0.015);
      g.fillRect(KEYS_W, y, width - KEYS_W, rh);
      if (k % 12 === 0) {
        g.fillStyle = alpha(c.text, 0.14);
        g.fillRect(KEYS_W, Math.round(y + rh) - 0.5, width - KEYS_W, 1);
      }
    }
    const t0 = tAt(p, v, 0);
    const t1 = tAt(p, v, width);
    g.font = "9.5px ui-monospace, 'DM Mono', monospace";
    g.textBaseline = "middle";
    notes.forEach((n, i) => {
      if (n.start + n.length < t0 || n.start > t1 + p.rate) return;
      const x0 = Math.max(KEYS_W, X(n.start));
      const x1 = X(n.start + n.length);
      const y = yC(noteCents(n));
      const bh = Math.max(3, rh - 1);
      if (x1 > KEYS_W) {
        g.fillStyle = alpha(col, 0.85);
        g.beginPath();
        g.roundRect(x0, y - bh / 2, Math.max(2, x1 - x0 - 1), bh, Math.min(2, bh / 2));
        g.fill();
        if (pick.includes(idOf(n))) {
          g.strokeStyle = c.text;
          g.lineWidth = 2;
          g.strokeRect(x0 + 1, y - bh / 2 + 1, Math.max(2, x1 - x0 - 3), bh - 2);
          g.lineWidth = 1;
        }
        // Its name with any fine pitch, dark on the note, when it fits.
        const label = melodyNoteName(n);
        if (bh >= 9 && x1 - x0 > g.measureText(label).width + 6) {
          g.fillStyle = c.bg;
          g.fillText(label, x0 + 3, y + 0.5);
        }
      }
      // A glide to the next note, along its curve; a picked one with its handles.
      const gg = glideGeo(i);
      if (gg) {
        g.strokeStyle = col;
        g.lineWidth = gi === i ? 3 : 2;
        g.beginPath();
        for (let s = 0; s <= 24; s++) {
          const u = s / 24;
          const x = X(gg.t0 + u * (gg.t1 - gg.t0));
          const yy = yC(gg.ca + (gg.cb - gg.ca) * easeAt(u, n.glide!.x1, n.glide!.y1, n.glide!.x2, n.glide!.y2));
          if (s === 0) g.moveTo(x, yy);
          else g.lineTo(x, yy);
        }
        g.stroke();
        g.lineWidth = 1;
        if (gi === i) {
          for (const hd of [gg.h1, gg.h2]) {
            g.fillStyle = c.text;
            g.beginPath();
            g.arc(hd.x, hd.y, HANDLE_R, 0, Math.PI * 2);
            g.fill();
          }
        }
      }
    });
    // The box being drawn to pick notes.
    const bx = drag.current?.kind === "box" ? drag.current : null;
    if (bx) {
      g.fillStyle = alpha(c.select, 0.15);
      g.strokeStyle = c.select;
      const x = Math.min(bx.x0, bx.x1);
      const y = Math.min(bx.y0, bx.y1);
      g.fillRect(x, y, Math.abs(bx.x1 - bx.x0), Math.abs(bx.y1 - bx.y0));
      g.strokeRect(x + 0.5, y + 0.5, Math.abs(bx.x1 - bx.x0), Math.abs(bx.y1 - bx.y0));
    }
    // The keys at the left, every C named.
    g.fillStyle = c.bg;
    g.fillRect(0, 0, KEYS_W, h);
    g.font = "9px ui-monospace, 'DM Mono', monospace";
    for (let k = lo; k <= hi; k++) {
      const y = 3 + (hi - k) * rh;
      const black = BLACK.has(k % 12);
      g.fillStyle = black ? alpha(c.text, 0.16) : alpha(c.text, 0.72);
      g.fillRect(2, y + 0.5, black ? 16 : KEYS_W - 4, Math.max(1, rh - 1));
      if (k % 12 === 0 && rh >= 7) {
        g.fillStyle = c.bg;
        g.fillText(keyName(k), 5, y + rh / 2 + 0.5);
      }
    }
    if (notes.length === 0) {
      g.fillStyle = c.text2;
      g.font = "11.5px Manrope, system-ui, sans-serif";
      g.fillText("No notes yet: Import MIDI, at the left, fills this lane from a MIDI file; or double-click to draw a note.", KEYS_W + 10, h / 2);
    }
  }, [p, v.t0, v.pps, row.open, notes, pick, glide, h, boxTick]);

  const say = (label: string, next: readonly MelodyNote[], said?: string) => lane && act(props, `${label} · ${name}`, (q) => setMelodyNotes(q, lane.id, next), said);
  const local = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };
  const noteAt = (x: number, y: number) => {
    const t = tAt(p, v, x);
    return notes.findIndex((n) => t >= n.start && t <= n.start + n.length && Math.abs(yC(noteCents(n)) - y) <= Math.max(4, rh / 2 + 1));
  };
  /** A note's start or end under the pointer, for pulling. */
  const edgeAt = (x: number, y: number): { i: number; edge: "start" | "end" } | null => {
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i]!;
      if (Math.abs(yC(noteCents(n)) - y) > Math.max(4, rh / 2 + 1)) continue;
      const xs = X(n.start);
      const xe = X(n.start + n.length);
      if (xe - xs < 3 * EDGE_PX) continue; // too short to tell its ends from its body
      if (Math.abs(x - xe) <= EDGE_PX) return { i, edge: "end" };
      if (Math.abs(x - xs) <= EDGE_PX) return { i, edge: "start" };
    }
    return null;
  };
  const handleAt = (x: number, y: number): 1 | 2 | 0 => {
    if (gi < 0) return 0;
    const gg = glideGeo(gi);
    if (!gg) return 0;
    if (Math.hypot(x - gg.h1.x, y - gg.h1.y) <= HANDLE_R + 3) return 1;
    if (Math.hypot(x - gg.h2.x, y - gg.h2.y) <= HANDLE_R + 3) return 2;
    return 0;
  };
  const glideAt = (x: number, y: number) =>
    notes.findIndex((n, i) => {
      const gg = glideGeo(i);
      if (!gg) return false;
      for (let s = 0; s <= 24; s++) {
        const u = s / 24;
        const yy = yC(gg.ca + (gg.cb - gg.ca) * easeAt(u, n.glide!.x1, n.glide!.y1, n.glide!.x2, n.glide!.y2));
        if (Math.hypot(x - X(gg.t0 + u * (gg.t1 - gg.t0)), y - yy) <= 6) return true;
      }
      return false;
    });

  function onDown(e: RPointerEvent<HTMLDivElement>) {
    if (!row.open || e.button !== 0 || !lane) return;
    const { x, y } = local(e);
    if (x < KEYS_W) return;
    e.currentTarget.focus();
    const hd = handleAt(x, y);
    if (hd) {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { kind: "handle", which: hd, i: gi, origin: p, moved: false, label: "", edit: null };
      return;
    }
    const ed = edgeAt(x, y);
    if (ed) {
      e.stopPropagation();
      setPick([idOf(notes[ed.i]!)]);
      setGlide(null);
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { kind: "edge", i: ed.i, edge: ed.edge, origin: p, moved: false, label: "", edit: null };
      return;
    }
    const i = noteAt(x, y);
    if (i >= 0) {
      e.stopPropagation();
      const k = idOf(notes[i]!);
      const next = e.shiftKey ? (pick.includes(k) ? pick.filter((z) => z !== k) : [...pick, k]) : pick.includes(k) ? pick : [k];
      setPick(next);
      setGlide(null);
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { kind: "move", x0: x, y0: y, origin: p, pick: notes.map((n, j) => (next.includes(idOf(n)) ? j : -1)).filter((j) => j >= 0), moved: false, label: "", edit: null };
      return;
    }
    const gl = glideAt(x, y);
    if (gl >= 0) {
      e.stopPropagation();
      setGlide(idOf(notes[gl]!));
      setPick([]);
      return;
    }
    // Empty roll: draw a box to pick notes (⇧ adds to the pick).
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const base = e.shiftKey ? pick : [];
    if (!e.shiftKey) setPick([]);
    setGlide(null);
    drag.current = { kind: "box", x0: x, y0: y, x1: x, y1: y, base };
  }

  function onMove(e: RPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    const { x, y } = local(e);
    if (!d) {
      if (!row.open) return;
      const i = noteAt(x, y);
      const ed = edgeAt(x, y);
      props.onHint(handleAt(x, y) ? "Drag the handle to bend the glide." : ed ? `Drag to pull the ${ed.edge} of ${melodyNoteName(notes[ed.i]!)}, up to its neighbours.` : i >= 0 ? `${melodyNoteName(notes[i]!)}: drag to move it (⌥ moves the pitch by cents); ↑ ↓ a semitone, ⇧ 10 ¢, ⌥ 1 ¢.` : "Drag to pick notes in a box (⇧ adds). Double-click to draw a note. A + between two notes adds a glide.");
      return;
    }
    if (d.kind === "box") {
      d.x1 = x;
      d.y1 = y;
      const inside = notesInBox(notes, tAt(p, v, d.x0), tAt(p, v, x), cAt(d.y0), cAt(y)).map((j) => idOf(notes[j]!));
      setPick([...new Set([...d.base, ...inside])]);
      setBoxTick((k) => k + 1);
      props.onHint(`${inside.length} ${inside.length === 1 ? "note" : "notes"} in the box.`);
      return;
    }
    if (!lane) return;
    if (d.kind === "edge") {
      const on = melodiesOf(d.origin).find((m) => m.id === lane.id)?.notes ?? [];
      const nn = pullMelodyEdge(on, d.i, d.edge, tAt(p, v, x), d.origin.rate);
      if (!nn) return;
      d.moved = true;
      const n = nn[d.i]!;
      d.label = `Pull ${d.edge} of melody note ${melodyNoteName(n)}`;
      d.edit = (q) => setMelodyNotes(q, lane.id, nn);
      const res = d.edit(d.origin);
      if (res.ok) {
        props.onDraft(res.project);
        setPick([idOf(n)]);
        props.onHint(`${d.label}: ${Math.round((n.length / d.origin.rate) * 1000)} ms long`);
      } else props.onHint(res.reason);
      return;
    }
    const o = d.origin;
    const on = melodiesOf(o).find((m) => m.id === lane.id)?.notes ?? [];
    if (d.kind === "move") {
      if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 3) return;
      d.moved = true;
      const dt = Math.round(((x - d.x0) / v.pps) * o.rate);
      const raw = -((y - d.y0) / rh) * 100;
      const dc = e.altKey ? Math.round(raw) : Math.round(raw / 100) * 100;
      const r = moveMelodyNotes(on, d.pick, dc, e.shiftKey ? 0 : dt, o.rate);
      if ("why" in r) return props.onHint(r.why);
      const nn = r.notes;
      d.label = `Move ${d.pick.length === 1 ? `melody note ${melodyNoteName(on[d.pick[0]!]!)}` : `${d.pick.length} melody notes`}`;
      d.edit = (q) => setMelodyNotes(q, lane.id, nn);
      const res = d.edit(o);
      if (res.ok) {
        props.onDraft(res.project);
        setPick(r.moved.map((j) => idOf(nn[j]!)));
        props.onHint(`${d.label} → ${r.moved.length === 1 ? melodyNoteName(nn[r.moved[0]!]!) : ""} · ${dt >= 0 ? "+" : "−"}${Math.abs(Math.round((dt / o.rate) * 1000))} ms`);
      } else props.onHint(res.reason);
    } else {
      const a = on[d.i];
      const b = on[d.i + 1];
      const g0 = a?.glide;
      if (!a || !b || !g0) return;
      d.moved = true;
      const t0 = b.start + g0.offset;
      const cx = Math.min(1, Math.max(0, (tAt(p, v, x) - t0) / g0.length));
      const ca = noteCents(a);
      const cb = noteCents(b);
      const cy = Math.min(1.8, Math.max(-0.8, (cAt(y) - ca) / (cb - ca)));
      const r2 = (z: number) => Math.round(z * 100) / 100;
      const g = d.which === 1 ? { ...g0, x1: r2(cx), y1: r2(cy) } : { ...g0, x2: r2(cx), y2: r2(cy) };
      const nn = on.map((n, j) => (j === d.i ? { ...n, glide: g } : n));
      d.label = `Bend glide ${melodyNoteName(a)} → ${melodyNoteName(b)}`;
      d.edit = (q) => setMelodyNotes(q, lane.id, nn);
      const res = d.edit(o);
      if (res.ok) props.onDraft(res.project);
      else props.onHint(res.reason);
    }
  }

  function onUp() {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === "box") {
      setBoxTick((k) => k + 1);
      props.onHint(null);
      return;
    }
    props.onDraft(null);
    if (d.moved && d.edit) {
      const why = props.onEdit(`${d.label} · ${name}`, d.edit);
      if (why) props.onSay(why, true);
    }
    props.onHint(null);
  }

  function onDouble(e: RMouseEvent<HTMLDivElement>) {
    if (!row.open || !lane) return;
    const { x, y } = local(e);
    if (x < KEYS_W || noteAt(x, y) >= 0) return;
    const at = Math.max(0, tAt(p, v, x));
    const key = Math.min(127, Math.max(0, Math.round(cAt(y) / 100)));
    const next = notes.find((n) => n.start > at);
    if (notes.some((n) => at >= n.start && at < n.start + n.length)) return props.onSay("A note is already sounding there: the melody is one note at a time.", true);
    const length = Math.min(Math.round(0.5 * p.rate), next ? next.start - at : Infinity);
    const n: MelodyNote = { key, start: at, length };
    if (say(`Add melody note ${keyName(key)}`, [...notes, n])) {
      setPick([idOf(n)]);
      setGlide(null);
    }
  }

  function onKey(e: RKeyboardEvent<HTMLDivElement>) {
    if (!row.open || !lane || e.metaKey || e.ctrlKey) return;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === "," || e.key === ".") {
      stop();
      if (notes.length === 0) return props.onSay("There are no notes on this lane yet: double-click to draw one.", true);
      const at = picked.length ? picked[picked.length - 1]! : e.key === "," ? notes.length : -1;
      const j = Math.min(notes.length - 1, Math.max(0, at + (e.key === "," ? -1 : 1)));
      setPick([idOf(notes[j]!)]);
      setGlide(null);
      props.onSay(`${melodyNoteName(notes[j]!)} at ${(notes[j]!.start / p.rate).toFixed(2)} s.`);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if (picked.length === 0) return;
      stop();
      const sign = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : -1;
      const vertical = e.key === "ArrowUp" || e.key === "ArrowDown";
      const cents = vertical ? sign * (e.altKey ? 1 : e.shiftKey ? 10 : 100) : 0;
      const samples = vertical ? 0 : sign * Math.round((e.shiftKey ? 0.1 : 0.01) * p.rate);
      const r = moveMelodyNotes(notes, picked, cents, samples, p.rate);
      if ("why" in r) return props.onSay(r.why, true);
      const moved = r.moved.map((j) => r.notes[j]!);
      const label = picked.length === 1 ? `Move melody note ${melodyNoteName(notes[picked[0]!]!)} → ${melodyNoteName(moved[0]!)}` : `Move ${picked.length} melody notes`;
      if (say(label, r.notes)) setPick(moved.map(idOf));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      if (gi >= 0) {
        stop();
        const a = notes[gi]!;
        const { glide: _g, ...bare } = a;
        if (say(`Remove glide from ${melodyNoteName(a)}`, notes.map((n, j) => (j === gi ? bare : n)), "The glide is gone. ⌘Z undoes.")) setGlide(null);
      } else if (picked.length) {
        stop();
        // A glide whose next note goes goes with it (the guide's fixGlides).
        const rest = fixGlides(notes.flatMap((n, j) => (picked.includes(j) ? [] : n.glide && picked.includes(j + 1) ? [(({ glide: _g, ...b }) => b)(n)] : [n])), p.rate);
        if (say(picked.length === 1 ? `Remove melody note ${melodyNoteName(notes[picked[0]!]!)}` : `Remove ${picked.length} melody notes`, rest, `${picked.length === 1 ? "The note is" : "The notes are"} gone. ⌘Z undoes.`)) setPick([]);
      }
    } else if (e.key === "Escape" && (pick.length || glide)) {
      stop();
      setPick([]);
      setGlide(null);
    }
  }

  // A + between neighbours that can take a glide (the guide's links), as buttons so the keyboard
  // reaches them; at most 14 shown, those by the picked notes first.
  const links = row.open
    ? notes.flatMap((a, i) => {
        const b = notes[i + 1];
        if (!b || a.glide || glideWhyNot(a, b, p.rate)) return [];
        const x = (X(a.start + a.length) + X(b.start)) / 2;
        if (x < KEYS_W || x > width) return [];
        return [{ i, x, y: (yC(noteCents(a)) + yC(noteCents(b))) / 2 }];
      })
    : [];
  const shown = links.length <= 14 ? links : links.filter((l) => picked.includes(l.i) || picked.includes(l.i + 1)).slice(0, 14);
  const addGlide = (i: number) => {
    const a = notes[i]!;
    const b = notes[i + 1]!;
    const g = newGlide(a, b, p.rate);
    const { lo: glo, hi: ghi } = glideBounds(a, b, p.rate);
    if (ghi - glo < Math.round(0.06 * p.rate)) return props.onSay("These notes are too short for a glide between them.", true);
    if (say(`Add glide ${melodyNoteName(a)} → ${melodyNoteName(b)}`, notes.map((n, j) => (j === i ? { ...n, glide: g } : n)), "Glide added. Click it, then drag the round handles to bend it.")) {
      setGlide(idOf(a));
      setPick([]);
    }
  };

  const summary = notes.length ? `${notes.length} notes from ${keyName(Math.min(...notes.map((n) => n.key)))} to ${keyName(Math.max(...notes.map((n) => n.key)))}${notes.some((n) => n.glide) ? `, ${notes.filter((n) => n.glide).length} glides` : ""}` : "no notes yet";
  return (
    <div
      data-testid={`melody-lane-body-${row.melody ?? "none"}`}
      role={row.open ? "application" : undefined}
      aria-roledescription={row.open ? "melody roll" : undefined}
      tabIndex={row.open ? 0 : undefined}
      aria-label={row.open ? `${row.name}: ${summary}${picked.length ? `. Picked: ${picked.map((j) => melodyNoteName(notes[j]!)).join(", ")}` : ""}. Comma and full stop pick notes, arrows move them (Shift 10 cents or 100 ms, Alt 1 cent), Delete removes, double-click draws a note.` : undefined}
      data-picked={picked.join(" ")}
      data-glide={gi}
      style={{ position: "absolute", inset: 0, touchAction: "none", outline: "none" }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={() => !drag.current && props.onHint(null)}
      onDoubleClick={onDouble}
      onKeyDown={onKey}
    >
      <canvas ref={ref} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block", pointerEvents: "none" }} />
      {shown.map((l) => (
        <button
          key={l.i}
          type="button"
          className="md-melody-link"
          data-testid={`melody-glide-add-${l.i}`}
          aria-label={`Add a glide from ${melodyNoteName(notes[l.i]!)} to ${melodyNoteName(notes[l.i + 1]!)}`}
          title="Add a glide"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => addGlide(l.i)}
          style={{ position: "absolute", left: l.x - 8, top: l.y - 8, width: 16, height: 16 }}
        >+</button>
      ))}
    </div>
  );
}
