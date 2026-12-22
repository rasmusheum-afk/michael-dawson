// Bloom's window after the owner's "Loom B: sympathetic resonance" artifact (owner's notes,
// 2026-12-10; docs/spec/modules/bloom.md). Laid out as the artifact: on the left the lanes (the
// waveform, the clip orange and the resonance teal, then Damper, Bias note, Q and Decay time),
// the transport and the strings (an 88-key keyboard, each key a string on or off); on the right
// Blend, Strings and Resonance, the dampers and what it is doing. Lanes: click to add a point,
// drag to move it, right-click to take it off; in the damper lane each click flips the dampers
// down or up; a lane without points uses its knob. There is no Render and no Download: the clip
// renders by itself after a change, and Render on the effects card makes the take. X switches
// Original and Blend; hold B to hear the original, D to hear the resonance only.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from "react";
import { auxNode } from "@md/graph";
import {
  addBloomPoint, BLOOM_LANES, BLOOM_LANE_NAMES, BLOOM_LOOM_DEFAULTS, bloomDecay, bloomNote, bloomQ, chordStrings, chordsIn, chordsOf, clearBloomLanes, dampersAt, moveBloomPoint, refuse, removeBloomPoint, setBloomFollow, setBloomLoom, setBloomStrings, toggleString,
  type BloomLaneId, type BloomLoom, type BloomModule, type BloomPoint, type Edit, type Project,
} from "@md/project";
import type { NoiseAudition } from "./Desk.tsx";
import { Swatch, TYPING } from "./LoomCompBody.tsx";
import { Slider } from "./Slider.tsx";
import { paintSetup, type WinProps } from "./windows.tsx";

/** The lanes' titles, as the artifact's. */
const TITLE: Readonly<Record<BloomLaneId, string>> = { dampers: "Damper (high = resonance stops)", bias: "Bias note", q: "Q", decay: "Decay time" };

/** The artifact's canvas is 392 px high: the waveform lane 114 px, then four lanes 56 px high
 *  every 64 px from 122. Here the canvas fills its column and the lanes keep those proportions. */
function geometry(h: number) {
  const k = h / 392;
  return { k, wave: 114 * k, mid: 57 * k, amp: 50 * k, y: (i: number) => (122 + i * 64) * k, lh: 56 * k, pitch: 64 * k };
}

/** The 88 keys as the artifact lays them out: 52 white across, black ones over their joins. */
const KEYS: readonly { readonly k: number; readonly black: boolean; readonly left: number; readonly width: number; readonly label: string | null }[] = (() => {
  const out: { k: number; black: boolean; left: number; width: number; label: string | null }[] = [];
  const ww = 100 / 52;
  let wi = 0;
  for (let k = 0; k < 88; k++) {
    const pc = (k + 9) % 12;
    const black = [1, 3, 6, 8, 10].includes(pc);
    if (black) out.push({ k, black, left: wi * ww - ww * 0.3, width: ww * 0.6, label: null });
    else {
      out.push({ k, black, left: wi * ww, width: ww, label: pc === 0 ? `C${Math.floor((k + 9) / 12)}` : null });
      wi++;
    }
  }
  return out;
})();

const sg = (v: number, d = 1) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(d);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** A lane's value at a time, as the engine reads it (the artifact's `ev`): its knob without
 *  points; the dampers up before their first point and as their last point said after; the
 *  other lanes holding their first and last points and joining the rest in straight lines. */
export function bloomLaneValue(pts: readonly BloomPoint[], knob: number, damper: boolean, at: number): number {
  if (pts.length === 0) return knob;
  if (damper) return dampersAt(pts, at);
  let i = 0;
  while (i < pts.length - 1 && pts[i + 1]!.at <= at) i++;
  const a = pts[i]!;
  if (at < a.at || i === pts.length - 1) return a.v;
  const b = pts[i + 1]!;
  return a.v + ((b.v - a.v) * (at - a.at)) / (b.at - a.at || 1);
}

/** The knobs as the lanes read them (0 to 1, the dampers 1 when down). */
const knobOf = (s: BloomLoom, id: BloomLaneId) => (id === "dampers" ? (s.dampers ? 1 : 0) : s[id] / 100);

/** Points in time order, keeping the order of points at one time (the artifact's sort). */
const inOrder = (pts: readonly BloomPoint[]) => pts.map((q, i) => ({ q, i })).sort((a, b) => a.q.at - b.q.at || a.i - b.i).map((x) => x.q);

interface Drag {
  readonly lane: BloomLaneId;
  /** The point's index in the lane, or null for a point being added. */
  readonly index: number | null;
  /** Where the click landed (a new damper point flips the dampers from there). */
  readonly clicked: number;
  readonly at: number;
  readonly v: number;
}

export function BloomLoomBody(p: WinProps & { m: BloomModule & { loom: BloomLoom } }) {
  const t = p.track;
  const m = p.m;
  const loom = m.loom;
  const v = p.bloomLoomView?.(t.id, m.id) ?? null;
  const st = v?.stats ?? null;
  const length = v?.length ?? 0;
  const rate = v?.rate ?? 48_000;
  // The lanes' axis: a clip's source samples (a set's timeline samples) from `origin` at the
  // window's left edge; a point can sit anywhere over the host's audio.
  const origin = v?.origin ?? 0;
  const span = { from: origin, to: origin + length };
  const lo = Math.max(0, origin);
  const within = (at: number) => Math.max(lo, Math.min(span.to, Math.round(at)));
  const state = p.renderState(auxNode(t.id));
  const [draft, setDraft] = useState<Partial<BloomLoom> | null>(null);
  const s: BloomLoom = { ...loom, ...draft };
  const edit = (label: string, f: (q: Project) => Edit) => p.onEdit(`${label} · Bloom · ${t.name}`, f);
  const set = (label: string, patch: Partial<BloomLoom>) => edit(label, (q) => setBloomLoom(q, t.id, m.id, patch));

  // The lane picked from the keyboard, and the point picked on it (by time and value, so it is
  // found again after the edit puts the lane back in order).
  const [lane, setLane] = useState(0);
  const [sel, setSel] = useState<{ lane: BloomLaneId; at: number; v: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [focused, setFocused] = useState(false);
  const shownLane = (id: BloomLaneId): readonly BloomPoint[] => {
    const pts = loom.lanes[id];
    const d = drag;
    if (!d || d.lane !== id) return pts;
    if (d.index === null) return inOrder([...pts, { at: d.at as BloomPoint["at"], v: d.v }]);
    return inOrder(pts.map((q, i) => (i === d.index ? { at: d.at as BloomPoint["at"], v: d.v } : q)));
  };
  const selIndex = (id: BloomLaneId) => (sel && sel.lane === id ? loom.lanes[id].findIndex((q) => q.at === sel.at && q.v === sel.v) : -1);

  const canvas = useRef<HTMLCanvasElement>(null);
  const ph = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The lanes, drawn when what they show changes (the artifact's draw): the parts by where they
  // sit and which render they show, so a new view of the same renders draws nothing.
  const gainScale = 10 ** ((s.gainDb - loom.gainDb) / 20);
  const seen = useRef({ ids: new WeakMap<object, number>(), next: 0 });
  const idOf = (o: object | null) => {
    if (!o) return 0;
    let n = seen.current.ids.get(o);
    if (!n) seen.current.ids.set(o, (n = ++seen.current.next));
    return n;
  };
  const partsKey = v ? v.parts.map((x) => `${x.at}:${idOf(x.stats)}`).join(",") : "";
  useEffect(() => {
    const c = canvas.current;
    const ps = c && paintSetup(c);
    if (!ps) return;
    const { g, w, h, v: css } = ps;
    const G = geometry(h);
    g.font = `12px ${css("--md-sans")}`;
    g.textBaseline = "top";
    g.globalAlpha = 0.3;
    g.fillStyle = css("--md-line");
    g.fillRect(0, 0, w, G.wave);
    g.globalAlpha = 1;
    g.fillStyle = css("--md-text-3");
    g.fillText("Waveform", 8, 6);
    if (!v || length <= 0) {
      g.textAlign = "center";
      g.fillText("Bloom draws its clip once the clip has audio.", w / 2, h / 2);
      g.textAlign = "left";
      return;
    }
    const X = (at: number) => ((at - origin) / length) * w;
    const drawn = v.parts.filter((x) => x.stats);
    if (drawn.length) {
      // Lowest and highest per pixel from each part's render columns (`hop` samples each), where
      // the part sits (a set's clips each in their place, the gaps empty).
      const wave = (at: number, part: NonNullable<typeof st>, lo: Float32Array, hi: Float32Array, colour: string, alpha: number, scale: number) => {
        const cols = lo.length;
        g.fillStyle = colour;
        g.globalAlpha = alpha;
        const x1 = Math.min(w, Math.ceil(((at + part.length) / length) * w));
        for (let i = Math.max(0, Math.floor((at / length) * w)); i < x1; i++) {
          const a0 = Math.max(0, Math.floor(((i * length) / w - at) / part.hop));
          const a1 = Math.max(a0 + 1, Math.floor((((i + 1) * length) / w - at) / part.hop));
          if (a0 >= cols) break;
          let mn = 0;
          let mx = 0;
          for (let j = a0; j < Math.min(cols, a1); j++) {
            if (lo[j]! < mn) mn = lo[j]!;
            if (hi[j]! > mx) mx = hi[j]!;
          }
          const a = Math.max(-1, mn * scale);
          const b = Math.min(1, mx * scale);
          g.fillRect(i, G.mid - b * G.amp, 1, Math.max(1, (b - a) * G.amp));
        }
        g.globalAlpha = 1;
      };
      for (const x of drawn) wave(x.at, x.stats!, x.stats!.inLo, x.stats!.inHi, css("--md-orange"), 0.45, 1);
      for (const x of drawn) wave(x.at, x.stats!, x.stats!.wetLo, x.stats!.wetHi, css("--md-teal"), 0.85, gainScale);
    } else {
      g.textAlign = "center";
      g.fillText("Resonating…", w / 2, G.mid - 6);
      g.textAlign = "left";
    }
    BLOOM_LANES.forEach((id, i) => {
      const y0 = G.y(i);
      const L = shownLane(id);
      const Y = (x: number) => y0 + G.lh * (1 - x);
      g.globalAlpha = 0.3;
      g.fillStyle = css("--md-line");
      g.fillRect(0, y0, w, G.lh);
      g.globalAlpha = 1;
      // The lane the keys work on, while the lanes have the focus: a bar at its left edge and a
      // ▸ before its title (the playhead can cover the bar).
      const keyed = focused && i === lane;
      if (keyed) {
        g.fillStyle = css("--md-text");
        g.fillRect(0, y0, 3, G.lh);
      }
      g.strokeStyle = css("--md-pink");
      g.lineWidth = 2;
      g.beginPath();
      if (!L.length) {
        g.setLineDash([5, 5]);
        g.moveTo(0, Y(knobOf(s, id)));
        g.lineTo(w, Y(knobOf(s, id)));
      } else if (id === "dampers") {
        let was = 0;
        g.moveTo(0, Y(0));
        for (const q of L) {
          g.lineTo(X(q.at), Y(was));
          g.lineTo(X(q.at), Y(q.v));
          was = q.v;
        }
        g.lineTo(w, Y(was));
      } else {
        g.moveTo(0, Y(L[0]!.v));
        for (const q of L) g.lineTo(X(q.at), Y(q.v));
        g.lineTo(w, Y(L[L.length - 1]!.v));
      }
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = css("--md-teal");
      const picked = drag ? null : sel && sel.lane === id ? sel : null;
      for (const q of L) {
        g.beginPath();
        g.arc(X(q.at), Y(q.v), 5, 0, Math.PI * 2);
        g.fill();
        // The picked point wears a ring, so it reads without colour.
        if (picked && q.at === picked.at && q.v === picked.v) {
          g.strokeStyle = css("--md-text");
          g.lineWidth = 2;
          g.beginPath();
          g.arc(X(q.at), Y(q.v), 8, 0, Math.PI * 2);
          g.stroke();
        }
      }
      // The title last, on a plum backdrop (a 75 % tint), so a curve or knob line never runs
      // through its words on a short lane.
      const title = `${keyed ? "▸ " : ""}${TITLE[id]}${L.length ? " (automated)" : " (knob)"}`;
      const tw = g.measureText(title).width;
      g.globalAlpha = 0.75;
      g.fillStyle = css("--md-bg");
      g.fillRect(4, y0 + 2, tw + 8, 16);
      g.globalAlpha = 1;
      g.fillStyle = keyed ? css("--md-text") : css("--md-text-3");
      g.fillText(title, 8, y0 + 4);
    });
  }, [partsKey, length, origin, size.w, size.h, loom, draft, drag, sel, lane, focused]); // eslint-disable-line react-hooks/exhaustive-deps

  // The playhead, moved without redrawing the lanes.
  const pos = v ? p.playhead - v.at : 0;
  useEffect(() => {
    const e = ph.current;
    if (!e) return;
    const f = length > 0 ? pos / length : -1;
    e.style.display = !v || f < 0 || f > 1 ? "none" : "block";
    e.style.left = `${f * 100}%`;
  });

  /** The lane and point under the pointer (the artifact's lanePt). */
  const lanePt = (px: number, py: number, w: number, h: number) => {
    const G = geometry(h);
    const li = Math.floor((py - G.y(0) + 4 * G.k) / G.pitch);
    if (li < 0 || li > 3 || py > G.y(li) + G.lh + 4 * G.k) return null;
    const id = BLOOM_LANES[li]!;
    const pts = loom.lanes[id];
    const Y = (x: number) => G.y(li) + G.lh * (1 - x);
    const near = pts.findIndex((q) => Math.abs(((q.at - origin) / length) * w - px) < 9 && Math.abs(Y(q.v) - py) < 12);
    return { id, li, near, at: within(origin + (px / w) * length), v: clamp01(1 - (py - G.y(li)) / G.lh) };
  };
  const seekTo = (at: number) => v && p.onSeek?.(v.at + Math.max(0, Math.min(length, Math.round(at))));
  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!v || length <= 0 || e.button !== 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    e.currentTarget.focus();
    // The waveform lane seeks (the artifact's: above the first lane).
    if (py < geometry(r.height).wave + 2 * geometry(r.height).k) {
      seekTo((px / r.width) * length);
      return;
    }
    const q = lanePt(px, py, r.width, r.height);
    if (!q) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setLane(q.li);
    const pts = loom.lanes[q.id];
    const d: Drag = q.near >= 0
      ? { lane: q.id, index: q.near, clicked: pts[q.near]!.at, at: pts[q.near]!.at, v: pts[q.near]!.v }
      : { lane: q.id, index: null, clicked: q.at, at: q.at, v: q.id === "dampers" ? (dampersAt(pts, q.at) > 0.5 ? 0 : 1) : q.v };
    dragRef.current = d;
    setDrag(d);
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const r = e.currentTarget.getBoundingClientRect();
    const G = geometry(r.height);
    const li = BLOOM_LANES.indexOf(d.lane);
    const at = within(origin + ((e.clientX - r.left) / r.width) * length);
    const nv = d.lane === "dampers" ? d.v : clamp01(1 - (e.clientY - r.top - G.y(li)) / G.lh);
    const next = { ...d, at, v: nv };
    dragRef.current = next;
    setDrag(next);
  };
  const up = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!d) return;
    // A click, not a drag, also places the playhead (owner's notes, 2026-12-21).
    if (d.at === d.clicked) seekTo(d.at - origin);
    const name = BLOOM_LANE_NAMES[d.lane];
    if (d.index === null) {
      edit(`Add ${name} point`, (q) => addBloomPoint(q, t.id, m.id, d.lane, d.at, d.v, span, d.clicked));
      setSel({ lane: d.lane, at: d.at, v: d.v });
      return;
    }
    const old = loom.lanes[d.lane][d.index];
    if (old && (old.at !== d.at || old.v !== d.v)) edit(`Move ${name} point`, (q) => moveBloomPoint(q, t.id, m.id, d.lane, d.index!, d.at, d.v, span));
    setSel({ lane: d.lane, at: d.at, v: d.v });
  };
  const menu = (e: RMouseEvent<HTMLCanvasElement>) => {
    if (!v || length <= 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    const q = lanePt(e.clientX - r.left, e.clientY - r.top, r.width, r.height);
    if (!q) return;
    e.preventDefault();
    if (q.near >= 0) {
      edit(`Remove ${BLOOM_LANE_NAMES[q.id]} point`, (x) => removeBloomPoint(x, t.id, m.id, q.id, q.near));
      setSel(null);
    }
  };
  // The lanes from the keys: ↑ ↓ pick a lane, ← → (Home, End) pick a point on it, ⇧← → move it
  // in time and ⇧↑ ↓ change its value (⌥ finer), Return adds a point at the playhead, Delete
  // takes the picked one off.
  const laneKeys = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (!v || length <= 0 || e.metaKey || e.ctrlKey) return;
    const id = BLOOM_LANES[lane]!;
    const name = BLOOM_LANE_NAMES[id];
    const pts = loom.lanes[id];
    const i = selIndex(id);
    const pick = (j: number) => {
      const q = pts[j];
      if (q) setSel({ lane: id, at: q.at, v: q.v });
    };
    const arrow = e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown";
    if (arrow && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      setLane(Math.max(0, Math.min(3, lane + (e.key === "ArrowDown" ? 1 : -1))));
      setSel(null);
    } else if (arrow && !e.shiftKey) {
      if (pts.length) pick(i < 0 ? (e.key === "ArrowRight" ? 0 : pts.length - 1) : Math.max(0, Math.min(pts.length - 1, i + (e.key === "ArrowRight" ? 1 : -1))));
    } else if (e.key === "Home" || e.key === "End") {
      if (pts.length) pick(e.key === "Home" ? 0 : pts.length - 1);
    } else if (arrow && e.shiftKey) {
      const q = pts[i];
      if (!q) {
        edit(`Move ${name} point`, () => refuse("Pick a point first: ← → step through the lane's points."));
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const step = Math.max(1, Math.round(length * (e.altKey ? 0.001 : 0.01))) * (e.key === "ArrowRight" ? 1 : -1);
        const at = within(q.at + step);
        if (at !== q.at) {
          edit(`Move ${name} point`, (x) => moveBloomPoint(x, t.id, m.id, id, i, at, q.v, span));
          setSel({ lane: id, at, v: q.v });
        }
      } else if (id === "dampers") {
        edit(`Move ${name} point`, () => refuse("A damper point is down or up: ⇧← → move it in time."));
      } else {
        const nv = clamp01(Math.round((q.v + (e.altKey ? 0.01 : 0.05) * (e.key === "ArrowUp" ? 1 : -1)) * 1000) / 1000);
        if (nv !== q.v) {
          edit(`Move ${name} point`, (x) => moveBloomPoint(x, t.id, m.id, id, i, q.at, nv, span));
          setSel({ lane: id, at: q.at, v: nv });
        }
      }
    } else if (e.key === "Enter") {
      const at = within(origin + pos);
      const value = id === "dampers" ? (dampersAt(pts, at) > 0.5 ? 0 : 1) : Math.round(bloomLaneValue(pts, knobOf(loom, id), false, at) * 1000) / 1000;
      edit(`Add ${name} point`, (x) => addBloomPoint(x, t.id, m.id, id, at, value, span));
      setSel({ lane: id, at, v: value });
    } else if ((e.key === "Delete" || e.key === "Backspace") && i >= 0) {
      edit(`Remove ${name} point`, (x) => removeBloomPoint(x, t.id, m.id, id, i));
      setSel(null);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // What playback hears (the artifact's Playback source): Original (the clip with its effects
  // off), Blend (as rendered) or Resonance only. X switches Original and Blend; B (the original)
  // and D (the resonance only) are held, and letting go goes back to what was chosen.
  const audition: NoiseAudition["mode"] = p.noiseAudition && p.noiseAudition.host === t.id && p.noiseAudition.module === m.id ? p.noiseAudition.mode : "processed";
  const latched = useRef<NoiseAudition["mode"]>(audition === "original" || audition === "resonance" ? audition : "processed");
  const held = useRef<"KeyB" | "KeyD" | null>(null);
  const hear = (mode: NoiseAudition["mode"]) => p.onNoiseAudition?.(t.id, m.id, mode);
  const choose = (mode: NoiseAudition["mode"]) => {
    latched.current = mode;
    if (!held.current) hear(mode);
  };
  const release = () => {
    if (!held.current) return;
    held.current = null;
    hear(latched.current);
  };
  const keys = (e: globalThis.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if ((e.target as HTMLElement).closest(TYPING)) return;
    if (e.code === "KeyX" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) choose(latched.current === "original" ? "processed" : "original");
    } else if (e.code === "KeyB" || e.code === "KeyD") {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      held.current = e.code;
      hear(e.code === "KeyB" ? "original" : "resonance");
    }
  };
  const live = useRef({ keys, release });
  live.current = { keys, release };
  // The keys reach the window wherever its focus is; a hold ends when its key comes up anywhere,
  // or when the page loses the focus.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = root.current?.closest<HTMLElement>('[role="dialog"]') ?? root.current;
    if (!box) return;
    const kd = (e: globalThis.KeyboardEvent) => live.current.keys(e);
    const ku = (e: globalThis.KeyboardEvent) => {
      if (e.code !== held.current) return;
      e.stopPropagation();
      live.current.release();
    };
    const lost = () => live.current.release();
    const hidden = () => document.hidden && lost();
    box.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku, true);
    window.addEventListener("blur", lost);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      box.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku, true);
      window.removeEventListener("blur", lost);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);

  // The strings: one key a string; ← → move along them (⇧ an octave), Return switches (Space only plays).
  const [focusKey, setFocusKey] = useState(39);
  const kb = useRef<HTMLDivElement>(null);
  // Follow chords (owner's list, 2026-12-20): the keys show the chord at the playhead and are
  // set by the chord lane, not by a click.
  const follow = loom.follow === true;
  const chordHere = follow ? chordsIn(p.project, p.playhead, p.playhead + 1)[0] ?? null : null;
  const chordName = follow ? (chordsOf(p.project).find((b) => b.start <= p.playhead && b.start + b.length > p.playhead)?.symbol ?? null) : null;
  const shown = follow ? (chordHere ? chordStrings(chordHere) : "0".repeat(88)) : loom.strings;
  const noChords = follow && chordsOf(p.project).length === 0;
  const onCount = [...shown].filter((x) => x === "1").length;
  const strings = (label: string, next: string) => next !== loom.strings && edit(label, (q) => setBloomStrings(q, t.id, m.id, next));
  const keyNav = (e: KeyboardEvent<HTMLButtonElement>, k: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    let to = d ? k + d * (e.shiftKey ? 12 : 1) : e.key === "Home" ? 0 : e.key === "End" ? 87 : null;
    if (to === null || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    to = Math.max(0, Math.min(87, to));
    setFocusKey(to);
    kb.current?.querySelector<HTMLButtonElement>(`[data-k="${to}"]`)?.focus();
  };

  /** One of the side column's rows: its name and value, then the slider (the artifact's). */
  const row = (o: { key: keyof BloomLoom; label: string; name?: string; value: number; lo: number; hi: number; step: number; fine: number; neutral: number; text: (x: number) => string; testId: string; scale?: number }) => (
    <div className="md-loom-row" key={o.key}>
      <div className="md-loom-rl" aria-hidden="true"><span>{o.label}</span><output data-testid={`${o.testId}-out`}>{o.text(o.value)}</output></div>
      <Slider
        className="md-hbar md-loom-sl"
        label={o.name ?? o.label}
        testId={o.testId}
        value={o.value}
        min={o.lo}
        max={o.hi}
        step={o.step}
        fine={o.fine}
        neutral={o.neutral}
        text={o.text}
        onPreview={(x) => setDraft(x === null ? null : { [o.key]: x / (o.scale ?? 1) })}
        onCommit={(x) => set(o.name ?? o.label, { [o.key]: x / (o.scale ?? 1) })}
      >
        <i />
      </Slider>
    </div>
  );
  const D = BLOOM_LOOM_DEFAULTS;
  const tailS = v ? v.tail / rate : 0;
  const status = audition === "original"
    ? `Playing the clip as it was, with its effects off, until you ${held.current === "KeyB" ? "let go" : "choose Blend"}.`
    : audition === "resonance"
      ? `Playing only the resonance, at its gain${held.current === "KeyD" ? ", until you let go" : ""}.`
      : state === "hatched"
        ? "Waiting to resonate: the clip renders 250 ms after the last change."
        : state === "progress" || state === "outlined" || !st
          ? "Resonating…"
          : st.resonators === 0
            ? "No string is on, so nothing resonates: turn on at least one string."
            : `Done: ${st.resonators} resonators. The ring runs ${tailS.toFixed(2)} s past the clip; compare Original, Blend and Resonance only.`;
  const secs = Math.max(0, Math.min(length, pos)) / rate;

  return (
    <div className="md-loom md-bloom-loom" ref={root} data-testid="bloom" data-guide="bloom">
      <section className="md-loom-main">
        <div className="md-loom-top">
          <span data-guide="bloom-about">Sympathetic resonance: undamped strings that bloom around what you play.</span>
          <span className="md-loom-legend" role="group" aria-label="Legend: the clip in orange, the resonance in teal" data-guide="bloom-lanes">
            <span><Swatch colour="var(--md-orange)" wide />Input</span>
            <span><Swatch colour="var(--md-teal)" wide />Resonance</span>
          </span>
        </div>
        <div className="md-loom-cvw">
          <canvas
            ref={canvas}
            tabIndex={v ? 0 : -1}
            role={v ? "application" : "img"}
            aria-roledescription={v ? "automation lanes" : undefined}
            data-testid="bloom-lanes"
            data-guide="bloom-lanes"
            aria-label={v
              ? `Waveform and automation lanes. ${BLOOM_LANES.map((id) => `${BLOOM_LANE_NAMES[id]}: ${loom.lanes[id].length ? `${loom.lanes[id].length} point${loom.lanes[id].length === 1 ? "" : "s"}` : "the knob"}`).join("; ")}. Keys: ↑ ↓ pick a lane, now ${BLOOM_LANE_NAMES[BLOOM_LANES[lane]!]}; ← → pick a point; ⇧ with the arrows moves it; Return adds a point at the playhead; Delete takes it off. Click the waveform to seek.`
              : "Bloom's lanes: the clip has no audio yet."}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={() => {
              dragRef.current = null;
              setDrag(null);
            }}
            onContextMenu={menu}
            onKeyDown={laneKeys}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
          <div ref={ph} className="md-loom-ph" />
        </div>
        <div className="md-loom-tr">
          <button className="md-wb md-pill" data-testid="bloom-play" onClick={() => p.onTogglePlay?.()}>{p.playing ? "Stop" : "Play"}</button>
          <span className="md-loom-ab" role="radiogroup" aria-label="Playback source" data-guide="bloom-ab">
            {(["original", "processed", "resonance"] as const).map((k, i, all) => (
              <button
                key={k}
                role="radio"
                aria-checked={audition === k}
                tabIndex={audition === k ? 0 : -1}
                data-testid={`bloom-hear-${k}`}
                title={k === "original" ? "The clip as it was (X switches, hold B)" : k === "processed" ? "The clip and its resonance blended, as rendered (X switches)" : "Only the resonance, at its gain (hold D)"}
                onClick={() => choose(k)}
                onKeyDown={(e) => {
                  const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                  if (!d) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const j = (i + d + all.length) % all.length;
                  choose(all[j]!);
                  (e.currentTarget.parentElement?.children[j] as HTMLElement | undefined)?.focus();
                }}
              >
                {k === "original" ? "Original" : k === "processed" ? "Blend" : "Resonance only"}
              </button>
            ))}
          </span>
          <span className="md-loom-time" data-testid="bloom-time" data-guide="bloom-time" aria-label={`Playhead ${clock(secs)} of the clip's ${clock(length / rate)}`}>{clock(secs)} / {clock(length / rate)}</span>
          <p className="md-loom-hint" data-testid="bloom-hint" data-guide="bloom-lanes">Automation: click a lane to add a point, drag to move it, right-click a point to delete it. In the damper lane each click flips the dampers down or up. Without points, the knob value is used. X switches Original and Blend; hold B for the original, D for the resonance only. ? shows every key.</p>
        </div>
        <h3 className="md-bloom-h">{follow ? "Strings (following the chord lane)" : "Strings (click a key to toggle it)"}</h3>
        <div className="md-bloom-kbt" data-guide="bloom-strings">
          <button className="md-wb md-pill" data-testid="bloom-follow" data-guide="bloom-follow" aria-pressed={follow} onClick={() => edit(follow ? "Follow chords off" : "Follow chords", (q) => setBloomFollow(q, t.id, m.id, !follow))} title="Follow chords: the strings are the chord lane's notes, changing with each chord. Notes two chords share ring on; the others are damped; where the lane is empty every string is damped.">{follow ? "✓ Follow chords" : "Follow chords"}</button>
          <button className="md-wb md-pill" data-testid="bloom-all" disabled={follow} onClick={() => strings("All strings", "1".repeat(88))}>All</button>
          <button className="md-wb md-pill" data-testid="bloom-none" disabled={follow} onClick={() => strings("No strings", "0".repeat(88))}>None</button>
          <button className="md-wb md-pill" data-testid="bloom-invert" disabled={follow} onClick={() => strings("Invert strings", [...loom.strings].map((x) => (x === "1" ? "0" : "1")).join(""))}>Invert</button>
          <button className="md-wb md-pill" data-testid="bloom-clear" onClick={() => { edit("Clear automation", (q) => clearBloomLanes(q, t.id, m.id)); setSel(null); }}>Clear automation</button>
          <span data-testid="bloom-count">{follow ? (noChords ? "The chord lane is empty: every string is damped. Type chords in the chord lane, or turn Follow chords off." : chordName ? `${chordName} at the playhead: ${onCount} strings` : "No chord at the playhead: every string damped") : `${onCount} of 88 strings active`}</span>
        </div>
        <div className="md-bloom-kb" ref={kb} role="toolbar" aria-orientation="horizontal" aria-label="Strings, A0 to C8: ← → move, ⇧ an octave, Return switches one" data-testid="bloom-keys" data-guide="bloom-strings">
          {KEYS.map((x) => {
            const on = shown[x.k] === "1";
            return (
              <button
                key={x.k}
                type="button"
                data-k={x.k}
                className={x.black ? "md-bloom-bk" : "md-bloom-wk"}
                style={{ left: `${x.left}%`, width: `${x.width}%` }}
                aria-pressed={on}
                aria-label={`String ${bloomNote(x.k)}`}
                title={bloomNote(x.k)}
                tabIndex={x.k === focusKey ? 0 : -1}
                onFocus={() => setFocusKey(x.k)}
                onKeyDown={(e) => keyNav(e, x.k)}
                aria-disabled={follow}
                onClick={() => (follow ? edit("Follow chords", () => refuse("Follow chords sets the strings from the chord lane. Turn it off to choose strings by hand. Nothing changed.")) : strings(`String ${bloomNote(x.k)} ${on ? "off" : "on"}`, toggleString(loom.strings, x.k)))}
              >
                {x.label}
              </button>
            );
          })}
        </div>
      </section>
      <aside className="md-loom-side" data-guide="bloom-controls">
        <div role="group" aria-label="Blend" data-guide="bloom-blend">
          <h3>Blend</h3>
          {row({ key: "wet", label: "Wet/dry", value: Math.round(s.wet * 100), lo: 0, hi: 100, step: 1, fine: 1, neutral: D.wet * 100, text: (x) => `${x} %`, testId: "bloom-wet", scale: 100 })}
          {row({ key: "gainDb", label: "Gain", value: s.gainDb, lo: -24, hi: 30, step: 0.5, fine: 0.5, neutral: D.gainDb, text: (x) => `${sg(x)} dB`, testId: "bloom-gain" })}
        </div>
        <div role="group" aria-label="Strings" data-guide="bloom-harmonics">
          <h3>Strings</h3>
          {row({ key: "harmonics", label: "Harmonics per string", value: s.harmonics, lo: 1, hi: 16, step: 1, fine: 1, neutral: D.harmonics, text: (x) => String(x), testId: "bloom-harmonics" })}
        </div>
        <div role="group" aria-label="Resonance" data-guide="bloom-resonance">
          <h3>Resonance (each one can be automated)</h3>
          {row({ key: "bias", label: "Bias note", value: s.bias, lo: 0, hi: 100, step: 1, fine: 1, neutral: D.bias, text: (x) => bloomNote(Math.round((x / 100) * 87)), testId: "bloom-bias" })}
          {row({ key: "q", label: "Q: narrow is specific, wide spreads", name: "Q", value: s.q, lo: 0, hi: 100, step: 1, fine: 1, neutral: D.q, text: (x) => `Q ${bloomQ(x / 100).toFixed(1)}`, testId: "bloom-q" })}
          {row({ key: "decay", label: "Decay time", value: s.decay, lo: 0, hi: 100, step: 1, fine: 1, neutral: D.decay, text: (x) => `${bloomDecay(x / 100).toFixed(2)} s`, testId: "bloom-decay" })}
          <div className="md-loom-chk" data-guide="bloom-dampers">
            <label>
              <input type="checkbox" data-testid="bloom-dampers" checked={loom.dampers} onChange={(e) => set(e.currentTarget.checked ? "Dampers down" : "Dampers up", { dampers: e.currentTarget.checked })} />
              Dampers down
            </label>
          </div>
        </div>
        <p className={`md-loom-msg md-state-line md-${state}`} role="status" aria-live="polite" data-testid="bloom-state" data-guide="bloom-status">{status}</p>
      </aside>
    </div>
  );
}
