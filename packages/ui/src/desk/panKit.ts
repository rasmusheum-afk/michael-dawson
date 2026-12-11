// What PAN+'s window shares between its parts (after the owner's PAN+ artifact): its value words,
// the weights its readouts use, a canvas that paints when what it shows changes or its size does,
// and a way to apply several edits as one step. Readouts only: nothing here reaches the sound.
import { useCallback, useEffect, useRef } from "react";
import type { Edit, Project } from "@md/project";
import { paintSetup } from "./windows.tsx";

export type Css = (name: string) => string;
export type Painter = (g: CanvasRenderingContext2D, w: number, h: number, v: Css) => void;

/** A canvas painted by `paint` when `deps` change and when the canvas changes size. */
export function useCanvas(paint: Painter, deps: readonly unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(paint);
  latest.current = paint;
  const draw = useCallback(() => {
    const c = ref.current;
    const s = c && c.clientWidth > 0 && c.clientHeight > 0 ? paintSetup(c) : null;
    if (s) latest.current(s.g, s.w, s.h, s.v);
  }, []);
  useEffect(draw, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const c = ref.current;
    if (!c || typeof ResizeObserver === "undefined") return;
    let w = c.clientWidth;
    let h = c.clientHeight;
    const ro = new ResizeObserver(() => {
      if (c.clientWidth === w && c.clientHeight === h) return;
      w = c.clientWidth;
      h = c.clientHeight;
      draw();
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, [draw]);
  return ref;
}

/** Several edits as one step: each applies to what the last made; one that changes nothing is
 *  passed over. Refused only when none changed anything (or one refused for another reason). */
export function chain(p: Project, edits: readonly ((q: Project) => Edit)[]): Edit {
  let q = p;
  let changed = false;
  let last: Edit | null = null;
  for (const e of edits) {
    const r = e(q);
    if (r.ok) {
      q = r.project;
      changed = true;
    } else if (!/already/.test(r.reason)) return r;
    else last = r;
  }
  return changed ? { ok: true, project: q } : (last ?? { ok: false, reason: "PAN+ already is set that way." });
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const wrap180 = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

// The artifact's words for values.
/** A position: Centre, or how far left or right. */
export const posFmt = (v: number) => (Math.abs(v) < 0.03 ? "Centre" : `${Math.round(Math.abs(v) * 100)}% ${v < 0 ? "L" : "R"}`);
/** An angle: Front, Back, or degrees left or right. */
export const angFmt = (v: number) => (Math.abs(v) < 0.5 ? "Front" : Math.abs(Math.abs(v) - 180) < 0.5 ? "Back" : `${Math.round(Math.abs(v))}° ${v < 0 ? "L" : "R"}`);
export const pct = (v: number) => `${Math.round(v * 100)}%`;
/** A signed number with a true minus. */
export const sgn = (v: number, d: number) => `${v > 0.0005 ? "+" : v < -0.0005 ? "−" : ""}${Math.abs(v).toFixed(d)}`;
/** dB in the bridge's words: −∞ at −69 and below. */
export const dB = (v: number) => (v <= -69 ? "−∞" : `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}`);
/** A time in seconds as m:ss.s. */
export const fmtT = (s: number) => {
  const x = Math.max(0, s);
  const m = Math.floor(x / 60);
  return `${m}:${(x - m * 60).toFixed(1).padStart(4, "0")}`;
};
/** A loudness in LUFS with a true minus, as every other readout writes it. */
export const lufs = (v: number) => `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)} LUFS`;
export const lossDb = (rho: number) => 10 * Math.log10(Math.max(1 + rho, 1e-3));

/** The fold's two weights (the artifact's foldW): −1 the left alone, 0 both at −3 dB, 1 the right. */
export function foldW(fold: number): [number, number] {
  const a = ((fold + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
}

/** How much of each bounce a channel plays in Binaural (the artifact's binWeights): a mono
 *  channel its Stereo pan and its render; a stereo one its fold, its Stereo and its render. */
export function binW(stereo: boolean, t: number, blend: { readonly m: number; readonly s: number; readonly b: number }): { m: number; p: number; b: number } {
  if (!stereo) return { m: 0, p: Math.sqrt(1 - t), b: Math.sqrt(t) };
  const n = blend.m + blend.s + blend.b || 1;
  return { m: Math.sqrt(blend.m / n), p: Math.sqrt(blend.s / n), b: Math.sqrt(blend.b / n) };
}

/** The format's name. */
export const FORMAT_NAME = { mono: "Mono", stereo: "Stereo", binaural: "Binaural" } as const;
