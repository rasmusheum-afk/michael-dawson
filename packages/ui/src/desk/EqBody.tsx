// The channel EQ's window (draft pp. 42–47, revised by the owner in the design chat pp. 109–110):
// add a point, drag it; everything else only for the selected point. A point acts on both sides
// alike, or as a strictly complementary pair (Mid against Side, Left against Right); it can be
// dynamic; a region of the frequency axis can be given more room; and the Sweep moves a narrow
// cut along the frequencies so you hear what it would remove before any point is set.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import {
  EQ_MAX_BANDS, EQ_MAX_DB, EQ_MAX_HZ, EQ_MIN_HZ, EQ_RANGE_DB, EQ_THRESHOLD, SWEEP_DEFAULT, SWEEP_DEPTH, SWEEP_WIDTH, countText, newBandKind, newBandQ, qOfOctaves, setEqBands,
  type BandKind, type EqBand, type EqModule, type EqPlace, type EqSweep,
} from "@md/project";
import type { WinProps } from "./windows.tsx";
import type { EqSpectrum } from "./Desk.tsx";
import { AutoGainControl, NumberField, paintSetup } from "./windows.tsx";
import { rove } from "./BloomBody.tsx";
import { bandDb, fmtDb, wheelFactor } from "./taper.ts";
import { frameFor, useFill } from "./movable.ts";

const KINDS: readonly [BandKind, string][] = [["peaking", "Bell"], ["lowshelf", "Low shelf"], ["highshelf", "High shelf"], ["highpass", "High-pass"], ["lowpass", "Low-pass"]];

/** The Graph EQ demo's eight regions and their edges. */
const REGIONS = ["Sub", "Bass", "Low-mid", "Mid", "Upper-mid", "Presence", "Brilliance", "Air"] as const;
const EDGES = [EQ_MIN_HZ, 60, 250, 500, 2_000, 4_000, 6_000, 12_000, EQ_MAX_HZ] as const;
/** The share of the width a region with extra room takes (the demo's "about 60 %"). */
const ROOM = 0.6;

const PLACES: readonly EqPlace[] = ["stereo", "mid", "side", "left", "right"];
/** The graph's dB ranges (the demo's ±6 to ±36). */
const RANGES = [6, 12, 18, 36] as const;
/** Each region's colour in the strip under the graph, low to high, as the demo's. */
const REGION_COLOUR = ["--md-red", "--md-orange", "--md-amber", "--md-green", "--md-teal", "--md-blue", "--md-purple", "--md-pink"] as const;
const NOTE = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"] as const;

/** A frequency's nearest note, such as "D♯7". */
export function noteOf(f: number): string {
  const m = Math.round(69 + 12 * Math.log2(f / 440));
  return `${NOTE[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

/** How far a row stands out from the third of an octave around it, in dB (its own row and the
 *  next on each side left out of the surroundings). */
function prominence(s: EqSpectrum, row: number): number {
  const n = s.db.length;
  const per = n / Math.log2(s.fmax / s.fmin);
  const half = Math.max(3, Math.round(per / 3));
  let sum = 0;
  let k = 0;
  for (let r = row - half; r <= row + half; r++) {
    if (r < 0 || r >= n || Math.abs(r - row) <= 1) continue;
    sum += s.db[r]!;
    k++;
  }
  return k ? s.db[row]! - sum / k : 0;
}

const rowOf = (s: EqSpectrum, f: number) => Math.min(s.db.length - 1, Math.max(0, Math.floor((Math.log(f / s.fmin) / Math.log(s.fmax / s.fmin)) * s.db.length)));
const freqOf = (s: EqSpectrum, row: number) => s.fmin * (s.fmax / s.fmin) ** ((row + 0.5) / s.db.length);

/** The resonances the Sweep's ‹ Peak and Peak › step to: rows louder than both neighbours, within
 *  40 dB of the loudest row, that stand out by 3 dB or more from their surroundings, low to high. */
export function peaksOf(s: EqSpectrum): { freq: number; db: number }[] {
  const out: { freq: number; db: number }[] = [];
  let top = -Infinity;
  for (const d of s.db) top = Math.max(top, d);
  for (let r = 1; r < s.db.length - 1; r++) {
    if (s.db[r]! < s.db[r - 1]! || s.db[r]! < s.db[r + 1]! || s.db[r]! < top - 40) continue;
    const d = prominence(s, r);
    if (d >= 3) out.push({ freq: freqOf(s, r), db: d });
  }
  return out;
}

/** The Sweep's reading: "2.5 kHz D♯7 · stands out by +10.2 dB from its surroundings". */
function standsOut(s: EqSpectrum, f: number): string {
  const r = rowOf(s, f);
  let best = r;
  for (let k = r - 1; k <= r + 1; k++) if (k >= 0 && k < s.db.length && s.db[k]! > s.db[best]!) best = k;
  const d = prominence(s, best);
  return `${fmtHz(f)} ${noteOf(f)} · ${d >= 1 ? `stands out by ${fmtDb(d)} dB from its surroundings` : "nothing stands out here"}`;
}
const LETTER: Record<EqPlace, string> = { stereo: "", mid: "M", side: "S", left: "L", right: "R" };
const PARTNER: Record<EqPlace, EqPlace> = { stereo: "stereo", mid: "side", side: "mid", left: "right", right: "left" };
const VIEW_NAMES: Record<EqPlace, string> = { stereo: "All", mid: "Mid", side: "Side", left: "Left", right: "Right" };

const hasGain = (b: Pick<EqBand, "kind">) => b.kind === "peaking" || b.kind === "lowshelf" || b.kind === "highshelf";
const placeOf = (b: EqBand): EqPlace => b.place ?? "stereo";
const fmtHz = (f: number) => (f < 1000 ? `${Math.round(f)} Hz` : `${(f / 1000).toFixed(f >= 10_000 ? 1 : 2)} kHz`);

/** Where each point acts, in words: for the menu and for screen readers. */
function placeName(b: EqBand, pl: EqPlace = placeOf(b)): string {
  if (pl === "stereo") return "Stereo";
  const n = VIEW_NAMES[pl];
  return hasGain(b) ? `${n}, ${VIEW_NAMES[PARTNER[pl]]} opposite` : `${n} only`;
}

/** The gain a point gives one image of the sound (its own, its partner's, or none). */
function bandOn(b: EqBand, image: EqPlace): number | null {
  const pl = placeOf(b);
  if (pl === "stereo" || pl === image) return 1;
  if (hasGain(b) && PARTNER[pl] === image) return -1;
  return null;
}

export function EqBody(p: WinProps & { m: EqModule; index: number }) {
  const t = p.track;
  const rate = p.project.rate;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [draft, setDraft] = useState<readonly EqBand[] | null>(null);
  const [view, setView] = useState<EqPlace>("stereo");
  const [room, setRoom] = useState<number | null>(null);
  const [idle, setIdle] = useState<Partial<EqSweep>>({});
  const drag = useRef<{ i: number; sign: 1 | -1; fx: number; gy: number; x0: number; y0: number; moved: boolean } | null>(null);
  const wheelTimer = useRef(0);
  const bands = draft ?? p.m.bands;
  // The Graph EQ demo's large graph, filling what the window leaves after its rows of controls:
  // the EQ's window takes most of the screen (owner's notes, 2026-12-10), on a strip, a clip or a set.
  const [fill, size] = useFill<HTMLDivElement>({ w: frameFor("big").w - 26, h: 300 }, { w: 420, h: 200 });
  const W = size.w;
  const H = size.h;
  /** The graph's dB range (view only, like the demo's ±6 to ±36): never part of the recipe. */
  // The view opens at ±18 dB, the artifact's default (points may now reach ±24).
  const [range, setRange] = useState<number>(18);
  const spectrum = p.aux || p.host ? null : p.eqSpectrum?.(t.id) ?? null;

  // The frequency axis: log, with one region given ROOM of the width when asked (chat p. 110).
  const span = (k: number) => Math.log(EDGES[k + 1]! / EDGES[k]!);
  const total = Math.log(EQ_MAX_HZ / EQ_MIN_HZ);
  const widthOf = (k: number) => (room === null ? span(k) / total : k === room ? ROOM : ((1 - ROOM) * span(k)) / (total - span(room)));
  const lx = (f: number) => {
    const g = Math.min(EQ_MAX_HZ, Math.max(EQ_MIN_HZ, f));
    let x = 0;
    for (let k = 0; k < REGIONS.length; k++) {
      if (g <= EDGES[k + 1]!) return (x + (widthOf(k) * Math.log(g / EDGES[k]!)) / span(k)) * W;
      x += widthOf(k);
    }
    return W;
  };
  const fx = (px: number) => {
    let x = 0;
    const u = Math.min(1, Math.max(0, px / W));
    for (let k = 0; k < REGIONS.length; k++) {
      const w = widthOf(k);
      if (u <= x + w || k === REGIONS.length - 1) return EDGES[k]! * Math.exp(((u - x) / w) * span(k));
      x += w;
    }
    return EQ_MAX_HZ;
  };
  const gy = (db: number) => H / 2 - (db / range) * (H / 2 - 8);
  const yg = (y: number) => ((H / 2 - y) / (H / 2 - 8)) * range;
  const images: EqPlace[] = (() => {
    const out: EqPlace[] = [];
    if (bands.some((b) => b.place === "mid" || b.place === "side")) out.push("mid", "side");
    if (bands.some((b) => b.place === "left" || b.place === "right")) out.push("left", "right");
    return out.length ? out : ["stereo"];
  })();
  const curve = (image: EqPlace, f: number) => bands.reduce((s, b) => {
    if (!b.on) return s;
    const sign = image === "stereo" ? (placeOf(b) === "stereo" ? 1 : null) : bandOn(b, image);
    return sign === null ? s : s + bandDb({ ...b, gainDb: b.gainDb * sign }, f, rate);
  }, 0);
  const sweep = p.eqSweep && p.eqSweep.strip === t.id && p.eqSweep.module === p.m.id ? p.eqSweep : null;
  const canSweep = !!p.onEqSweep && !p.host;
  const dotY = (b: EqBand, sign: 1 | -1) => Math.min(H - 6, Math.max(6, hasGain(b) ? gy(b.gainDb * sign) : gy(0)));
  const peaks = spectrum ? peaksOf(spectrum) : [];
  const label = (b: EqBand) => `${KINDS.find((k) => k[0] === b.kind)?.[1]} at ${fmtHz(b.freq)}${hasGain(b) ? `, ${fmtDb(b.gainDb)} dB` : ""}, Q ${b.q.toFixed(2)}${placeOf(b) === "stereo" ? "" : `, ${placeName(b)}`}${b.dynamic ? `, dynamic: ${b.dynamic.dir} than ${b.dynamic.thresholdDb} dB moves ${fmtDb(b.dynamic.rangeDb)} dB` : ""}`;

  useEffect(() => {
    const c = canvas.current;
    const s = c && paintSetup(c);
    if (!s) return;
    const { g, v } = s;
    // The song's spectrum before the EQ, in grey behind everything (the demo): its loudest row
    // sits a little above 0 dB on the graph and 60 dB below it at the bottom.
    if (spectrum) {
      const n = spectrum.db.length;
      let top = -Infinity;
      for (const d of spectrum.db) top = Math.max(top, d);
      const y0 = gy(range * 0.55);
      g.beginPath();
      g.moveTo(0, H);
      for (let row = 0; row < n; row++) {
        const f = spectrum.fmin * (spectrum.fmax / spectrum.fmin) ** ((row + 0.5) / n);
        g.lineTo(lx(f), Math.min(H, y0 + ((top - spectrum.db[row]!) / 60) * (H - y0)));
      }
      g.lineTo(W, H);
      g.closePath();
      g.fillStyle = v("--md-text-3");
      g.globalAlpha = 0.24;
      g.fill();
      g.globalAlpha = 1;
    }
    g.strokeStyle = v("--md-line");
    g.lineWidth = 1;
    for (const f of [20, 30, 40, 50, 60, 70, 80, 90, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 20000]) {
      g.globalAlpha = [20, 100, 1000, 10000].includes(f) ? 1 : 0.45;
      g.beginPath();
      g.moveTo(Math.round(lx(f)) + 0.5, 0);
      g.lineTo(Math.round(lx(f)) + 0.5, H);
      g.stroke();
    }
    const step = range <= 6 ? 2 : range <= 12 ? 4 : range <= 18 ? 6 : 12;
    for (let d = -range; d <= range; d += step) {
      g.globalAlpha = d === 0 ? 1 : 0.6;
      g.beginPath();
      g.moveTo(0, Math.round(gy(d)) + 0.5);
      g.lineTo(W, Math.round(gy(d)) + 0.5);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.fillStyle = v("--md-text-3");
    g.font = `10px ${v("--md-mono")}`;
    for (let d = -range + step; d < range; d += step) g.fillText(d > 0 ? `+${d}` : String(d), 4, gy(d) - 3);
    let lastX = -99;
    for (const [f, l] of [[20, "20"], [30, "30"], [50, "50"], [70, "70"], [100, "100"], [200, "200"], [300, "300"], [500, "500"], [700, "700"], [1000, "1k"], [2000, "2k"], [3000, "3k"], [5000, "5k"], [7000, "7k"], [10000, "10k"], [20000, "20k"]] as const) {
      const x = lx(f);
      const tw = g.measureText(l).width;
      if (x - tw / 2 < lastX + 6 || x + tw / 2 > W) continue;
      g.fillText(l, Math.max(2, x - tw / 2), H - 4);
      lastX = x + tw / 2;
    }
    if (room !== null) {
      // The region with room is named along the top, so the squeeze never reads as a scale.
      g.fillStyle = v("--md-blue");
      g.globalAlpha = 0.08;
      g.fillRect(lx(EDGES[room]!), 0, lx(EDGES[room + 1]!) - lx(EDGES[room]!), H);
      g.globalAlpha = 1;
      g.fillStyle = v("--md-text-2");
      g.fillText(`${REGIONS[room]} · more room`, lx(EDGES[room]!) + 4, 12);
    }
    if (sweep) {
      // The sweep: its band, and the cut it stands for (dotted, never part of the curve).
      const a = lx(sweep.freq * 2 ** (-sweep.widthOct / 2));
      const b = lx(sweep.freq * 2 ** (sweep.widthOct / 2));
      g.fillStyle = v("--md-blue");
      g.globalAlpha = 0.14;
      g.fillRect(a, 0, Math.max(b - a, 4), H);
      g.globalAlpha = 1;
      g.strokeStyle = v("--md-blue");
      g.setLineDash([2, 3]);
      g.beginPath();
      const cut = { kind: "peaking" as const, freq: sweep.freq, q: qOfOctaves(sweep.widthOct), gainDb: -sweep.depthDb };
      for (let x = 0; x <= W; x += 2) {
        const y = gy(Math.max(-EQ_MAX_DB, bandDb(cut, fx(x), rate)));
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = v("--md-blue");
      const txt = `Sweep ${fmtHz(sweep.freq)}`;
      const tw = g.measureText(txt).width;
      const sx = lx(sweep.freq) + 4 + tw > W - 4 ? lx(sweep.freq) - 4 - tw : lx(sweep.freq) + 4;
      g.fillText(txt, Math.max(2, sx), H - 16);
    }
    if (sel !== null && bands[sel]) {
      const b = bands[sel]!;
      g.fillStyle = v("--md-blue");
      g.globalAlpha = 0.18;
      g.beginPath();
      g.moveTo(0, gy(0));
      for (let x = 0; x <= W; x += 2) g.lineTo(x, gy(Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, bandDb(b, fx(x), rate)))));
      g.lineTo(W, gy(0));
      g.fill();
      g.globalAlpha = 1;
    }
    // One curve per image the points shape: solid for Mid and Left, dashed for Side and Right,
    // each named at its right end, so colour is never the only cue.
    const DASH: Record<EqPlace, number[]> = { stereo: [], mid: [], side: [6, 4], left: [12, 3], right: [2, 3] };
    const ends: { im: EqPlace; y: number; colour: string }[] = [];
    for (const im of images) {
      if (p.m.bypass) g.strokeStyle = v("--md-text-3");
      else if (im === "stereo") {
        // The demo's curve runs through the regions' colours, low to high.
        const grad = g.createLinearGradient(0, 0, W, 0);
        ["--md-red", "--md-orange", "--md-amber", "--md-green", "--md-teal", "--md-blue", "--md-purple"].forEach((c, k, all) => grad.addColorStop(k / (all.length - 1), v(c)));
        g.strokeStyle = grad;
      } else g.strokeStyle = im === "left" || im === "right" ? v("--md-teal") : v("--md-orange");
      g.lineWidth = 2;
      g.setLineDash(p.m.bypass ? [4, 4] : DASH[im]);
      g.beginPath();
      let last = 0;
      for (let x = 0; x <= W; x += 2) {
        const y = gy(Math.max(-EQ_MAX_DB - 2, Math.min(EQ_MAX_DB + 2, curve(im, fx(x)))));
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
        last = y;
      }
      g.stroke();
      g.setLineDash([]);
      if (im !== "stereo") ends.push({ im, y: Math.min(H - 14, Math.max(10, last - 4)), colour: typeof g.strokeStyle === "string" ? g.strokeStyle : v("--md-orange") });
    }
    // The names at the right end, stacked at least 11 px apart so none hides another.
    ends.sort((a, b) => a.y - b.y);
    for (let k = 1; k < ends.length; k++) ends[k]!.y = Math.max(ends[k]!.y, ends[k - 1]!.y + 11);
    const shift = Math.max(0, (ends[ends.length - 1]?.y ?? 0) - (H - 4));
    g.font = `600 10px ${v("--md-mono")}`;
    for (const e of ends) {
      g.fillStyle = e.colour;
      g.fillText(VIEW_NAMES[e.im], W - 38, e.y - shift);
    }
    bands.forEach((b, i) => {
      const pl = placeOf(b);
      const pair = pl !== "stereo" && hasGain(b);
      for (const sign of pair ? ([1, -1] as const) : ([1] as const)) {
        const y = dotY(b, sign);
        const lead = sign === 1;
        g.beginPath();
        g.arc(lx(b.freq), y, i === sel ? 7 : 5.5, 0, Math.PI * 2);
        g.fillStyle = !lead ? v("--md-bg") : b.on ? v("--md-text") : v("--md-surface-3");
        g.fill();
        g.strokeStyle = i === sel ? v("--md-blue") : lead ? v("--md-bg") : v("--md-text-2");
        g.lineWidth = 2;
        g.stroke();
        g.fillStyle = lead ? v("--md-bg") : v("--md-text-2");
        g.font = `600 8px ${v("--md-mono")}`;
        g.fillText(String(i + 1), lx(b.freq) - 2.5, y + 3);
        const letter = LETTER[lead ? pl : PARTNER[pl]];
        if (letter) {
          g.fillStyle = v("--md-text-2");
          g.fillText(letter, lx(b.freq) + 8, y + 3);
        }
        if (b.dynamic && lead) {
          // A dynamic point carries a ring and an arrow toward where it moves.
          g.strokeStyle = v("--md-amber");
          g.lineWidth = 1.5;
          g.beginPath();
          g.arc(lx(b.freq), y, 10, 0, Math.PI * 2);
          g.stroke();
          const to = gy(b.gainDb + b.dynamic.rangeDb);
          g.setLineDash([2, 2]);
          g.beginPath();
          g.moveTo(lx(b.freq), y);
          g.lineTo(lx(b.freq), to);
          g.stroke();
          g.setLineDash([]);
        }
      }
    });
  });

  const commit = (next: readonly EqBand[], what: string) => p.onEdit(`EQ ${what} · ${t.name}`, (q) => setEqBands(q, t.id, p.m.id, next));
  /** The point under the pointer, and whether its lead dot (1) or its partner (−1) was hit. */
  const hit = (x: number, y: number): { i: number; sign: 1 | -1 } | null => {
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i]!;
      if (Math.hypot(lx(b.freq) - x, dotY(b, 1) - y) < 9) return { i, sign: 1 };
      if (placeOf(b) !== "stereo" && hasGain(b) && Math.hypot(lx(b.freq) - x, dotY(b, -1) - y) < 9) return { i, sign: -1 };
    }
    return null;
  };
  const at = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H] as const;
  };
  const clampBand = (b: EqBand): EqBand => ({ ...b, freq: Math.min(EQ_MAX_HZ, Math.max(EQ_MIN_HZ, b.freq)), gainDb: Math.round(Math.min(EQ_MAX_DB, Math.max(-EQ_MAX_DB, b.gainDb)) * 10) / 10 });

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e);
    const h = hit(x, y);
    e.currentTarget.focus();
    if (!h) return setSel(null);
    setSel(h.i);
    if (e.altKey) {
      commit(bands.filter((_, k) => k !== h.i), "remove point");
      setSel(null);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const b = bands[h.i]!;
    drag.current = { i: h.i, sign: h.sign, fx: lx(b.freq), gy: gy(b.gainDb * h.sign), x0: x, y0: y, moved: false };
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = at(e);
    const k = e.altKey ? 0.2 : 1;
    const b = bands[d.i]!;
    const next = bands.slice();
    // Either dot of a pair moves both: the partner mirrors the gain.
    next[d.i] = clampBand({ ...b, freq: Math.round(fx(d.fx + (x - d.x0) * k)), gainDb: yg(d.gy + (y - d.y0) * k) * d.sign });
    d.moved = true;
    setDraft(next);
    const r = setEqBands(p.project, t.id, p.m.id, next);
    if (r.ok) p.onPreview(r.project);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    p.onPreview(null);
    if (d?.moved && draft) commit(draft, "point");
    setDraft(null);
  };
  const dbl = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e);
    if (hit(x, y)) return;
    if (bands.length >= EQ_MAX_BANDS) return p.onEdit("EQ add point", () => ({ ok: false, reason: `An EQ holds at most ${EQ_MAX_BANDS} points.` }));
    // The view decides what a new point becomes (chat p. 109): All a stereo point, Mid, Side,
    // Left or Right a pair whose dot under the pointer is that image. Below 100 Hz it is a low
    // shelf, above 5 kHz a high shelf, between them a bell (owner's notes, 2026-12-10).
    const freq = Math.round(fx(x));
    const kind = newBandKind(freq);
    const nb: EqBand = clampBand({ kind, freq, q: newBandQ(kind), gainDb: yg(y), on: true, ...(view === "stereo" ? {} : { place: view }) });
    commit([...bands, nb], view === "stereo" ? "add point" : `add ${VIEW_NAMES[view]} pair`);
    setSel(bands.length);
  };
  // The width a wheel gesture has reached, unrounded, so a trackpad's small steps add up.
  const wheelQ = useRef<{ i: number; q: number } | null>(null);
  const wheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e);
    const h = hit(x, y);
    if (!h) return;
    const next = bands.slice();
    const b = next[h.i]!;
    const from = wheelQ.current?.i === h.i ? wheelQ.current.q : b.q;
    const q = Math.min(18, Math.max(0.1, from * wheelFactor(e, e.shiftKey)));
    wheelQ.current = { i: h.i, q };
    next[h.i] = { ...b, q: Math.round(q * 100) / 100 };
    setSel(h.i);
    setDraft(next);
    const r = setEqBands(p.project, t.id, p.m.id, next);
    if (r.ok) p.onPreview(r.project);
    window.clearTimeout(wheelTimer.current);
    wheelTimer.current = window.setTimeout(() => {
      wheelQ.current = null;
      p.onPreview(null);
      commit(next, "width");
      setDraft(null);
    }, 400);
  };
  // While the EQ is open the number keys pick its points (owner's notes, 2026-12-10): 1 the first,
  // 2 the second, and so on, wherever the focus is, except while typing in a field. Closed, the
  // keys are the Deck's set tiers again.
  const pick = useRef<(n: number) => void>(() => undefined);
  pick.current = (n) => {
    if (n > bands.length) {
      p.onEdit(`EQ point ${n}`, () => ({ ok: false, reason: bands.length ? `This EQ has ${countText(bands.length, "point", "points")}: there is no point ${n}.` : "This EQ has no points yet: double-click the graph to add one." }));
      return;
    }
    setSel(n - 1);
    canvas.current?.focus();
  };
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const d = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
      if (!d) return;
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest("input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=true]")) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) pick.current(Number(d[1]) || 10);
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);
  // The wheel over a point changes its width and nothing else: the window never scrolls under it
  // (owner's notes, 2026-12-10). React's wheel listener is passive, so this one is the browser's own.
  const overPoint = useRef<(e: WheelEvent) => boolean>(() => false);
  overPoint.current = (e) => {
    const [x, y] = at(e);
    return hit(x, y) !== null;
  };
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const on = (e: WheelEvent) => {
      if (overPoint.current(e)) e.preventDefault();
    };
    c.addEventListener("wheel", on, { passive: false });
    return () => c.removeEventListener("wheel", on);
  }, []);
  const keys = (e: KeyboardEvent<HTMLCanvasElement>) => {
    // From the keyboard alone: Enter adds a point at 1 kHz, 0 dB (as the New points row says);
    // Page Down and Page Up pick the next and previous point.
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      if (bands.length >= EQ_MAX_BANDS) return p.onEdit("EQ add point", () => ({ ok: false, reason: `An EQ holds at most ${EQ_MAX_BANDS} points.` }));
      commit([...bands, { kind: "peaking", freq: 1_000, q: 1, gainDb: 0, on: true, ...(view === "stereo" ? {} : { place: view }) }], view === "stereo" ? "add point" : `add ${VIEW_NAMES[view]} pair`);
      setSel(bands.length);
      return;
    }
    if ((e.key === "PageDown" || e.key === "PageUp") && bands.length) {
      e.preventDefault();
      e.stopPropagation();
      const k = sel === null ? (e.key === "PageDown" ? 0 : bands.length - 1) : (sel + (e.key === "PageDown" ? 1 : bands.length - 1)) % bands.length;
      setSel(k);
      return;
    }
    if (sel === null || !bands[sel]) return;
    const b = bands[sel]!;
    let nb: EqBand | null = null;
    const fine = e.altKey ? 0.2 : 1;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      commit(bands.filter((_, k) => k !== sel), "remove point");
      setSel(null);
      return;
    }
    if (e.key === "ArrowUp") nb = { ...b, gainDb: b.gainDb + 0.5 * fine };
    if (e.key === "ArrowDown") nb = { ...b, gainDb: b.gainDb - 0.5 * fine };
    if (e.key === "ArrowRight") nb = { ...b, freq: Math.round(b.freq * 2 ** (fine / 12)) };
    if (e.key === "ArrowLeft") nb = { ...b, freq: Math.round(b.freq / 2 ** (fine / 12)) };
    if (!nb) return;
    e.preventDefault();
    e.stopPropagation();
    const next = bands.slice();
    next[sel] = clampBand(nb);
    commit(next, "point");
  };

  const b = sel !== null ? bands[sel] : undefined;
  const set = (patch: Partial<EqBand>, what = "point") => {
    if (sel === null || !b) return;
    const next = bands.slice();
    const nb: EqBand = { ...b, ...patch };
    // Stereo and static are the absence of a place and of dynamics, so files stay small.
    const { place, dynamic, ...rest } = nb;
    next[sel] = { ...rest, ...(place && place !== "stereo" ? { place } : {}), ...(dynamic && hasGain(nb) ? { dynamic } : {}) };
    commit(next, what);
  };

  // A dynamic point's live reading ("now −x dB"), read from its chain while the window is open.
  const [moved, setMoved] = useState(0);
  useEffect(() => {
    if (!b?.dynamic || !p.eqMoved || sel === null) return;
    const i = sel;
    const id = window.setInterval(() => setMoved(p.eqMoved!(t.id, p.m.id, i)), 100);
    return () => window.clearInterval(id);
  }, [b?.dynamic, sel, t.id, p.m.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The sweep ends when its window closes (the latest sweep and handler, read at closing).
  const latest = useRef({ sweep, end: p.onEqSweep });
  latest.current = { sweep, end: p.onEqSweep };
  useEffect(() => () => {
    if (latest.current.sweep) latest.current.end?.(null);
  }, []);

  // Settings change a sweep that is on; while it is off they are kept for the next one.
  const sw: EqSweep = sweep ?? { strip: t.id, module: p.m.id, ...SWEEP_DEFAULT, mode: "difference", ...idle };
  const setSweep = (patch: Partial<EqSweep>) => (sweep ? p.onEqSweep?.({ ...sw, ...patch }) : setIdle((q) => ({ ...q, ...patch })));
  const sweepPos = (f: number) => Math.round((1000 * Math.log(f / 20)) / Math.log(1000));
  const sweepF = (v: number) => Math.round(20 * 1000 ** (v / 1000));

  return (
    <div className="md-eqbody">
      <div className="md-row" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
        <span className="md-hint">New points</span>
        <span role="radiogroup" aria-label="What a new point becomes" data-guide="eq-view" style={{ display: "inline-flex", gap: 4 }}>
          {PLACES.map((v, i, all) => (
            <button key={v} role="radio" aria-checked={view === v} tabIndex={view === v ? 0 : -1} className="md-wb" data-testid={`eq-view-${v}`}
              title={v === "stereo" ? "A new point acts on both sides alike" : `A new point is a ${VIEW_NAMES[v]} point with ${VIEW_NAMES[PARTNER[v]]} opposite`}
              onKeyDown={(e) => rove(e, all, i, setView)} onClick={() => setView(v)}>{VIEW_NAMES[v]}</button>
          ))}
        </span>
        <span role="radiogroup" aria-label="Graph range" data-guide="eq-range" style={{ display: "inline-flex", gap: 2, marginLeft: "auto" }}>
          {RANGES.map((r, i, all) => (
            <button key={r} role="radio" aria-checked={range === r} tabIndex={range === r ? 0 : -1} className="md-wb" data-testid={`eq-range-${r}`}
              onKeyDown={(e) => rove(e, all, i, setRange)} onClick={() => setRange(r)}>±{r}</button>
          ))}
        </span>
        <AutoGainControl {...p} />
        <label>Room for{" "}
          <select data-testid="eq-room" data-guide="eq-room" value={room === null ? "" : String(room)} onChange={(e) => setRoom(e.target.value === "" ? null : Number(e.target.value))}>
            <option value="">Equal for all</option>
            {REGIONS.map((r, k) => <option key={r} value={k}>{r} · {fmtHz(EDGES[k]!)} to {fmtHz(EDGES[k + 1]!)}</option>)}
          </select>
        </label>
      </div>
      <div ref={fill} className="md-fill">
      <canvas
        ref={canvas}
        className="md-graph"
        style={{ width: W, height: H }}
        tabIndex={0}
        role="img"
        data-testid="eq-graph"
        aria-label={`EQ graph${room === null ? "" : `, ${REGIONS[room]} given more room`}. ${bands.length === 0 ? "No points." : bands.map((x, i) => `Point ${i + 1}: ${label(x)}${x.on ? "" : " (off)"}`).join(". ")}${sweep ? `. Sweep at ${fmtHz(sweep.freq)}.` : ""}`}
        data-guide="eq-graph"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onDoubleClick={dbl}
        onWheel={wheel}
        onKeyDown={keys}
      />
      </div>
      <div className="md-eq-regions" role="group" aria-label="Room for a region: click one to give it more room" data-guide="eq-room" style={{ width: W }}>
        {REGIONS.map((r, k) => (
          <button key={r} className="md-eq-region" data-testid={`eq-region-${k}`} aria-pressed={room === k}
            title={`${r}, ${fmtHz(EDGES[k]!)} to ${fmtHz(EDGES[k + 1]!)}: ${room === k ? "back to equal room" : "give it more room"}`}
            style={{ width: widthOf(k) * W, ["--rc" as string]: `var(${REGION_COLOUR[k]})` }}
            onClick={() => setRoom(room === k ? null : k)}>{widthOf(k) * W > 46 ? r : r.slice(0, 4)}</button>
        ))}
      </div>
      <div className="md-eq-lower">
      <div className="md-panel">
        {!b ? (
          <span className="md-hint" aria-live="polite">{bands.length === 0 ? `Double-click the graph, or press Return on it, to add a point${view === "stereo" ? "" : ` (a ${VIEW_NAMES[view]} pair)`}.` : "Drag a point to move it, scroll over it to change its width. Either dot of a pair moves both."}</span>
        ) : (
          <>
            <label>Shape <select value={b.kind} onChange={(e) => set({ kind: e.target.value as BandKind, ...(hasGain({ kind: e.target.value as BandKind }) ? {} : { dynamic: null }) })}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <NumberField label="Frequency" unit="Hz" value={b.freq} min={EQ_MIN_HZ} max={EQ_MAX_HZ} onCommit={(v) => set({ freq: Math.round(v) })} />
            <NumberField label="Gain" unit="dB" value={b.gainDb} min={-EQ_MAX_DB} max={EQ_MAX_DB} onCommit={(v) => set({ gainDb: v })} />
            <NumberField label="Q" unit="" value={b.q} min={0.1} max={18} onCommit={(v) => set({ q: v })} />
            <label>Acts on <select data-testid="eq-place" style={{ width: 160 }} value={placeOf(b)} onChange={(e) => set({ place: e.target.value as EqPlace }, "placement")}>{PLACES.map((pl) => <option key={pl} value={pl}>{placeName(b, pl)}</option>)}</select></label>
            <button className="md-wb" aria-pressed={b.on} onClick={() => set({ on: !b.on })}>{b.on ? "Point on" : "Point off"}</button>
            {hasGain(b) && (
              <button className="md-wb" data-testid="eq-dynamic" aria-pressed={!!b.dynamic} title="A dynamic point moves only while its band asks for it"
                onClick={() => set({ dynamic: b.dynamic ? null : { dir: "louder", thresholdDb: -40, rangeDb: -4 } }, b.dynamic ? "static point" : "dynamic point")}>Dynamic</button>
            )}
            {b.dynamic && (
              <span style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }} data-guide="eq-dynamic">
                <label>Moves while its band is <select data-testid="eq-dyn-dir" style={{ width: 84 }} value={b.dynamic.dir} onChange={(e) => set({ dynamic: { ...b.dynamic!, dir: e.target.value as "louder" | "quieter" } }, "dynamic point")}><option value="louder">louder</option><option value="quieter">quieter</option></select></label>
                <NumberField label="Threshold" unit="dB" value={b.dynamic.thresholdDb} min={EQ_THRESHOLD[0]} max={EQ_THRESHOLD[1]} onCommit={(v) => set({ dynamic: { ...b.dynamic!, thresholdDb: v } }, "dynamic point")} />
                <NumberField label="Range" unit="dB" value={b.dynamic.rangeDb} min={-EQ_RANGE_DB} max={EQ_RANGE_DB} onCommit={(v) => set({ dynamic: { ...b.dynamic!, rangeDb: v } }, "dynamic point")} />
                <output data-testid="eq-dyn-now" aria-live="off">now {fmtDb(moved)} dB</output>
              </span>
            )}
          </>
        )}
      </div>
      {canSweep && (
        <section className="md-panel" aria-label="Sweep" data-guide="eq-sweep" style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 6 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <b>Sweep</b>
            <button className="md-wb" data-testid="eq-sweep" aria-pressed={!!sweep} onClick={() => p.onEqSweep!(sweep ? null : sw)}>Listen to the sweep</button>
            <span role="radiogroup" aria-label="What the sweep plays" style={{ display: "inline-flex", gap: 4 }}>
              {(["difference", "cut"] as const).map((mode, i, all) => (
                <button key={mode} role="radio" aria-checked={sw.mode === mode} tabIndex={sw.mode === mode ? 0 : -1} className="md-wb" data-testid={`eq-sweep-${mode}`}
                  onKeyDown={(e) => rove(e, all, i, (x) => sweep && setSweep({ mode: x }))} onClick={() => sweep && setSweep({ mode })} disabled={!sweep}>{mode === "difference" ? "The difference" : "With the cut"}</button>
              ))}
            </span>
          </div>
          {spectrum && (
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <button className="md-wb" data-testid="eq-peak-prev" disabled={!sweep || !peaks.some((k) => k.freq < sw.freq * 0.995)} title="The nearest resonance below" onClick={() => { const k = [...peaks].reverse().find((x) => x.freq < sw.freq * 0.995); if (k) setSweep({ freq: Math.round(k.freq) }); }}>‹ Peak</button>
              <button className="md-wb" data-testid="eq-peak-next" disabled={!sweep || !peaks.some((k) => k.freq > sw.freq * 1.005)} title="The nearest resonance above" onClick={() => { const k = peaks.find((x) => x.freq > sw.freq * 1.005); if (k) setSweep({ freq: Math.round(k.freq) }); }}>Peak ›</button>
              <output data-testid="eq-sweep-reading" aria-live="polite" className="md-hint">{standsOut(spectrum, sw.freq)}</output>
            </div>
          )}
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ minWidth: 70 }}>{fmtHz(sw.freq)}</span>
            <input type="range" min={0} max={1000} step={1} value={sweepPos(sw.freq)} data-testid="eq-sweep-freq" style={{ flex: 1 }}
              aria-label="Sweep frequency" aria-valuetext={fmtHz(sw.freq)} disabled={!sweep}
              onChange={(e) => setSweep({ freq: sweepF(Number(e.target.value)) })} />
          </label>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <NumberField label="Width" unit="oct" value={sw.widthOct} min={SWEEP_WIDTH[0]} max={SWEEP_WIDTH[1]} onCommit={(v) => setSweep({ widthOct: v })} />
            <NumberField label="Depth" unit="dB" value={sw.depthDb} min={SWEEP_DEPTH[0]} max={SWEEP_DEPTH[1]} onCommit={(v) => setSweep({ depthDb: v })} />
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button className="md-wb" data-testid="eq-sweep-static" disabled={!sweep} onClick={() => p.onEqSweepCommit?.("static")}>Make it a static cut</button>
            <button className="md-wb" data-testid="eq-sweep-dynamic" disabled={!sweep} onClick={() => p.onEqSweepCommit?.("dynamic")}>Make it a dynamic cut</button>
          </div>
          <span className="md-hint">Nothing is added to the EQ until you make it a cut; the point gets exactly the width and depth you heard.</span>
        </section>
      )}
      </div>
    </div>
  );
}
