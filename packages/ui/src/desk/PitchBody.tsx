// The Pitch guide's window, ported from the owner's Pitch guide (2026-12-20; docs/spec/modules/
// pitch.md). The guide's own layout: on the left the roll (keys up the side, seconds along the
// top) with the melody this clip follows, which is edited right here (Select and Draw, notes
// moved, resized and fine-pitched, glides added and bent), the voice as sung and as corrected,
// and under it the lane with each phrase's method, the Auto-Dip curve and the Auto-Wow
// correction; the bar with Play, what you hear, Melody tone, the tool and the zoom. On the right
// the settings: the mode with its sliders and lines, Fine tuning, Alignment and what is selected
// (the melody with its MIDI track and bank, a note with its fine pitch and Tune by ear, or a
// glide). Every change to the melody is one named step on the melody lane; every setting one step
// on the module. No Apply, and undo is the app's own (⌘Z).
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { auxNode } from "@md/graph";
import {
  addMelodyLane, fixGlides, glideBounds, melodyNoteName, moveMelodyNotes, newGlide, refuse, setMelodyNotes, setPitch, GLIDE_EASE, GLIDE_MIN_S, PITCH_DEFAULTS, PITCH_RANGES,
  type MelodyNote, type PitchModule, type PitchTrim,
} from "@md/project";
import type { PitchView } from "./Desk.tsx";
import { paintSetup, STATE_TEXT, type WinProps } from "./windows.tsx";
import { frameFor, useFill } from "./movable.ts";
import { Slider } from "./Slider.tsx";
import { rove } from "./BloomBody.tsx";
import { guideStatus, MODE_NAME, MODE_WHAT, noteStatus, trimText } from "./pitchGuide.ts";
import { alignMelody, fitPitch, glidePoints, linksOf, loudText, matchVerdict, noteM, shiftNotes, snap5, speedText, vibText } from "./pitchRoll.ts";
import { MelodyBank } from "./MelodyBank.tsx";

/** The roll's margins, as the guide's: keys on the left, seconds on top. */
const L = 48;
const T = 24;
const R = 10;
const B = 6;
const LANE_H = 96;
const MAXDB = 48;
const MODES: readonly PitchModule["mode"][] = ["dip", "wow", "pivot"];
const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const keyName = (k: number) => `${NAMES[((k % 12) + 12) % 12]}${Math.floor(k / 12) - 1}`;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const fmtT = (s: number) => {
  const neg = s < 0;
  const a = Math.abs(s);
  const m = Math.floor(a / 60);
  return `${neg ? "−" : ""}${m}:${(a - m * 60).toFixed(1).padStart(4, "0")}`;
};

type Patch = Parameters<typeof setPitch>[3];
type Sel = { readonly k: "notes"; readonly ids: readonly number[] } | { readonly k: "glide"; readonly i: number } | null;
type Drag =
  | { readonly k: "seek" }
  | { readonly k: "key" }
  | { readonly k: "none" }
  | { readonly k: "marquee"; readonly x0: number; readonly y0: number; x1: number; y1: number; readonly add: boolean; readonly base: readonly number[]; moved: boolean }
  | { readonly k: "move"; readonly orig: readonly MelodyNote[]; readonly x0: number; readonly y0: number; readonly ids: readonly number[]; readonly lo: number; readonly hi: number; readonly mlo: number; readonly mhi: number; readonly grab: number; lastKey: number; changed: boolean; readonly solo: number | null; out: MelodyNote[] | null }
  | { readonly k: "resize" | "draw"; readonly orig: readonly MelodyNote[]; readonly i: number; readonly x0: number; moved: boolean; changed: boolean; out: MelodyNote[] | null }
  | { readonly k: "c1" | "c2" | "s0" | "s1"; readonly orig: readonly MelodyNote[]; readonly i: number; changed: boolean; out: MelodyNote[] | null };

/** How far a group of notes may move in time without running into a note outside it (the
 *  guide's groupLimits), in samples, never before 0. */
function groupLimits(notes: readonly MelodyNote[], ids: readonly number[]): { lo: number; hi: number } {
  const set = new Set(ids);
  let lo = -Infinity;
  let hi = Infinity;
  for (const i of ids) {
    const n = notes[i];
    if (!n) continue;
    let pe = 0;
    let ns = Infinity;
    notes.forEach((x, j) => {
      if (set.has(j)) return;
      if (x.start + x.length <= n.start) pe = Math.max(pe, x.start + x.length);
      else if (x.start >= n.start + n.length) ns = Math.min(ns, x.start);
    });
    lo = Math.max(lo, pe - n.start);
    hi = Math.min(hi, ns - (n.start + n.length));
  }
  return { lo: Math.min(lo, 0), hi: Math.max(hi, 0) };
}

/** Notes in time order with the positions of the marked ones afterwards. */
function placed(ns: readonly MelodyNote[], marked: ReadonlySet<MelodyNote>): { notes: MelodyNote[]; ids: number[] } {
  const s = [...ns].sort((a, b) => a.start - b.start || a.key - b.key);
  return { notes: s, ids: s.flatMap((n, i) => (marked.has(n) ? [i] : [])) };
}

export function PitchBody(p: WinProps & { m: PitchModule }) {
  const t = p.track;
  const m = p.m;
  const v: PitchView | null = p.pitchView?.(t.id, m.id) ?? null;
  const st = p.renderState(auxNode(t.id));
  const [fill, size] = useFill<HTMLDivElement>({ w: Math.max(420, frameFor("big").w - 360), h: 300 }, { w: 360, h: 180 });
  const W = size.w;
  const H = size.h;
  const roll = useRef<HTMLCanvasElement>(null);
  const lane = useRef<HTMLCanvasElement>(null);
  const midiIn = useRef<HTMLInputElement>(null);
  const rate = v?.rate ?? p.project.rate;
  const from = v?.from ?? 0;
  const to = Math.max(from + 1, v?.to ?? 1);
  const saved = v?.melody ?? [];
  const [draft, setDraft] = useState<readonly MelodyNote[] | null>(null);
  const notes = draft ?? saved;
  const under = saved.filter((n) => n.start + n.length > from && n.start < to);
  const [tool, setTool] = useState<"draw" | "select">(under.length ? "select" : "draw");
  const [sel, setSel] = useState<Sel>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [bank, setBank] = useState(false);
  const [live, setLive] = useState<{ [k: string]: number | undefined }>({});
  const [view, setView] = useState<{ t0: number; t1: number; m0: number; m1: number } | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  // The view fits the clip once its voice is read (the guide's fitView) and then stays put while
  // the melody is edited; Fit fits it again.
  const fitNow = () => ({ t0: from, t1: to, ...fitPitch(saved, from, to, v?.stats ?? null) });
  const fitRef = useRef<{ key: string; v: { t0: number; t1: number; m0: number; m1: number } } | null>(null);
  const fkey = `${from}:${to}:${v?.stats ? 1 : 0}`;
  if (!fitRef.current || fitRef.current.key !== fkey) fitRef.current = { key: fkey, v: fitNow() };
  const V = view ?? fitRef.current.v;
  const pw = Math.max(1, W - L - R);
  const ph = Math.max(1, H - T - B);
  const X = (s: number) => L + ((s - V.t0) / (V.t1 - V.t0)) * pw;
  const Y = (mm: number) => T + ((V.m1 - mm) / (V.m1 - V.m0)) * ph;
  const tAt = (x: number) => V.t0 + ((x - L) / pw) * (V.t1 - V.t0);
  const mAt = (y: number) => V.m1 - ((y - T) / ph) * (V.m1 - V.m0);
  const laneId = v?.lane?.id ?? null;
  const laneName = v?.lane?.name ?? "Melody 1";
  const ids = sel?.k === "notes" ? sel.ids.filter((i) => i < notes.length) : [];
  const picked = ids.map((i) => notes[i]!);
  const glideI = sel?.k === "glide" && notes[sel.i]?.glide ? sel.i : null;

  // A selection that no longer points at a note (the lane changed elsewhere) is let go, and a
  // message from this window goes once the melody changes from somewhere else.
  const ownStep = useRef(false);
  useEffect(() => {
    if (ownStep.current) ownStep.current = false;
    else setSaid(null);
    if (sel?.k === "notes" && sel.ids.some((i) => i >= saved.length)) setSel(null);
    if (sel?.k === "glide" && !saved[sel.i]?.glide) setSel(null);
  }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (label: string, patch: Patch) => p.onEdit(`${label} · ${t.name}`, (q) => setPitch(q, t.id, m.id, patch));
  const no = (why: string) => p.onEdit(`Pitch guide · ${t.name}`, () => refuse(why));
  const blip = (n: MelodyNote | number) => p.onBlip?.(typeof n === "number" ? n * 100 : noteM(n) * 100);
  /** The melody lane gets these notes, one named step; a new lane when the project has none. */
  const commit = (label: string, ns: readonly MelodyNote[], next: Sel = sel, msg: string | null = null) => {
    const fixed = fixGlides(ns, rate);
    setDraft(null);
    ownStep.current = true;
    if (laneId) p.onEdit(`${label} · ${laneName}`, (q) => setMelodyNotes(q, laneId, fixed));
    else p.onEdit(label, (q) => addMelodyLane(q, undefined, fixed));
    setSel(next);
    setSaid(msg);
  };
  const trimOf = (n: MelodyNote) => (live.trim !== undefined && picked.includes(n) ? live.trim : m.trims.find((x) => x.at === n.start && x.key === n.key)?.cents ?? 0);

  // ---- the roll ----
  const links = useMemo(() => linksOf(notes, rate), [notes, rate]);
  const shownLinks = links.length <= 14 ? links : links.filter((l) => ids.includes(l.a) || ids.includes(l.b) || (hover && Math.hypot(hover.x - (X(notes[l.a]!.start + notes[l.a]!.length) + X(notes[l.b]!.start)) / 2, hover.y - (Y(noteM(notes[l.a]!)) + Y(noteM(notes[l.b]!))) / 2) < 70));
  const rowH = Math.abs(Y(0) - Y(0.42));
  const noteRect = (n: MelodyNote) => {
    const yc = Y(noteM(n));
    const hh = Math.max(6, rowH);
    return { x0: X(n.start), x1: X(n.start + n.length), y0: yc - hh, y1: yc + hh };
  };

  useEffect(() => {
    const c = roll.current;
    const s = c && paintSetup(c);
    if (!s) return;
    const { g, w, h, v: css } = s;
    const ink = css("--md-text") || "#f3e6f1";
    const mut = css("--md-text-2") || "#b9a3b6";
    const ln = css("--md-line") || "#4a2b47";
    const note = css("--md-cyan") || "#6fd3e0";
    const ok = css("--md-green") || "#7fd49b";
    const pn = css("--md-surface-2") || "#3a1d37";
    const key = css("--md-surface-1") || "#2f172d";
    const keyb = css("--md-surface-3") || "#4a2b47";
    g.font = "500 11.5px var(--md-sans), system-ui, sans-serif";
    g.textBaseline = "middle";
    // Pitch rows and keys: black keys darker across the roll, each C a line, named rows.
    const rh = Math.abs(Y(0) - Y(1));
    for (let n = Math.floor(V.m0) - 1; n <= Math.ceil(V.m1) + 1; n++) {
      const pc = ((n % 12) + 12) % 12;
      const y0 = Y(n + 0.5);
      const y1 = Y(n - 0.5);
      if (y1 < T || y0 > h - B) continue;
      const blk = [1, 3, 6, 8, 10].includes(pc);
      const ya = Math.max(T, y0);
      const yb = Math.min(h - B, y1);
      if (blk) {
        g.fillStyle = key;
        g.fillRect(L, ya, pw, yb - ya);
      }
      g.fillStyle = blk ? keyb : pn;
      g.fillRect(0, ya, L - 4, yb - ya - 0.5);
      if (pc === 0) {
        g.strokeStyle = ln;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(L, y1);
        g.lineTo(w - R, y1);
        g.stroke();
      }
      if (pc === 0 || rh >= 16) {
        const yy = Y(n);
        if (yy > T + 6 && yy < h - B - 4) {
          g.fillStyle = pc === 0 ? ink : mut;
          g.textAlign = "left";
          g.fillText(keyName(n), 6, yy);
        }
      }
    }
    // The time grid, in seconds of the project.
    const span = (V.t1 - V.t0) / rate;
    const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120];
    const stp = steps.find((q) => (q / span) * pw >= 64) ?? 120;
    g.save();
    g.beginPath();
    g.rect(L, 0, pw, h);
    g.clip();
    for (let q = Math.ceil(V.t0 / rate / stp) * stp; q <= V.t1 / rate + 1e-9; q += stp) {
      const x = X(q * rate);
      g.strokeStyle = ln;
      g.globalAlpha = 0.7;
      g.beginPath();
      g.moveTo(x, T);
      g.lineTo(x, h - B);
      g.stroke();
      g.globalAlpha = 1;
      g.fillStyle = mut;
      g.fillText(stp < 1 ? `${q.toFixed(2)} s` : fmtT(q).replace(/\.0$/, ""), x + 4, T / 2);
    }
    g.strokeStyle = ln;
    g.beginPath();
    g.moveTo(L, T);
    g.lineTo(w - R, T);
    g.stroke();
    // The melody's notes, named with their fine pitch; a trim for this clip on the right.
    notes.forEach((n, i) => {
      const r = noteRect(n);
      if (r.x1 < L || r.x0 > w) return;
      const on = ids.includes(i);
      g.fillStyle = note;
      g.globalAlpha = on ? 0.95 : 0.78;
      g.beginPath();
      g.roundRect(r.x0, r.y0, Math.max(3, r.x1 - r.x0), r.y1 - r.y0, 5);
      g.fill();
      g.globalAlpha = 1;
      if (on) {
        g.strokeStyle = ink;
        g.lineWidth = 2;
        g.stroke();
      }
      const ym = (r.y0 + r.y1) / 2 + 0.5;
      if (r.x1 - r.x0 > 30) {
        g.fillStyle = "#1b0a1a";
        g.font = "700 11.5px var(--md-sans), system-ui, sans-serif";
        g.textAlign = "left";
        g.fillText(melodyNoteName(n), r.x0 + 6, ym);
        g.font = "500 11.5px var(--md-sans), system-ui, sans-serif";
      }
      const tv = trimOf(n);
      if (tv) {
        const lab = trimText(tv);
        g.font = "700 10.5px var(--md-sans), system-ui, sans-serif";
        g.fillStyle = "#1b0a1a";
        if (r.x1 - r.x0 > g.measureText(lab).width + 50) {
          g.textAlign = "right";
          g.fillText(lab, r.x1 - 6, ym);
        } else {
          g.beginPath();
          g.arc(Math.min(r.x1 - 5, r.x0 + Math.max(5, r.x1 - r.x0 - 5)), r.y0 + 5, 2.8, 0, 7);
          g.fill();
        }
        g.textAlign = "left";
        g.font = "500 11.5px var(--md-sans), system-ui, sans-serif";
      }
    });
    // The + between neighbours that can take a glide, on a dashed line.
    for (const l of shownLinks) {
      const A = notes[l.a]!;
      const Bn = notes[l.b]!;
      const x0 = X(A.start + A.length);
      const x1 = X(Bn.start);
      const y0 = Y(noteM(A));
      const y1 = Y(noteM(Bn));
      g.strokeStyle = note;
      g.globalAlpha = 0.5;
      g.lineWidth = 1.5;
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
      const mx = (x0 + x1) / 2;
      const my = (y0 + y1) / 2;
      g.fillStyle = pn;
      g.beginPath();
      g.arc(mx, my, 8, 0, 7);
      g.fill();
      g.stroke();
      g.beginPath();
      g.moveTo(mx - 3.5, my);
      g.lineTo(mx + 3.5, my);
      g.moveTo(mx, my - 3.5);
      g.lineTo(mx, my + 3.5);
      g.stroke();
    }
    // Glides along their curves; the selected one with its handles (round) and ends (square).
    notes.forEach((n, i) => {
      const q = glidePoints(notes, i);
      if (!q) return;
      const gl = n.glide!;
      const on = glideI === i;
      g.strokeStyle = note;
      g.lineWidth = on ? 3.5 : 3;
      g.beginPath();
      for (let k = 0; k <= 40; k++) {
        const u = k / 40;
        const x = X(q.t0 + u * (q.t1 - q.t0));
        const y = Y(q.a + (q.b - q.a) * easeY(u, gl));
        if (k === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      if (!on) return;
      const P = q.p.map(([s, mm]) => [X(s), Y(mm)] as const);
      g.strokeStyle = ink;
      g.lineWidth = 1;
      g.globalAlpha = 0.6;
      g.beginPath();
      g.moveTo(P[0]![0], P[0]![1]);
      g.lineTo(P[1]![0], P[1]![1]);
      g.moveTo(P[3]![0], P[3]![1]);
      g.lineTo(P[2]![0], P[2]![1]);
      g.stroke();
      g.globalAlpha = 1;
      for (const k of [1, 2]) {
        g.fillStyle = pn;
        g.strokeStyle = ink;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(P[k]![0], P[k]![1], 6, 0, 7);
        g.fill();
        g.stroke();
      }
      for (const k of [0, 3]) {
        g.fillStyle = ink;
        g.fillRect(P[k]![0] - 5, P[k]![1] - 5, 10, 10);
        g.strokeStyle = pn;
        g.lineWidth = 1.5;
        g.strokeRect(P[k]![0] - 5, P[k]![1] - 5, 10, 10);
      }
    });
    // The voice: dotted where it is skipped, solid where it is read, green where corrected.
    const S = v?.stats;
    if (S) {
      const run = (pred: (i: number) => boolean, col: string, lw: number, dash: number[], off: ((i: number) => number) | null) => {
        g.strokeStyle = col;
        g.lineWidth = lw;
        g.setLineDash(dash);
        g.beginPath();
        let on = false;
        let last = 0;
        for (let i = 0; i < S.sung.length; i++) {
          const c = S.sung[i]!;
          if (Number.isNaN(c) || !pred(i)) {
            on = false;
            continue;
          }
          const mm = (c + (off ? off(i) : 0)) / 100;
          const x = X(S.origin + i * S.hop);
          if (on && Math.abs(mm - last) < 2) g.lineTo(x, Y(mm));
          else g.moveTo(x, Y(mm));
          on = true;
          last = mm;
        }
        g.stroke();
        g.setLineDash([]);
      };
      run((i) => S.weight[i]! <= 0.5, mut, 1.6, [2, 3], null);
      run((i) => S.weight[i]! > 0.5, ink, 2.2, [], null);
      if (m.mode !== "dip") run((i) => S.weight[i]! > 0.05 && Math.abs(S.correction[i]!) > 1, ok, 2.6, [7, 3], (i) => S.correction[i]!);
    }
    // The box being dragged.
    const d = drag.current;
    if (d?.k === "marquee" && d.moved) {
      const xa = Math.min(d.x0, d.x1);
      const ya = Math.min(d.y0, d.y1);
      g.fillStyle = note;
      g.globalAlpha = 0.14;
      g.fillRect(xa, ya, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
      g.globalAlpha = 0.8;
      g.strokeStyle = note;
      g.lineWidth = 1;
      g.setLineDash([4, 3]);
      g.strokeRect(xa + 0.5, ya + 0.5, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
      g.setLineDash([]);
      g.globalAlpha = 1;
    }
    g.restore();
    // The playhead, with its triangle on the ruler.
    const px = X(p.playhead);
    if (px >= L && px <= w - R) {
      g.strokeStyle = ink;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(px, T - 4);
      g.lineTo(px, h - B);
      g.stroke();
      g.fillStyle = ink;
      g.beginPath();
      g.moveTo(px - 5, T - 8);
      g.lineTo(px + 5, T - 8);
      g.lineTo(px, T - 1);
      g.fill();
    }
    // The legend, top right: line styles as well as colours.
    if (S) {
      const items: [string, string, number[]][] = [["Voice", ink, []], ["Skipped", mut, [2, 3]]];
      if (m.mode !== "dip") items.push(["Corrected", ok, [7, 3]]);
      g.textAlign = "right";
      let lx = w - R - 8;
      for (const [name, col, dot] of items.reverse()) {
        const tw = g.measureText(name).width;
        g.fillStyle = mut;
        g.fillText(name, lx, T + 14);
        g.strokeStyle = col;
        g.lineWidth = 2.2;
        g.setLineDash(dot);
        g.beginPath();
        g.moveTo(lx - tw - 22, T + 14);
        g.lineTo(lx - tw - 6, T + 14);
        g.stroke();
        g.setLineDash([]);
        lx -= tw + 34;
      }
      g.textAlign = "left";
    }
    g.strokeStyle = ln;
    g.beginPath();
    g.moveTo(L - 0.5, T);
    g.lineTo(L - 0.5, h);
    g.stroke();
  }, [v, notes, W, H, sel, live.trim, p.playhead, V.t0, V.t1, V.m0, V.m1, hover, m.mode, m.trims]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the lane under the roll ----
  useEffect(() => {
    const c = lane.current;
    const s = c && paintSetup(c);
    if (!s) return;
    const { g, w, h, v: css } = s;
    const ink = css("--md-text") || "#f3e6f1";
    const mut = css("--md-text-2") || "#b9a3b6";
    const ln = css("--md-line") || "#4a2b47";
    const ok = css("--md-green") || "#7fd49b";
    const warn = css("--md-amber") || "#e9b25a";
    const acc = css("--md-orange") || "#f0a45a";
    g.font = "500 11.5px var(--md-sans), system-ui, sans-serif";
    g.textBaseline = "middle";
    const lw = Math.max(1, w - L - R);
    const TT = 8;
    const HH = h - 16;
    const x = (q: number) => L + ((q - V.t0) / (V.t1 - V.t0)) * lw;
    g.fillStyle = mut;
    g.textAlign = "left";
    g.fillText(m.mode === "dip" ? "Volume" : m.mode === "pivot" ? "Wow" : "Retune", 6, h / 2 - 8);
    g.fillText(m.mode === "dip" ? "change" : m.mode === "pivot" ? "or Dip" : "amount", 6, h / 2 + 8);
    g.strokeStyle = ln;
    g.beginPath();
    g.moveTo(L - 0.5, 0);
    g.lineTo(L - 0.5, h);
    g.stroke();
    g.save();
    g.beginPath();
    g.rect(L, 0, lw, h);
    g.clip();
    // The faint waveform and the clip's outline with its Audio pill.
    const wv = v?.wave;
    if (wv) {
      g.fillStyle = mut;
      g.globalAlpha = 0.28;
      const px = Math.ceil(lw);
      for (let i = 0; i < px; i++) {
        const sa = Math.max(wv.from, V.t0 + (i / px) * (V.t1 - V.t0));
        const sb = Math.min(wv.to, V.t0 + ((i + 1) / px) * (V.t1 - V.t0));
        if (sb <= sa) continue;
        const ba = Math.max(0, Math.floor((sa - wv.zero) / 64));
        const bb = Math.min(wv.peaks.length / 2, Math.max(ba + 1, Math.ceil((sb - wv.zero) / 64)));
        let mn = 0;
        let mx = 0;
        for (let k = ba; k < bb; k++) {
          mn = Math.min(mn, wv.peaks[2 * k]!);
          mx = Math.max(mx, wv.peaks[2 * k + 1]!);
        }
        const y0 = h / 2 - (mx * HH) / 2;
        const y1 = h / 2 - (mn * HH) / 2;
        g.fillRect(L + i, y0, 1, Math.max(1, y1 - y0));
      }
      g.globalAlpha = 0.6;
      g.strokeStyle = acc;
      g.lineWidth = 1.5;
      g.beginPath();
      g.roundRect(x(wv.from), 2.5, x(wv.to) - x(wv.from), h - 5, 6);
      g.stroke();
      g.globalAlpha = 0.95;
      const lx0 = Math.max(L, x(wv.from)) + 6;
      g.font = "700 11px var(--md-sans), system-ui, sans-serif";
      const tw = g.measureText("Audio").width;
      g.fillStyle = acc;
      g.beginPath();
      g.roundRect(lx0, 5, tw + 12, 16, 8);
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = "#1b0a1a";
      g.fillText("Audio", lx0 + 6, 13.5);
      g.font = "500 11.5px var(--md-sans), system-ui, sans-serif";
    }
    const S = v?.stats;
    if (S) {
      const at = (i: number) => x(S.origin + i * S.hop);
      // Skipped readings as a band along the bottom.
      g.fillStyle = mut;
      g.globalAlpha = 0.22;
      for (let i = 0; i < S.sung.length; i++) if (!Number.isNaN(S.sung[i]!) && S.weight[i]! <= 0.5) g.fillRect(at(i), h - 6, Math.max(1, at(i + 1) - at(i) + 0.5), 4);
      g.globalAlpha = 1;
      // The phrases: in Pivot tinted and named by their method.
      const pv = m.mode === "pivot";
      for (const q of S.phrases) {
        const xa = x(q.start + S.origin);
        const xb = x(q.end + S.origin);
        if (xb < L || xa > L + lw) continue;
        const dip = pv && !q.wow;
        if (pv) {
          g.fillStyle = dip ? warn : ok;
          g.globalAlpha = dip ? 0.12 : 0.09;
          g.fillRect(xa, 0, xb - xa, h);
          if (xb - xa > 58) {
            g.globalAlpha = 0.95;
            g.font = "700 10.5px var(--md-sans), system-ui, sans-serif";
            g.fillText(dip ? "Auto-Dip" : "Auto-Wow", Math.max(xa, L) + 4, h - 22);
            g.font = "500 11.5px var(--md-sans), system-ui, sans-serif";
          }
        }
        g.fillStyle = pv ? (dip ? warn : ok) : acc;
        g.globalAlpha = 0.6;
        g.fillRect(xa, h - 13, Math.max(2, xb - xa), 3);
      }
      g.globalAlpha = 1;
      // Auto-Dip: dB quieter from the top, 0 to −48 dB.
      if (m.mode !== "wow") {
        const yg = (i: number) => TT + (Math.min(MAXDB, S.dip[i]!) / MAXDB) * (HH - 4);
        g.strokeStyle = ln;
        g.beginPath();
        g.moveTo(L, TT);
        g.lineTo(L + lw, TT);
        g.stroke();
        g.fillStyle = warn;
        g.globalAlpha = 0.3;
        g.beginPath();
        g.moveTo(at(0), TT);
        for (let i = 0; i < S.dip.length; i++) g.lineTo(at(i), yg(i));
        g.lineTo(at(S.dip.length - 1), TT);
        g.fill();
        g.globalAlpha = 1;
        g.strokeStyle = warn;
        g.lineWidth = 2;
        g.beginPath();
        for (let i = 0; i < S.dip.length; i++) {
          if (i === 0) g.moveTo(at(i), yg(i));
          else g.lineTo(at(i), yg(i));
        }
        g.stroke();
        if (m.mode === "dip") {
          g.fillStyle = mut;
          g.textAlign = "right";
          g.fillText("0 dB", L + lw - 6, TT + 8);
          g.fillText(`−${MAXDB} dB`, L + lw - 6, TT + HH - 2);
          g.textAlign = "left";
        }
      }
      // Auto-Wow: the correction in cents about the middle, ± Largest correction.
      if (m.mode !== "dip") {
        const lim = m.maxCorrection;
        g.strokeStyle = ln;
        g.beginPath();
        g.moveTo(L, h / 2);
        g.lineTo(L + lw, h / 2);
        g.stroke();
        g.strokeStyle = ok;
        g.lineWidth = 2;
        g.beginPath();
        for (let i = 0; i < S.correction.length; i++) {
          const yy = h / 2 - clamp(S.correction[i]! / lim, -1, 1) * (HH / 2 - 2);
          if (i === 0) g.moveTo(at(i), yy);
          else g.lineTo(at(i), yy);
        }
        g.stroke();
        if (m.mode === "wow") {
          g.fillStyle = mut;
          g.textAlign = "right";
          g.fillText(`+${lim} ¢`, L + lw - 6, TT + 8);
          g.fillText(`−${lim} ¢`, L + lw - 6, TT + HH - 2);
          g.textAlign = "left";
        }
      }
    }
    const px = x(p.playhead);
    if (px >= L && px <= L + lw) {
      g.strokeStyle = ink;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(px, 0);
      g.lineTo(px, h);
      g.stroke();
    }
    g.restore();
  }, [v, W, m.mode, m.maxCorrection, p.playhead, V.t0, V.t1]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the view: the wheel zooms and pans (a native listener, so it can keep the page still) ----
  const VR = useRef(V);
  VR.current = V;
  const zoomT = (f: number, anchor: number | null) => {
    const c = VR.current;
    const a = anchor ?? (c.t0 + c.t1) / 2;
    const sp = clamp((c.t1 - c.t0) * f, 0.5 * rate, Math.max(rate, (to - from) * 4));
    const r = (a - c.t0) / (c.t1 - c.t0);
    const t0 = Math.max(0, a - r * sp);
    setView({ ...c, t0, t1: t0 + sp });
  };
  const panT = (dt: number) => {
    const c = VR.current;
    const sp = c.t1 - c.t0;
    const t0 = Math.max(0, c.t0 + dt);
    setView({ ...c, t0, t1: t0 + sp });
  };
  const panM = (dm: number) => {
    const c = VR.current;
    const sp = c.m1 - c.m0;
    const m0 = clamp(c.m0 + dm, 10, 110 - sp);
    setView({ ...c, m0, m1: m0 + sp });
  };
  useEffect(() => {
    const c = roll.current;
    if (!c) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const b = c.getBoundingClientRect();
      const cur = VR.current;
      const pwx = Math.max(1, b.width - L - R);
      if (e.ctrlKey || e.metaKey) zoomT(Math.exp(clamp(e.deltaY, -80, 80) * 0.0025), cur.t0 + ((e.clientX - b.left - L) / pwx) * (cur.t1 - cur.t0));
      else if (e.shiftKey) panM(((e.deltaY || e.deltaX) / Math.max(1, b.height - T - B)) * (cur.m1 - cur.m0) * 0.6);
      else panT(((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / pwx) * (cur.t1 - cur.t0) * 0.8);
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- hits ----
  const hitHandle = (x: number, y: number): "c1" | "c2" | "s0" | "s1" | null => {
    if (glideI === null) return null;
    const q = glidePoints(notes, glideI);
    if (!q) return null;
    const P = q.p.map(([s, mm]) => [X(s), Y(mm)] as const);
    for (const [i, k] of [[1, "c1"], [2, "c2"], [0, "s0"], [3, "s1"]] as const) if (Math.hypot(x - P[i]![0], y - P[i]![1]) <= 10) return k;
    return null;
  };
  const hitNote = (x: number, y: number): { i: number; edge: boolean } | null => {
    for (let i = notes.length - 1; i >= 0; i--) {
      const r = noteRect(notes[i]!);
      if (x >= r.x0 - 2 && x <= r.x1 + 2 && y >= r.y0 - 1 && y <= r.y1 + 1) return { i, edge: x > r.x1 - 7 && r.x1 - r.x0 > 14 };
    }
    return null;
  };
  const hitLink = (x: number, y: number) =>
    shownLinks.find((l) => Math.hypot(x - (X(notes[l.a]!.start + notes[l.a]!.length) + X(notes[l.b]!.start)) / 2, y - (Y(noteM(notes[l.a]!)) + Y(noteM(notes[l.b]!))) / 2) <= 10) ?? null;
  const hitGlide = (x: number, y: number): number | null => {
    for (let i = 0; i < notes.length; i++) {
      const q = glidePoints(notes, i);
      if (!q) continue;
      for (let k = 0; k <= 30; k++) {
        const u = k / 30;
        if (Math.hypot(x - X(q.t0 + u * (q.t1 - q.t0)), y - Y(q.a + (q.b - q.a) * easeY(u, notes[i]!.glide!))) < 8) return i;
      }
    }
    return null;
  };
  /** A new note at a time and pitch, `len` samples or up to the next note; null (said why) when
   *  there is no room (the guide's addNote). */
  const addNote = (s: number, mm: number, len: number): { notes: MelodyNote[]; i: number } | null => {
    if (notes.some((n) => s >= n.start && s < n.start + n.length)) {
      no("A note is already there at this time. Draw in a gap between notes.");
      return null;
    }
    const nx = notes.find((n) => n.start >= s);
    const d = Math.min(len, nx ? nx.start - s : Infinity);
    if (d < 0.06 * rate) {
      no("There is no room for a note here. Try a gap between notes.");
      return null;
    }
    const start = Math.max(0, snap5(s, rate));
    const n: MelodyNote = { key: clamp(Math.round(mm), 24, 108), start, length: Math.max(1, Math.min(snap5(d, rate), nx ? nx.start - start : Infinity)) };
    const r = placed([...notes, n], new Set([n]));
    return { notes: r.notes, i: r.ids[0]! };
  };
  const local = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button) return;
    e.currentTarget.focus();
    const { x, y } = local(e);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setSaid(null);
    if (y < T && x >= L) {
      drag.current = { k: "seek" };
      p.onSeek?.(Math.max(0, Math.round(tAt(x))));
      return;
    }
    if (x < L) {
      blip(Math.round(mAt(y)));
      drag.current = { k: "key" };
      return;
    }
    const mod = e.shiftKey || e.ctrlKey || e.metaKey;
    const hh = hitHandle(x, y);
    if (hh && glideI !== null) {
      drag.current = { k: hh, orig: saved, i: glideI, changed: false, out: null };
      return;
    }
    const hn = hitNote(x, y);
    if (hn) {
      const n = notes[hn.i]!;
      if (mod) {
        setSel({ k: "notes", ids: ids.includes(hn.i) ? ids.filter((i) => i !== hn.i) : [...ids, hn.i] });
        drag.current = { k: "none" };
        return;
      }
      if (hn.edge) {
        setSel({ k: "notes", ids: [hn.i] });
        blip(n);
        drag.current = { k: "resize", orig: saved, i: hn.i, x0: x, moved: false, changed: false, out: null };
        return;
      }
      const inGroup = ids.includes(hn.i) && ids.length > 1;
      const use = inGroup ? ids : [hn.i];
      if (!inGroup) setSel({ k: "notes", ids: use });
      blip(n);
      const lim = groupLimits(saved, use);
      const pfs = use.map((i) => noteM(saved[i]!));
      drag.current = { k: "move", orig: saved, x0: x, y0: y, ids: use, lo: lim.lo, hi: lim.hi, mlo: 24 - Math.min(...pfs), mhi: 108 - Math.max(...pfs), grab: hn.i, lastKey: n.key, changed: false, solo: inGroup ? hn.i : null, out: null };
      return;
    }
    const lk = hitLink(x, y);
    if (lk) {
      const A = notes[lk.a]!;
      const Bn = notes[lk.b]!;
      drag.current = { k: "none" };
      commit(`Add glide ${melodyNoteName(A)} → ${melodyNoteName(Bn)}`, notes.map((n, j) => (j === lk.a ? { ...n, glide: newGlide(A, Bn, rate) } : n)), { k: "glide", i: lk.a }, "Glide added. Drag the round handles to bend it.");
      return;
    }
    const gl = hitGlide(x, y);
    if (gl !== null) {
      setSel({ k: "glide", i: gl });
      drag.current = { k: "none" };
      return;
    }
    if (tool === "draw") {
      setSel(null);
      const r = addNote(tAt(x), mAt(y), Math.round(0.5 * rate));
      drag.current = { k: "none" };
      if (!r) return;
      blip(r.notes[r.i]!);
      setSel({ k: "notes", ids: [r.i] });
      setDraft(r.notes);
      drag.current = { k: "draw", orig: r.notes, i: r.i, x0: x, moved: false, changed: true, out: r.notes };
      return;
    }
    drag.current = { k: "marquee", x0: x, y0: y, x1: x, y1: y, add: mod, base: ids, moved: false };
  };

  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const { x, y } = local(e);
    const d = drag.current;
    if (!d) {
      if (links.length > 14) setHover({ x, y });
      let cur = tool === "draw" ? "crosshair" : "default";
      if (x < L || y < T) cur = "pointer";
      else if (hitHandle(x, y)) cur = "grab";
      else {
        const hn = hitNote(x, y);
        if (hn) cur = hn.edge ? "ew-resize" : "grab";
        else if (hitLink(x, y) || hitGlide(x, y) !== null) cur = "pointer";
      }
      e.currentTarget.style.cursor = cur;
      return;
    }
    if (d.k === "seek") return p.onSeek?.(Math.max(0, Math.round(tAt(x))));
    if (d.k === "key" || d.k === "none") return;
    const spp = (V.t1 - V.t0) / pw;
    if (d.k === "marquee") {
      d.x1 = x;
      d.y1 = y;
      if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 4) return;
      d.moved = true;
      const xa = Math.min(d.x0, d.x1);
      const xb = Math.max(d.x0, d.x1);
      const ya = Math.min(d.y0, d.y1);
      const yb = Math.max(d.y0, d.y1);
      const hit = notes.flatMap((n, i) => {
        const r = noteRect(n);
        return r.x1 >= xa && r.x0 <= xb && r.y1 >= ya && r.y0 <= yb ? [i] : [];
      });
      const next = d.add ? [...new Set([...d.base, ...hit])] : hit;
      setSel(next.length ? { k: "notes", ids: next } : null);
      return;
    }
    if (d.k === "move") {
      const dx = x - d.x0;
      const dy = y - d.y0;
      if (!d.changed && Math.hypot(dx, dy) < 3) return;
      d.changed = true;
      const dt = clamp(snap5(clamp(dx * spp, d.lo, d.hi), rate), d.lo, d.hi);
      let dm = (-dy / ph) * (V.m1 - V.m0);
      if (!e.altKey) dm = Math.round(dm);
      dm = clamp(dm, d.mlo, d.mhi);
      const set = new Set(d.ids);
      const out = d.orig.map((n, i) => {
        if (set.has(i)) {
          const pf = noteM(n) + dm;
          const key = Math.round(pf);
          const fine = clamp(Math.round((pf - key) * 100), -50, 50);
          const { fine: _f, ...rest } = n;
          return { ...rest, start: n.start + Math.round(dt), key, ...(fine ? { fine } : {}) };
        }
        if (n.glide && set.has(i + 1)) return { ...n, glide: { ...n.glide, offset: n.glide.offset - Math.round(dt) } };
        return n;
      });
      d.out = out;
      setDraft(out);
      const k = out[d.grab]!.key;
      if (k !== d.lastKey) {
        d.lastKey = k;
        blip(out[d.grab]!);
      }
      return;
    }
    if (d.k === "resize" || d.k === "draw") {
      if (d.k === "draw" && !d.moved && Math.abs(x - d.x0) < 4) return;
      d.moved = true;
      const n = d.orig[d.i]!;
      const nx = d.orig[d.i + 1];
      const mx = nx ? nx.start - n.start : Infinity;
      const len = Math.min(mx, Math.max(Math.round(0.05 * rate), snap5(clamp(tAt(x) - n.start, 0.05 * rate, mx), rate)));
      d.changed = true;
      d.out = d.orig.map((q, i) => (i === d.i ? { ...q, length: Math.round(len) } : q));
      setDraft(d.out);
      return;
    }
    // A glide's handles and ends.
    const A = d.orig[d.i];
    const Bn = d.orig[d.i + 1];
    const g0 = A?.glide;
    if (!A || !Bn || !g0) return;
    d.changed = true;
    const t0 = Bn.start + g0.offset;
    const t1 = t0 + g0.length;
    let g = g0;
    if (d.k === "c1" || d.k === "c2") {
      const a = noteM(A);
      const b = noteM(Bn);
      const r2 = (z: number) => Math.round(z * 100) / 100;
      const cx = r2(clamp((tAt(x) - t0) / (t1 - t0), 0, 1));
      const cy = r2(clamp((mAt(y) - a) / (b - a), -0.8, 1.8));
      g = d.k === "c1" ? { ...g0, x1: cx, y1: cy } : { ...g0, x2: cx, y2: cy };
    } else {
      const { lo, hi } = glideBounds(A, Bn, rate);
      const min = Math.round(GLIDE_MIN_S * rate);
      const s = tAt(x) - Bn.start;
      if (d.k === "s0") {
        const o = Math.round(clamp(snap5(s, rate), lo, g0.offset + g0.length - min));
        g = { ...g0, offset: o, length: g0.offset + g0.length - o };
      } else {
        const end = Math.round(clamp(snap5(s, rate), g0.offset + min, hi));
        g = { ...g0, length: end - g0.offset };
      }
    }
    d.out = d.orig.map((q, i) => (i === d.i ? { ...q, glide: g } : q));
    setDraft(d.out);
  };

  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    // A click, not a drag, also places the playhead (owner's notes, 2026-12-21).
    const still = d.k === "marquee" || d.k === "draw" ? !d.moved : d.k === "move" ? !d.changed : false;
    if (still) p.onSeek?.(Math.max(0, Math.round(tAt(local(e).x))));
    if (d.k === "marquee") {
      if (!d.moved && !d.add) setSel(null);
      return;
    }
    if (d.k === "move" && !d.changed && d.solo !== null) return setSel({ k: "notes", ids: [d.solo] });
    if (!("out" in d) || !d.changed || !d.out) return setDraft(null);
    const out = d.out;
    if (d.k === "move") {
      const a = d.orig[d.grab]!;
      const label = d.ids.length === 1 ? `Move melody note ${melodyNoteName(a)} → ${melodyNoteName(out[d.grab]!)}` : `Move ${d.ids.length} melody notes`;
      return commit(label, out, { k: "notes", ids: d.ids });
    }
    if (d.k === "resize") return commit(`Resize melody note ${melodyNoteName(out[d.i]!)}`, out, { k: "notes", ids: [d.i] });
    if (d.k === "draw") return commit(`Add melody note ${melodyNoteName(out[d.i]!)}`, out, { k: "notes", ids: [d.i] });
    const A = out[d.i]!;
    const Bn = out[d.i + 1]!;
    commit(d.k === "c1" || d.k === "c2" ? `Bend glide ${melodyNoteName(A)} → ${melodyNoteName(Bn)}` : `Move glide ${melodyNoteName(A)} → ${melodyNoteName(Bn)}`, out, { k: "glide", i: d.i });
  };

  const dbl = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (tool !== "select") return;
    const { x, y } = local(e);
    if (x < L || y < T || hitNote(x, y) || hitLink(x, y) || hitGlide(x, y) !== null || hitHandle(x, y)) return;
    const r = addNote(tAt(x), mAt(y), Math.round(0.5 * rate));
    if (!r) return;
    blip(r.notes[r.i]!);
    commit(`Add melody note ${melodyNoteName(r.notes[r.i]!)}`, r.notes, { k: "notes", ids: [r.i] });
  };

  // ---- keys and the shared actions ----
  const shift = (cents: number, samples: number) => {
    const r = moveMelodyNotes(saved, ids, cents, samples, rate);
    if ("why" in r) return no(r.why);
    const label = ids.length === 1 ? `Move melody note ${melodyNoteName(saved[ids[0]!]!)} → ${melodyNoteName(r.notes[r.moved[0]!]!)}` : `Move ${ids.length} melody notes`;
    if (cents) blip(r.notes[r.moved[0]!]!);
    commit(label, r.notes, { k: "notes", ids: r.moved });
  };
  const deleteSel = () => {
    if (glideI !== null) {
      const { glide: _g, ...bare } = saved[glideI]!;
      return commit(`Remove glide from ${melodyNoteName(bare)}`, saved.map((n, j) => (j === glideI ? bare : n)), null);
    }
    if (!ids.length) return;
    const set = new Set(ids);
    commit(ids.length === 1 ? `Remove melody note ${melodyNoteName(saved[ids[0]!]!)}` : `Remove ${ids.length} melody notes`, saved.filter((_, j) => !set.has(j)), null);
  };
  /** Tune by ear: the picked notes' trims for this clip, one step. */
  const setTrim = (cents: number, ns: readonly MelodyNote[] = picked) => {
    if (ns.length === 0) return no("Pick a note in the roll first: click it, or press , and . to step through the notes.");
    if (!(cents >= -50 && cents <= 50)) return no("Tune by ear goes from −50 to +50 ¢.");
    const c = Math.round(cents);
    const keep: PitchTrim[] = m.trims.filter((x) => !ns.some((n) => n.start === x.at && n.key === x.key));
    const trims = c === 0 ? keep : [...keep, ...ns.map((n) => ({ at: n.start, key: n.key, cents: c }))];
    edit(`Tune by ear ${ns.length === 1 ? melodyNoteName(ns[0]!) : `${ns.length} notes`} ${trimText(c)}`, { trims });
  };
  const key = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const k = e.key;
    if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === "a") {
      stop();
      if (!saved.length) return no("There are no melody notes to select yet.");
      setSel({ k: "notes", ids: saved.map((_, i) => i) });
      return setSaid(`${saved.length} notes selected. Drag one to move them all.`);
    }
    if (e.metaKey || e.ctrlKey) return;
    if ((k === "ArrowUp" || k === "ArrowDown") && ids.length) {
      stop();
      return shift((k === "ArrowUp" ? 1 : -1) * (e.altKey ? 1 : e.shiftKey ? 10 : 100), 0);
    }
    if (k === "ArrowLeft" || k === "ArrowRight") {
      stop();
      const dir = k === "ArrowLeft" ? -1 : 1;
      if (ids.length) return shift(0, Math.round(dir * (e.shiftKey ? 0.1 : 0.01) * rate));
      return panT(dir * 0.1 * (V.t1 - V.t0));
    }
    if ((k === "Delete" || k === "Backspace") && (ids.length || glideI !== null)) {
      stop();
      return deleteSel();
    }
    if (k === "," || k === ".") {
      stop();
      if (saved.length === 0) return no("There are no melody notes to pick.");
      const at = ids.length ? ids[ids.length - 1]! : k === "," ? saved.length : -1;
      const j = clamp(at + (k === "," ? -1 : 1), 0, saved.length - 1);
      setSel({ k: "notes", ids: [j] });
      return blip(saved[j]!);
    }
    if (k === "[" || k === "]" || k === "{" || k === "}") {
      stop();
      if (picked.length === 0) return no("Pick a note in the roll first: click it, or press , and . to step through the notes.");
      const dlt = (k === "]" || k === "}" ? 1 : -1) * (e.shiftKey ? 5 : 1);
      const now = trimOf(picked[0]!);
      const next = clamp(now + dlt, -50, 50);
      if (next === now) return no(`Tune by ear stops at ${trimText(now)}.`);
      return setTrim(next);
    }
    if (k === "Escape" && sel) {
      stop();
      setSel(null);
    }
  };

  // ---- alignment ----
  const first = saved.length ? saved[0]!.start : 0;
  const match = (ns: readonly MelodyNote[], fromImport: boolean): { notes: readonly MelodyNote[]; said: string } => {
    const S = v?.stats;
    if (!S) return { notes: ns, said: "Press Match melody to audio when the voice has been read." };
    const r = matchVerdict(alignMelody(ns, S, rate, 4 * rate), rate, fromImport);
    return { notes: r.offset ? shiftNotes(ns, r.offset) : ns, said: r.said };
  };
  const onMatch = () => {
    if (!saved.length) return no("There is no melody to match yet. Draw notes or open a MIDI file.");
    if (!v?.stats) return no("The voice has not been read yet. Wait for the render, then try again.");
    const r = match(saved, false);
    if (r.notes === saved) return setSaid(r.said);
    commit("Match melody to audio", r.notes, sel, r.said);
  };
  const onMelodyStart = (sec: number) => {
    if (!saved.length) return;
    if (!(sec >= 0)) return no("The melody starts at 0 s or later.");
    const dt = Math.round(sec * rate) - first;
    if (dt === 0) return;
    commit(`Melody starts at ${sec.toFixed(2)} s`, shiftNotes(saved, dt), sel);
  };

  // ---- the panel ----
  const status = said ?? guideStatus(v, m);
  const slider = (k: keyof typeof PITCH_RANGES, label: string, scale: number, step: number, text: (x: number) => string, guide: string, ends?: [string, string], note?: ReactNode) => {
    const [lo, hi] = PITCH_RANGES[k];
    const val = live[k] ?? m[k] * scale;
    return (
      <div className="md-pg-field" data-guide={guide}>
        <span className="md-pg-label">
          {label} <output data-testid={`pitch-${k}-out`}>{text(val)}</output>
        </span>
        <Slider
          className="md-hbar md-pg-range"
          label={label}
          testId={`pitch-${k}`}
          value={val}
          min={lo * scale}
          max={hi * scale}
          step={step}
          fine={1}
          neutral={PITCH_DEFAULTS[k] * scale}
          text={text}
          onPreview={(x) => setLive((o) => ({ ...o, [k]: x ?? undefined }))}
          onCommit={(x) => {
            setLive((o) => ({ ...o, [k]: undefined }));
            edit(label, { [k]: Math.round(x / step) * step / scale } as Patch);
          }}
        ><i /></Slider>
        {ends && (
          <span className="md-pg-ends" aria-hidden="true">
            <span>{ends[0]}</span>
            <span>{ends[1]}</span>
          </span>
        )}
        {note && <p className="md-hint md-pg-note">{note}</p>}
      </div>
    );
  };
  const intensity = live.intensity !== undefined ? live.intensity / 100 : m.intensity;
  const speed = live.speed !== undefined ? live.speed / 100 : m.speed;
  const audition = p.noiseAudition && p.noiseAudition.host === t.id && p.noiseAudition.module === m.id ? p.noiseAudition.mode : "processed";
  const vnote = (n: MelodyNote) => v?.notes.find((x) => x.at === n.start && x.key === n.key) ?? null;
  const dippedNote = (n: MelodyNote) => m.mode === "dip" || !!v?.stats?.phrases.some((q) => !q.wow && q.start + from < n.start + n.length && q.end + from > n.start);

  const trimBlock = (ns: readonly MelodyNote[]) => {
    const inClip = ns.filter((n) => n.start + n.length > from && n.start < to);
    if (inClip.length === 0) return <p className="md-hint">Tune by ear works on notes under this clip.</p>;
    const vals = inClip.map(trimOf);
    const same = vals.every((x) => x === vals[0]);
    const val = live.trim ?? (same ? vals[0]! : Math.round(vals.reduce((a, b) => a + b, 0) / vals.length));
    const vn = inClip.length === 1 ? vnote(inClip[0]!) : null;
    return (
      <div className="md-pg-trim" data-guide="pitch-trim" role="group" aria-label="This clip only">
        <h3>This clip only</h3>
        <div className="md-pg-field">
          <span className="md-pg-label">
            Tune by ear <output data-testid="pitch-trim-value">{!same && live.trim === undefined ? "mixed" : trimText(val)}</output>
          </span>
          <Slider
            className="md-hbar md-pg-range"
            label="Tune by ear"
            testId="pitch-trim"
            value={val}
            min={-50}
            max={50}
            step={1}
            fine={1}
            neutral={0}
            text={(x) => (!same && live.trim === undefined ? "mixed" : trimText(x))}
            onPreview={(x) => setLive((o) => ({ ...o, trim: x === null ? undefined : Math.round(x) }))}
            onCommit={(x) => {
              setLive((o) => ({ ...o, trim: undefined }));
              setTrim(x, inClip);
            }}
          ><i /></Slider>
          <span className="md-pg-ends" aria-hidden="true"><span>Lower</span><span>Higher</span></span>
          <p className="md-hint md-pg-note" data-testid="pitch-trim-stat">{vn ? noteStatus(vn, dippedNote(inClip[0]!)) : ""}</p>
        </div>
        <div className="md-pg-row">
          <button type="button" className="md-wb" data-testid="pitch-trim-listen" onClick={() => {
            p.onSeek?.(Math.max(0, inClip[0]!.start - Math.round(0.3 * rate)));
            if (!p.playing) p.onTogglePlay?.();
          }}>Listen</button>
          <button type="button" className="md-wb" data-testid="pitch-trim-reset" onClick={() => (inClip.some((n) => trimOf(n) !== 0) ? setTrim(0, inClip) : no("These notes are not tuned by ear."))}>Reset</button>
        </div>
        <p className="md-hint">Moves {inClip.length > 1 ? "these notes" : "this note"} in this clip only. The melody and the bank stay as they are. The keys [ and ] nudge by 1 ¢.</p>
      </div>
    );
  };

  let selBox: ReactNode;
  if (glideI !== null) {
    const g = saved[glideI]!.glide!;
    const A = saved[glideI]!;
    const Bn = saved[glideI + 1]!;
    const lenMs = live.glide ?? Math.round((g.length / rate) * 1000);
    selBox = (
      <>
        <h2>Glide</h2>
        <div className="md-pg-field">
          <span className="md-pg-label">Length <output>{Math.round(lenMs)} ms</output></span>
          <Slider className="md-hbar md-pg-range" label="Glide length" testId="pitch-glide-length" value={lenMs} min={40} max={800} step={10} fine={1} neutral={200} text={(x) => `${Math.round(x)} ms`}
            onPreview={(x) => setLive((o) => ({ ...o, glide: x ?? undefined }))}
            onCommit={(x) => {
              setLive((o) => ({ ...o, glide: undefined }));
              const { lo, hi } = glideBounds(A, Bn, rate);
              const c = g.offset + g.length / 2;
              const w = Math.round((x / 1000) * rate);
              let a = c - w / 2;
              let b = c + w / 2;
              if (a < lo) {
                b += lo - a;
                a = lo;
              }
              if (b > hi) {
                a -= b - hi;
                b = hi;
              }
              const o = Math.round(Math.max(lo, snap5(a, rate)));
              const end = Math.round(Math.min(hi, snap5(b, rate)));
              commit(`Glide length ${Math.round(((end - o) / rate) * 1000)} ms`, saved.map((n, j) => (j === glideI ? { ...n, glide: { ...g, offset: o, length: end - o } } : n)), sel);
            }}><i /></Slider>
        </div>
        <div className="md-pg-row">
          <button type="button" className="md-wb" data-testid="pitch-glide-reset" onClick={() => commit(`Reset glide curve ${melodyNoteName(A)} → ${melodyNoteName(Bn)}`, saved.map((n, j) => (j === glideI ? { ...n, glide: { ...g, ...GLIDE_EASE } } : n)), sel)}>Reset curve</button>
          <button type="button" className="md-wb" data-testid="pitch-glide-remove" onClick={deleteSel}>Remove glide</button>
        </div>
        <p className="md-hint">Drag the round handles to bend the curve. Drag the square ends to change where it starts and stops.</p>
      </>
    );
  } else if (picked.length > 1) {
    const ps = picked.map(noteM);
    selBox = (
      <>
        <h2>{picked.length} notes <span className="md-pg-pill">{keyName(Math.round(Math.min(...ps)))} – {keyName(Math.round(Math.max(...ps)))}</span></h2>
        <div className="md-pg-row">
          <button type="button" className="md-wb" data-testid="pitch-note-delete" onClick={deleteSel}>Delete notes</button>
          <button type="button" className="md-wb" onClick={() => setSel(null)}>Deselect</button>
        </div>
        {trimBlock(picked)}
        <p className="md-hint">Drag any selected note to move them all. ↑ ↓ change pitch (Shift 10 ¢, Alt 1 ¢). ← → move in time (Shift 100 ms).</p>
      </>
    );
  } else if (picked.length === 1) {
    const n = picked[0]!;
    const i = ids[0]!;
    const f = live.fine ?? n.fine ?? 0;
    const nx = saved[i + 1];
    const canGlide = !!nx && !n.glide && links.some((l) => l.a === i);
    selBox = (
      <>
        <h2>Note <span className="md-pg-pill" data-testid="pitch-note-pill">{melodyNoteName({ ...n, fine: Math.round(f) })}</span></h2>
        <div className="md-pg-field">
          <span className="md-pg-label">Fine pitch <output data-testid="pitch-note-fine-out">{trimText(f)}</output></span>
          <Slider className="md-hbar md-pg-range" label="Fine pitch" testId="pitch-note-fine" value={f} min={-50} max={50} step={1} fine={1} neutral={0} text={trimText}
            onPreview={(x) => setLive((o) => ({ ...o, fine: x === null ? undefined : Math.round(x) }))}
            onCommit={(x) => {
              setLive((o) => ({ ...o, fine: undefined }));
              const c = Math.round(x);
              if (c === (n.fine ?? 0)) return;
              const { fine: _f, ...rest } = n;
              const nn: MelodyNote = { ...rest, ...(c ? { fine: c } : {}) };
              blip(nn);
              commit(`Fine pitch ${melodyNoteName(nn)}`, saved.map((q, j) => (j === i ? nn : q)), sel);
            }}><i /></Slider>
          <span className="md-pg-ends" aria-hidden="true"><span>Flatter</span><span>Sharper</span></span>
        </div>
        <div className="md-pg-row">
          <button type="button" className="md-wb" data-testid="pitch-note-fine-reset" onClick={() => {
            if (!n.fine) return no("This note has no fine pitch.");
            const { fine: _f, ...rest } = n;
            commit(`Reset fine pitch ${melodyNoteName(rest)}`, saved.map((q, j) => (j === i ? rest : q)), sel);
          }}>Reset fine pitch</button>
          <button type="button" className="md-wb" data-testid="pitch-note-delete" onClick={deleteSel}>Delete note</button>
          {canGlide && (
            <button type="button" className="md-wb" data-testid="pitch-note-glide" onClick={() => commit(`Add glide ${melodyNoteName(n)} → ${melodyNoteName(nx)}`, saved.map((q, j) => (j === i ? { ...q, glide: newGlide(n, nx, rate) } : q)), { k: "glide", i }, "Glide added. Drag the round handles to bend it.")}>Glide to next note</button>
          )}
        </div>
        {trimBlock(picked)}
        <p className="md-hint">Arrow keys: ↑ ↓ one semitone, with Shift 10 ¢, with Alt 1 ¢. ← → move in time.</p>
      </>
    );
  } else {
    const mt = v?.midi;
    selBox = (
      <>
        <h2>
          Melody{v?.lane ? <span className="md-pg-sub"> · {v.lane.name}</span> : null}
          <button type="button" className="md-wb md-pg-clear" data-testid="pitch-melody-clear" onClick={() => (saved.length ? commit("Clear melody", [], null, "Melody cleared. ⌘Z brings it back.") : no("The melody is already empty."))}>Clear</button>
        </h2>
        <div className="md-pg-row">
          <button type="button" className="md-wb" data-testid="pitch-midi-open" onClick={() => midiIn.current?.click()}>Open MIDI file</button>
          <button type="button" className="md-wb" data-testid="pitch-bank-save" onClick={() => setBank(true)}>Save to bank</button>
        </div>
        {mt && mt.tracks.length > 1 && (
          <label className="md-pg-field" data-guide="pitch-track">
            <span className="md-pg-label">Track</span>
            <select data-testid="pitch-track" aria-label="MIDI track the melody comes from" value={mt.sel} onChange={(e) => p.onMidiTrack?.(Number(e.target.value))}>
              {mt.tracks.map((x, i) => <option key={i} value={i}>{x.name} · {x.count} note{x.count === 1 ? "" : "s"}</option>)}
            </select>
          </label>
        )}
        {v && v.lanes.length > 1 && (
          <label className="md-pg-field" data-guide="pitch-melody">
            <span className="md-pg-label">Melody lane</span>
            <select aria-label="Melody lane it follows" data-testid="pitch-melody" value={v.lane?.id ?? ""} onChange={(e) => edit("Pitch guide melody", { melody: e.target.value })}>
              {v.lanes.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
        )}
        <p className="md-hint">{tool === "draw" ? "Draw tool: click in the roll to add a note, drag to set its length." : "Select tool: drag a box to select notes, then drag any of them to move them together. Double-click to add a note."}</p>
      </>
    );
  }

  const seg = (on: boolean) => (on ? "md-on" : "");
  return (
    <div className="md-pg" data-guide="pitch">
      <section className="md-pg-stage" aria-label="Melody and voice">
        <div ref={fill} className="md-fill md-pg-rollwrap">
          <canvas
            ref={roll}
            className="md-graph"
            style={{ width: W, height: H, touchAction: "none" }}
            tabIndex={0}
            role="application"
            aria-roledescription="pitch roll"
            aria-label={`Melody and voice of ${t.name}: ${saved.length} melody note${saved.length === 1 ? "" : "s"}${picked.length ? `, ${picked.map(melodyNoteName).join(", ")} selected` : ""}. ${tool === "draw" ? "Draw tool: click to add notes." : "Select tool: drag a box to select notes, drag a note to move it, drag its right edge to resize it."} With notes selected, arrow keys change pitch and timing; [ and ] tune by ear. ${status}`}
            data-testid="pitch-roll"
            data-guide="pitch-roll"
            data-range={`${V.t0} ${V.t1} ${V.m0 * 100} ${V.m1 * 100}`}
            data-ready={v?.stats ? "1" : "0"}
            data-picked={picked.map((n) => `${n.start}:${n.key}`).join(" ")}
            data-glide={glideI ?? ""}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onPointerLeave={() => hover && setHover(null)}
            onDoubleClick={dbl}
            onKeyDown={key}
          />
          {saved.length === 0 && !draft && (
            <div className="md-pg-hintc" data-testid="pitch-empty">
              <div>
                Draw the first melody note by clicking in the roll,
                <br />or{" "}
                <button type="button" className="md-wb" onClick={() => midiIn.current?.click()}>Open a MIDI file</button>
              </div>
            </div>
          )}
        </div>
        <canvas ref={lane} className="md-graph md-pg-lane" style={{ width: W, height: LANE_H }} role="img" data-testid="pitch-lane" onClick={(e) => { const { x } = local(e); if (x >= L) p.onSeek?.(Math.max(0, Math.round(tAt(x)))); }} data-guide="pitch-lane"
          aria-label={v?.stats ? `Phrases: ${v.stats.phrases.map((q) => (q.wow ? "Auto-Wow" : "Auto-Dip")).join(", ") || "none"}. Deepest dip ${Math.round(v.stats.deepest)} dB.` : "Phrases: not read yet."} />
        <div className="md-pg-bar" data-guide="pitch-bar">
          <button type="button" className="md-wb md-pg-play" data-testid="pitch-play" aria-label={p.playing ? "Pause" : "Play"} onClick={() => p.onTogglePlay?.()}>{p.playing ? "Pause" : "Play"}</button>
          <span className="md-pg-time" data-testid="pitch-time">{fmtT(p.playhead / rate)} / {fmtT(to / rate)}</span>
          <span className="md-seg" role="group" aria-label="What you hear" data-guide="pitch-hear">
            <button type="button" aria-pressed={audition === "original"} className={seg(audition === "original")} data-testid="pitch-hear-original" onClick={() => p.onNoiseAudition?.(t.id, m.id, "original")}>Original</button>
            <button type="button" aria-pressed={audition !== "original"} className={seg(audition !== "original")} data-testid="pitch-hear-processed" onClick={() => p.onNoiseAudition?.(t.id, m.id, "processed")}>Processed</button>
          </span>
          <span className="md-seg" role="group" aria-label="Reference tone" data-guide="pitch-tone">
            <button type="button" aria-pressed={!!v?.tone} className={seg(!!v?.tone)} data-testid="pitch-tone" title="Play the melody as a soft tone under the audio"
              onClick={() => (laneId ? p.onMelodyTone?.(v?.tone ? null : laneId) : no("There is no melody to play yet. Draw notes or open a MIDI file."))}>Melody tone</button>
          </span>
          <span className="md-seg" role="group" aria-label="Tool" data-guide="pitch-tool">
            <button type="button" aria-pressed={tool === "select"} className={seg(tool === "select")} data-testid="pitch-tool-select" title="Select and move notes" onClick={() => setTool("select")}>Select</button>
            <button type="button" aria-pressed={tool === "draw"} className={seg(tool === "draw")} data-testid="pitch-tool-draw" title="Draw new notes" onClick={() => setTool("draw")}>Draw</button>
          </span>
          <span className="md-pg-sp" />
          <button type="button" className="md-wb" aria-label="Zoom out" data-testid="pitch-zoom-out" onClick={() => zoomT(1.5, null)}>−</button>
          <button type="button" className="md-wb" aria-label="Zoom in" data-testid="pitch-zoom-in" onClick={() => zoomT(1 / 1.5, null)}>+</button>
          <button type="button" className="md-wb" aria-label="Fit to window" data-testid="pitch-zoom-fit" onClick={() => setView(fitNow())}>Fit</button>
        </div>
        <p className="md-pg-status" role="status" aria-live="polite" data-testid="pitch-said">{status}</p>
      </section>
      <aside className="md-pg-panel" aria-label="Settings">
        <section>
          <h2>Mode</h2>
          <span role="radiogroup" aria-label="Mode" className="md-seg md-pg-modes" data-guide="pitch-mode">
            {MODES.map((x, i) => (
              <button
                key={x}
                type="button"
                role="radio"
                aria-checked={m.mode === x}
                tabIndex={m.mode === x ? 0 : -1}
                className={m.mode === x ? "md-on" : ""}
                data-testid={`pitch-mode-${x}`}
                onKeyDown={(e) => rove(e, MODES, i, (y) => y !== m.mode && edit(`Pitch guide ${MODE_NAME[y]}`, { mode: y }))}
                onClick={() => x !== m.mode && edit(`Pitch guide ${MODE_NAME[x]}`, { mode: x })}
              >{MODE_NAME[x]}</button>
            ))}
          </span>
          <p className="md-hint" data-testid="pitch-what">{MODE_WHAT[m.mode]}</p>
        </section>
        {m.mode === "pivot" && (
          <section data-guide="pitch-controls">
            {slider("pivotMs", "Use Auto-Dip above", 1, 5, (x) => `${Math.round(x)} ms`, "pitch-pivot", ["Stricter", "More Auto-Wow"])}
            <p className="md-hint">Timing shift is how far a phrase would move if Auto-Wow fixed all of it. 30 ms is within the normal timing spread between ensemble players.</p>
          </section>
        )}
        {m.mode !== "dip" && (
          <section data-guide="pitch-controls">
            {m.mode === "pivot" && <h3>Auto-Wow</h3>}
            {m.mode === "wow" && <p className="md-hint">Plays each phrase a little faster or slower, like tape. Nothing else is processed, so it stays clean.</p>}
            {slider("speed", "Retune speed", 100, 1, () => speedText(speed), "pitch-speed", ["Slow", "Fast"], vibText(speed))}
          </section>
        )}
        {m.mode !== "wow" && (
          <section data-guide="pitch-controls">
            {m.mode === "pivot" && <h3>Auto-Dip</h3>}
            {slider("intensity", "Intensity", 100, 1, (x) => `${Math.round(x)}%`, "pitch-intensity", undefined, loudText(intensity, m.ignoreCents, m.fullCents))}
          </section>
        )}
        <details className="md-pg-fine" data-testid="pitch-fine" data-guide="pitch-fine">
          <summary>Fine tuning</summary>
          {m.mode !== "wow" && (
            <>
              {slider("ignoreCents", "Ignore gaps under", 1, 1, (x) => `${Math.round(x)} ¢`, "pitch-fine")}
              {slider("fullCents", "Full effect from", 1, 5, (x) => `${Math.round(x)} ¢`, "pitch-fine")}
            </>
          )}
          {m.mode !== "dip" && (
            <>
              {slider("maxShiftMs", "Largest timing shift", 1, 5, (x) => `${Math.round(x)} ms`, "pitch-fine")}
              {slider("pauseMs", "Pause that ends a phrase", 1, 25, (x) => `${Math.round(x)} ms`, "pitch-fine")}
              {slider("leaveCents", "Leave alone within", 1, 1, (x) => `${Math.round(x)} ¢`, "pitch-fine")}
              {slider("maxCorrection", "Largest correction", 1, 10, (x) => `${Math.round(x)} ¢`, "pitch-fine")}
            </>
          )}
          <label className="md-pg-chk">
            <input type="checkbox" checked={m.anyOctave} data-testid="pitch-octave" onChange={(e) => edit(e.target.checked ? "Any octave counts as in tune" : "Only the written octave counts", { anyOctave: e.target.checked })} />
            <span>Any octave counts as in tune</span>
          </label>
          <p className="md-hint">Quiet passages, creaky voice and unsteady readings are skipped automatically.</p>
        </details>
        <p className={`md-state-line md-${st}`} role="status" data-testid="pitch-state">{STATE_TEXT[st]}</p>
        <section data-guide="pitch-align">
          <h2>Alignment</h2>
          <div className="md-pg-two">
            <span className="md-pg-field">
              <span className="md-pg-label">Audio starts</span>
              <span className="md-pg-num" data-testid="pitch-audio-at">{(from / rate).toFixed(2)} s</span>
            </span>
            {saved.length > 0 && (
              <label className="md-pg-field">
                <span className="md-pg-label">Melody starts</span>
                <span className="md-pg-num">
                  <input type="number" step={0.01} min={0} key={first} defaultValue={(first / rate).toFixed(2)} data-testid="pitch-melody-at" aria-label="Melody starts in seconds"
                    onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
                    onBlur={(e) => {
                      const sec = parseFloat(e.currentTarget.value);
                      // A refused or empty value shows where the melody starts again.
                      if (!(sec >= 0)) e.currentTarget.value = (first / rate).toFixed(2);
                      onMelodyStart(sec);
                    }} /> s
                </span>
              </label>
            )}
          </div>
          {saved.length > 0 && (
            <button type="button" className="md-wb md-pg-wide" data-testid="pitch-match" title="Slide the melody to where the voice agrees with it most" onClick={onMatch}>Match melody to audio</button>
          )}
          <p className="md-hint">Move the clip itself on the Deck.</p>
        </section>
        <section className="md-pg-sel" aria-live="polite" data-testid="pitch-sel" data-guide="pitch-sel">{selBox}</section>
      </aside>
      <input ref={midiIn} type="file" hidden accept=".mid,.midi,audio/midi,audio/x-midi" aria-label="Open a MIDI file" data-testid="pitch-midi-input"
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (f) p.onImportMelody?.(laneId, f);
        }} />
      {bank && (
        <MelodyBank
          notes={under}
          rate={rate}
          from={from}
          clipName={t.name}
          hasTrims={m.trims.length > 0}
          onClose={() => setBank(false)}
          onRefuse={no}
          onUse={(ns, name) => {
            setBank(false);
            const span = ns.length ? [ns[0]!.start, ns[ns.length - 1]!.start + ns[ns.length - 1]!.length] : [from, to];
            const lo = Math.min(from, span[0]!);
            const hi = Math.max(to, span[1]!);
            const keep = saved.filter((n) => n.start + n.length <= lo || n.start >= hi);
            const all = [...keep, ...ns].sort((a, b) => a.start - b.start);
            const r = match(all, true);
            commit(`Use melody “${name}”`, r.notes, null, `Loaded “${name}” (${ns.length} note${ns.length === 1 ? "" : "s"}). ${r.said}`);
          }}
        />
      )}
    </div>
  );
}

/** A glide's eased fraction at u (0 to 1 along its time). */
function easeY(u: number, g: { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number }): number {
  const bez = (a: number, b: number, s: number) => {
    const w = 1 - s;
    return 3 * w * w * s * a + 3 * w * s * s * b + s * s * s;
  };
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (bez(g.x1, g.x2, mid) < u) lo = mid;
    else hi = mid;
  }
  return bez(g.y1, g.y2, (lo + hi) / 2);
}
