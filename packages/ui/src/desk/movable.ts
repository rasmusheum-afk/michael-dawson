// Floating windows (owner's notes, 2026-12-10): one menu at a time, much bigger than before, and
// every one can be moved. The EQ and the Noise editor take at least 75% of the screen; the other
// module windows, the Library and History open large and centred. A window moves by dragging its
// header, or with ⌥⇧ and the arrow keys while it has focus.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";

/** The least share of the screen a large window takes, each way: 0.88 × 0.88 is 77 % of its area,
 *  over the 75 % the owner asked for (owner's notes, 2026-12-10). */
export const BIG_SHARE = 0.88;
/** A large module window is nearly as wide as the screen and reaches its foot (owner's notes,
 *  2026-12-23: the displays and controls inside were too small), up to this width. */
const BIG_MAX_W = 1800;
const SIDE = 12;

export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  /** A fixed height, or null to fit the content (up to `BIG_SHARE` of the screen). */
  readonly h: number | null;
}

const bigWidth = (W: number) => Math.round(Math.max(W * BIG_SHARE, Math.min(W - 2 * SIDE, BIG_MAX_W)));

const vw = () => (typeof window === "undefined" ? 1440 : window.innerWidth);
const vh = () => (typeof window === "undefined" ? 900 : window.innerHeight);

/** The bottom of the top bar: windows open below it, so its buttons and the status line stay in
 *  view (the status line is where a refusal is said). */
export function barBottom(): number {
  const bar = typeof document === "undefined" ? null : document.querySelector(".md-topbar");
  return bar ? Math.round(bar.getBoundingClientRect().bottom) : 48;
}

/** Where a window opens and how big it is: `big` for the EQ and the Noise editor, `large` for the
 *  Compressor (as wide, and as tall as fits below the top bar), `wide` for the Library, `small`
 *  for a window with one or two controls (Utility, Tape, Dither), `send` for the Send window (one
 *  size whatever it holds, so it never moves under the pointer; it scrolls inside), otherwise a large module
 *  window or History. Centred, below the top bar. The EQ and the Noise editor keep at least 75 %
 *  of the screen's area even on a short screen, covering the top bar's lower row only when they
 *  must; the Compressor never covers it, so the status line stays in view. */
export function frameFor(kind: "big" | "large" | "wide" | "module" | "history" | "small" | "send"): Frame {
  const W = vw();
  const H = vh();
  const top = barBottom() + 6;
  if (kind === "large") {
    const w = bigWidth(W);
    const h = Math.round(Math.max(240, H - top - 8));
    return { x: Math.round((W - w) / 2), y: top, w, h };
  }
  if (kind === "big" || kind === "wide") {
    const w = kind === "big" ? bigWidth(W) : Math.round(W * BIG_SHARE);
    const room = H - top - 8;
    const h = kind === "big" ? Math.round(Math.max(H * 0.86, room)) : Math.round(Math.max(240, Math.min(H * 0.8, room)));
    return { x: Math.round((W - w) / 2), y: Math.max(8, Math.min(top, H - h - 8)), w, h };
  }
  if (kind === "send") {
    const w = Math.round(Math.min(W - 16, 620));
    return { x: Math.round((W - w) / 2), y: top, w, h: Math.round(Math.max(240, Math.min(660, H - top - 8))) };
  }
  const [lo, hi, share] = kind === "history" ? [420, 820, 0.56] : kind === "small" ? [480, 640, 0.42] : [560, 1100, 0.64];
  const w = Math.round(Math.min(hi, Math.max(lo, W * share)));
  return { x: Math.round((W - w) / 2), y: top, w, h: null };
}

/** Where a module window opens: beside its strip, so the strip (its tiles, fader and meters, and
 *  on the master the format switch) stays in view while the window is open. It takes the side
 *  with more room, narrowed to fit there down to 560 px; with less room than that it opens
 *  centred. The EQ and the Noise editor always open centred (they take most of the screen). */
export function besideStrip(stripId: string, frame: Frame): Frame {
  const el = typeof document === "undefined" ? null : document.querySelector(`[data-strip="${CSS.escape(stripId)}"]`);
  if (!el) return frame;
  const r = el.getBoundingClientRect();
  const right = vw() - 8 - (r.right + 12);
  const left = r.left - 12 - 8;
  const room = Math.max(right, left);
  if (room < Math.min(560, frame.w)) return frame;
  const w = Math.min(frame.w, room);
  return { ...frame, w, x: Math.round(right >= left ? r.right + 12 : r.left - 12 - w) };
}

/** A window's place, moved by dragging its header (not its buttons or fields) or by ⌥⇧ and the
 *  arrow keys. It never leaves the screen: at least 80 px of it and its whole header stay in view. */
export function useMovable(start: () => { x: number; y: number }) {
  const [pos, setPos] = useState(start);
  const from = useRef<{ dx: number; dy: number; w: number } | null>(null);
  /** The window's width when last measured, for keeping it on screen as the page resizes. */
  const width = useRef(400);
  const keep = (x: number, y: number, w: number) => ({ x: Math.min(vw() - 80, Math.max(80 - w, x)), y: Math.min(vh() - 46, Math.max(0, y)) });
  // A smaller browser window never leaves a window off screen: it comes back within reach.
  useEffect(() => {
    const on = () => setPos((p) => {
      const q = keep(p.x, p.y, width.current);
      return q.x === p.x && q.y === p.y ? p : q;
    });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const header = {
    onPointerDown(e: RPointerEvent<HTMLElement>) {
      if (e.button !== 0 || (e.target as HTMLElement).closest("button, input, select, textarea, a, label")) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const w = e.currentTarget.parentElement?.getBoundingClientRect().width ?? 400;
      width.current = w;
      from.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y, w };
    },
    onPointerMove(e: RPointerEvent<HTMLElement>) {
      const d = from.current;
      if (d) setPos(keep(e.clientX - d.dx, e.clientY - d.dy, d.w));
    },
    onPointerUp() {
      from.current = null;
    },
    onLostPointerCapture() {
      from.current = null;
    },
  };
  /** ⌥⇧ and an arrow move the window 24 px; returns true when it handled the key. In a text or
   *  number field the keys are the field's (they select by word there), and so they are on a
   *  graph whose ⇧ and arrows move a handle with ⌥ finer (marked `data-keys="alt-shift-arrows"`). */
  const moveKey = (e: KeyboardEvent<HTMLElement>): boolean => {
    if (!e.altKey || !e.shiftKey || e.metaKey || e.ctrlKey) return false;
    const step = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[e.key];
    if (!step) return false;
    const t = e.target instanceof Element ? e.target : null;
    if (t?.closest("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, [contenteditable=true], [data-keys~=alt-shift-arrows]")) return false;
    e.preventDefault();
    e.stopPropagation();
    const w = e.currentTarget.getBoundingClientRect().width;
    width.current = w;
    setPos((p) => keep(p.x + step[0]!, p.y + step[1]!, w));
    return true;
  };
  return { pos, setPos, header, moveKey };
}

/** The size of a graph that fills what a big window has left after its rows of controls,
 *  measured again whenever the window changes size. The element is `.md-fill`: it takes the free
 *  space, and the graph inside it is laid over it, so the graph never pushes the window larger. */
export function useFill<T extends HTMLElement>(start: { w: number; h: number }, min: { w: number; h: number }) {
  const ref = useRef<T>(null);
  const [size, setSize] = useState(start);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const w = Math.max(min.w, Math.floor(r.width));
      const h = Math.max(min.h, Math.floor(r.height));
      setSize((q) => (q.w === w && q.h === h ? q : { w, h }));
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return [ref, size] as const;
}
