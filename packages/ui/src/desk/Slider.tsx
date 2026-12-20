// One slider for the Desk: a fader (vertical) or a pan or gain bar (horizontal). Dragging
// previews and the release commits one step; ⌥ fine-tunes (CLAUDE.md, interface rules). Arrow
// keys step and commit each press; Home goes to the neutral value.
//
// A Desk fader adds the Desk artifact's gestures (`fader`): a press off the cap jumps there, ⌥-click
// and a double-click go to the neutral value, a drag near neutral sticks to it unless ⌘ or ⌥, the
// wheel nudges, Page Up and Page Down take big steps, and ← → are left to the Desk, where they
// select strips. A click that jumps waits a moment before it becomes a step, so a double-click is
// one step; a run of wheel turns is one step once the wheel rests.
import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";

/** The Desk fader's gestures (the Desk artifact). */
export interface FaderGestures {
  /** A drag within this far of the neutral value sticks to it, unless ⌘ or ⌥ is held. */
  readonly magnet: number;
  /** One wheel notch (⌥: the slider's fine step). */
  readonly wheel: number;
  /** Page Up and Page Down. */
  readonly page: number;
  /** The nearest enclosing element, by selector, that takes the wheel (the fader block); the
   *  slider itself when left out. */
  readonly wheelArea?: string;
}

/** The Desk faders' gestures after the Desk artifact: a 0.4 dB magnet at 0 dB, the wheel's 0.5 dB
 *  notch, 6 dB pages, and the wheel taken anywhere on the fader block. */
export const DESK_FADER: FaderGestures = { magnet: 0.4, wheel: 0.5, page: 6, wheelArea: ".md-fx" };

export interface SliderProps {
  readonly label: string;
  /** The Guide entry key (data-guide). */
  readonly guide?: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  /** Value to position (0 to 1) and back; linear when left out. */
  readonly toPos?: (v: number) => number;
  readonly fromPos?: (p: number) => number;
  readonly step: number;
  readonly fine: number;
  readonly neutral: number;
  readonly vertical?: boolean;
  readonly text: (v: number) => string;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly children?: ReactNode;
  /** The test hook (data-testid). */
  readonly testId?: string;
  /** Resting: it shows its value but takes no change, and `why` says why (its title). */
  readonly disabled?: boolean;
  readonly why?: string;
  /** What this one control does, in a sentence: read out after its name and shown by H. */
  readonly tip?: string;
  /** Called when a resting slider is pressed or its keys are used, to say why it takes no change. */
  readonly onRefuse?: () => void;
  /** The Desk fader's gestures; left out, the slider has none of them. */
  readonly fader?: FaderGestures;
  onPreview(v: number | null): void;
  onCommit(v: number): void;
}

/** How long a click that jumped waits for a second click, and how long the wheel rests before its
 *  turns become one step, in milliseconds. */
const CLICK_WAIT = 300;
const WHEEL_REST = 400;
/** A press that moves less than this, in pixels, is a click. */
const CLICK_SLOP = 3;
/** Wheel pixels per notch, for wheels and trackpads that send small deltas. */
const NOTCH_PX = 50;

/** A slider with a change shown but not yet a step. */
interface Waiting {
  el(): HTMLElement | null;
  /** Where its own wheel works (the fader block): a wheel there goes on with the run. */
  area(): HTMLElement | null;
  flush(): number | null;
}

/** Every slider with a change still waiting. Another action makes them steps first, so the steps
 *  come in the order the gestures were made (a press elsewhere, a key, a wheel on another fader). */
const waiting = new Set<Waiting>();

/** A press outside a waiting slider makes its change a step before the press acts. */
function onAnyPress(e: PointerEvent): void {
  const t = e.target instanceof Node ? e.target : null;
  for (const w of [...waiting]) {
    const el = w.el();
    if (!t || !el || !el.contains(t)) w.flush();
  }
}

/** So does a wheel outside its fader block (an EQ point's width, another fader's run). */
function onAnyWheel(e: WheelEvent): void {
  const t = e.target instanceof Node ? e.target : null;
  for (const w of [...waiting]) {
    const area = w.area();
    if (!t || !area || !area.contains(t)) w.flush();
  }
}

const WHEEL_OPTS: AddEventListenerOptions = { capture: true, passive: true };

function track(w: Waiting): void {
  if (waiting.size === 0) {
    document.addEventListener("pointerdown", onAnyPress, true);
    document.addEventListener("wheel", onAnyWheel, WHEEL_OPTS);
  }
  waiting.add(w);
}

function untrack(w: Waiting): void {
  if (!waiting.delete(w)) return;
  if (waiting.size === 0) {
    document.removeEventListener("pointerdown", onAnyPress, true);
    document.removeEventListener("wheel", onAnyWheel, WHEEL_OPTS);
  }
}

function settleOthers(keep: Waiting | null): void {
  for (const w of [...waiting]) if (w !== keep) w.flush();
}

/** Make every waiting fader change (a click that jumped, a run of wheel turns) its step now.
 *  Call it before acting on a key, so ⌘Z, 0 or ↑ find the fader where it shows. */
export function settleFaders(): void {
  settleOthers(null);
}

interface Drag {
  readonly start: number;
  readonly x0: number;
  readonly y0: number;
  pos0: number;
  readonly size: number;
  /** The value before the gesture (a jump's first click included). */
  readonly v0: number;
  v: number;
  moved: boolean;
  /** Farthest the pointer went from where it was pressed, in pixels. */
  far: number;
  readonly alt: boolean;
  jumped: boolean;
  /** The second press of a double-click, after a first click that jumped. */
  readonly continued: boolean;
}

export function Slider(p: SliderProps) {
  const toPos = p.toPos ?? ((v: number) => (v - p.min) / (p.max - p.min));
  const fromPos = p.fromPos ?? ((x: number) => p.min + x * (p.max - p.min));
  const drag = useRef<Drag | null>(null);
  const el = useRef<HTMLDivElement>(null);
  // A change shown but not yet a step: a click that jumped (waiting for a second click) or a run
  // of wheel turns (waiting for the wheel to rest).
  const pending = useRef<{ kind: "click" | "wheel"; v0: number; v: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const wheelPx = useRef(0);
  const latest = useRef(p);
  latest.current = p;
  const clamp = (v: number) => Math.min(p.max, Math.max(p.min, v));
  // On the fine grid, without the binary float's tail (0.1 × 31 is 3.1, not 3.1000000000000005).
  const round = (v: number) => Number((Math.round(v / p.fine) * p.fine).toFixed(10));

  // Made once: they read only refs, so the registry can hold them.
  const ctl = useRef<(Waiting & { drop(): void; wait(kind: "click" | "wheel", v0: number, v: number, ms: number): void }) | null>(null);
  if (ctl.current === null) {
    const c = {
      el: () => el.current,
      area: () => {
        const self = el.current;
        const a = latest.current.fader?.wheelArea;
        return (a && self ? self.closest<HTMLElement>(a) : null) ?? self;
      },
      /** Make the waiting change its step now. Returns the value it ends on, or null if none waited. */
      flush: (): number | null => {
        const w = pending.current;
        if (!w) return null;
        c.drop();
        const q = latest.current;
        q.onPreview(null);
        if (w.v !== w.v0) q.onCommit(w.v);
        return w.v;
      },
      /** Forget the waiting change without making it a step (the gesture goes on). */
      drop: () => {
        const w = pending.current;
        if (w) clearTimeout(w.timer);
        pending.current = null;
        untrack(c);
      },
      wait: (kind: "click" | "wheel", v0: number, v: number, ms: number) => {
        if (pending.current) clearTimeout(pending.current.timer);
        pending.current = { kind, v0, v, timer: setTimeout(c.flush, ms) };
        track(c);
      },
    };
    ctl.current = c;
  }
  const { flush, drop, wait } = ctl.current;

  // The wheel needs a listener that may cancel the page's scroll, so it is not React's.
  useEffect(() => {
    const self = el.current;
    const f = latest.current.fader;
    if (!self || !f) return;
    const area = (f.wheelArea ? self.closest<HTMLElement>(f.wheelArea) : null) ?? self;
    const onWheel = (e: WheelEvent) => {
      const q = latest.current;
      if (!q.fader || q.disabled || drag.current) return;
      // A sideways scroll is the channels' own; only up and down move the fader.
      if (e.deltaY === 0 || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      // Another fader's waiting change is its own step, before this run starts.
      settleOthers(ctl.current);
      // A click still waiting is its own step; the run goes on from where it ended (the props
      // have not caught up with it yet).
      const w = pending.current;
      const clicked = w && w.kind === "click" ? flush() : null;
      // A wheel's notch moves one step; a trackpad's small deltas add up to notches. A small delta
      // still keeps a run going: the wheel has not rested.
      let notches = 0;
      if (e.deltaMode !== 0 || Math.abs(e.deltaY) >= NOTCH_PX) notches = e.deltaY < 0 ? 1 : -1;
      else {
        wheelPx.current += e.deltaY;
        if (Math.abs(wheelPx.current) < NOTCH_PX) {
          const run = pending.current;
          if (run) wait("wheel", run.v0, run.v, WHEEL_REST);
          return;
        }
        notches = wheelPx.current < 0 ? 1 : -1;
        wheelPx.current = 0;
      }
      const base = pending.current?.v ?? clicked ?? q.value;
      const v0 = pending.current?.v0 ?? clicked ?? q.value;
      const by = e.altKey ? q.fine : q.fader.wheel;
      const v = Math.min(q.max, Math.max(q.min, Number((Math.round((base + notches * by) / q.fine) * q.fine).toFixed(10))));
      q.onPreview(v);
      wait("wheel", v0, v, WHEEL_REST);
    };
    area.addEventListener("wheel", onWheel, { passive: false });
    return () => area.removeEventListener("wheel", onWheel);
    // The listener reads the props through `latest`; it is set up once per element.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.fader !== undefined]);
  // Leaving with a change still waiting makes it its step.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => void flush(), []);

  const down = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (p.disabled) {
      e.currentTarget.focus();
      p.onRefuse?.();
      return;
    }
    // A second press soon after a click that jumped continues the same gesture (a double-click).
    // A run of wheel turns ends as its own step; the drag goes on from where it ended.
    const w = pending.current;
    let v0 = p.value;
    let from = p.value;
    if (w) {
      if (w.kind === "click") {
        drop();
        v0 = w.v0;
        from = w.v;
      } else {
        from = flush() ?? p.value;
        v0 = from;
      }
    }
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    const size = p.vertical ? r.height : r.width;
    const again = w?.kind === "click";
    const d: Drag = { start: p.vertical ? e.clientY : e.clientX, x0: e.clientX, y0: e.clientY, pos0: toPos(from), size, v0, v: from, moved: false, far: 0, alt: e.altKey, jumped: false, continued: again };
    // A press off the cap jumps there (the Desk artifact); with ⌥ it waits to see if it is a click.
    if (p.fader && !e.altKey && !(e.target as HTMLElement).closest(".md-cap")) {
      const pos = Math.min(1, Math.max(0, p.vertical ? 1 - (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width));
      d.pos0 = pos;
      d.v = clamp(round(fromPos(pos)));
      d.jumped = true;
      p.onPreview(d.v);
    }
    drag.current = d;
    e.preventDefault();
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    d.far = Math.max(d.far, Math.hypot(e.clientX - d.x0, e.clientY - d.y0));
    if (d.alt && p.fader && d.far < CLICK_SLOP) return;
    const delta = (p.vertical ? d.start - e.clientY : e.clientX - d.start) / d.size;
    const pos = Math.min(1, Math.max(0, d.pos0 + delta * (e.altKey ? 0.2 : 1)));
    let v = clamp(round(fromPos(pos)));
    // The magnet: near neutral the fader sticks to it; ⌘ turns it off, and so does fine-tuning.
    if (p.fader && !e.metaKey && !e.ctrlKey && !e.altKey && Math.abs(v - p.neutral) < p.fader.magnet) v = p.neutral;
    d.v = v;
    d.moved = true;
    p.onPreview(d.v);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const click = d.far < CLICK_SLOP;
    if (p.fader && d.alt && click) {
      // ⌥-click: the neutral value.
      p.onPreview(null);
      if (p.neutral !== d.v0) p.onCommit(p.neutral);
      return;
    }
    if (p.fader && click && (d.jumped || d.continued)) {
      // A click that jumped stays shown and becomes a step unless a double-click follows.
      wait("click", d.v0, d.v, CLICK_WAIT);
      return;
    }
    p.onPreview(null);
    if ((d.moved || d.jumped) && d.v !== d.v0) p.onCommit(d.v);
  };
  const dbl = () => {
    if (!p.fader || p.disabled) return;
    // A double-click: the neutral value, one step from where the first click found it.
    const w = pending.current;
    drop();
    const v0 = w?.v0 ?? p.value;
    p.onPreview(null);
    if (p.neutral !== v0) p.onCommit(p.neutral);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    // ← → on a Desk fader are the Desk's: they select strips.
    if (p.fader && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return;
    const s = e.altKey ? p.fine : e.shiftKey ? p.step * 4 : p.step;
    const page = p.fader?.page;
    let to: ((from: number) => number) | null = null;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") to = (x) => x + s;
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") to = (x) => x - s;
    else if (page !== undefined && e.key === "PageUp") to = (x) => x + page;
    else if (page !== undefined && e.key === "PageDown") to = (x) => x - page;
    else if (e.key === "Home") to = () => p.neutral;
    else if (e.key === "End") to = () => p.min;
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (p.disabled) {
      // A resting slider changes nothing and says why, once for each press.
      if (!e.repeat) p.onRefuse?.();
      return;
    }
    // A change still waiting becomes its own step first; the key steps on from where it ended.
    const from = flush() ?? p.value;
    const next = clamp(round(to(from)));
    if (next !== from) p.onCommit(next);
  };

  const pos = toPos(p.value);
  return (
    <div
      ref={el}
      className={p.disabled ? `${p.className ?? ""} md-rest` : p.className}
      style={{ ...p.style, ["--p" as string]: String(pos) }}
      role="slider"
      tabIndex={0}
      aria-label={p.label}
      aria-disabled={p.disabled ? true : undefined}
      title={p.disabled ? p.why : undefined}
      aria-description={p.tip}
      data-testid={p.testId}
      data-guide={p.guide}
      aria-orientation={p.vertical ? "vertical" : "horizontal"}
      aria-valuemin={p.min}
      aria-valuemax={p.max}
      aria-valuenow={Number(p.value.toFixed(2))}
      aria-valuetext={p.text(p.value)}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={p.fader ? dbl : undefined}
      onKeyDown={key}
    >
      {p.children}
    </div>
  );
}
