// What the lanes above the Deck's channels share (owner's notes, 2026-12-10): their props, their
// colours (read from the CSS variables on every redraw), the y axis of a curve lane, and a canvas
// that redraws only when what it shows changed.
import { useEffect, useRef, type RefObject } from "react";
import type { Edit, Project } from "@md/project";
import { LANE_COLOUR, type DeckView, type LaneKind, type LaneRow } from "../geometry.ts";

/** The grid's typed starting values (owner's notes, 2026-12-10: "The user may set the initial
 *  conditions"): the tempo, the time signature, the key and the swing. */
export type GridEdit = { readonly bpm?: number; readonly meter?: { readonly beats: number; readonly unit: number }; readonly key?: string | null; readonly swing?: number; readonly barOne?: boolean };

export interface LaneBodyProps {
  readonly project: Project;
  readonly view: DeckView;
  readonly row: LaneRow;
  readonly width: number;
  /** Record one named step. Returns a refusal reason, or null. The app's session says a refusal
   *  itself and returns null, so a lane tests an edit with `act` before it speaks of a success. */
  onEdit(label: string, edit: (p: Project) => Edit): string | null;
  onView(next: DeckView): void;
  onSay(text: string, refusal?: boolean): void;
  /** What the hint line under the timeline says while the pointer is over the lane. */
  onHint(text: string | null): void;
  /** A drag's preview for the whole Deck (the grid moves with it), or null when it ends. */
  onDraft(p: Project | null): void;
}

/** A lane's colour, read from its CSS variable. */
export function laneColour(el: Element, kind: LaneKind): string {
  return getComputedStyle(el).getPropertyValue(LANE_COLOUR[kind]).trim() || "#F0A45A";
}

/** Round numbers for a curve lane's axis: about `n` steps of 1, 2 or 5 times a power of ten. */
export function niceTicks(lo: number, hi: number, n: number): number[] {
  const span = hi - lo;
  if (!(span > 0) || !Number.isFinite(span)) return [];
  const raw = span / Math.max(1, n);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}

/** A canvas the size of its lane at the device pixel ratio, painted again only when one of `deps`
 *  changed. The painter gets the context with the transform set, the width and the height. */
export function useLaneCanvas(width: number, height: number, paint: (g: CanvasRenderingContext2D, el: HTMLCanvasElement) => void, deps: readonly unknown[]): RefObject<HTMLCanvasElement | null> {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    paint(g, c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height, ...deps]);
  return ref;
}

/** Take an edit as one named step and say how it went: a refusal in its own words, changing
 *  nothing, or else the step's name (said by the session), or `said` in its place. True when the
 *  step was taken. The edit is tried on the project first, so a refusal is never followed by
 *  words of success. */
export function act(props: Pick<LaneBodyProps, "project" | "onEdit" | "onSay">, label: string, edit: (p: Project) => Edit, said?: string): boolean {
  const trial = edit(props.project);
  if (!trial.ok) {
    props.onSay(trial.reason, true);
    return false;
  }
  const why = props.onEdit(label, edit);
  if (why) {
    props.onSay(why, true);
    return false;
  }
  if (said) props.onSay(said);
  return true;
}

/** Give the focus to a lane's name in the left column, so the keys stay with the lane (after its
 *  last node goes, say) and never fall through to the clips. */
export function focusLaneName(id: string): void {
  document.querySelector<HTMLElement>(`[data-testid="lane-${id}"]`)?.focus();
}

/** Where the pointer is inside an element. */
export function localXY(e: { clientX: number; clientY: number; currentTarget: Element }): { x: number; y: number } {
  const r = e.currentTarget.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

/** "12.34 s", for screen-reader names. */
export const secs = (t: number, rate: number): string => `${(t / rate).toFixed(2)} s`;
