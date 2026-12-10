// One slider for the Desk: a fader (vertical) or a pan or gain bar (horizontal). Dragging
// previews and the release commits one step; ⌥ fine-tunes (CLAUDE.md, interface rules). Arrow
// keys step and commit each press; Home goes to the neutral value.
import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";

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
  /** Called when a resting slider is pressed or its keys are used, to say why it takes no change. */
  readonly onRefuse?: () => void;
  onPreview(v: number | null): void;
  onCommit(v: number): void;
}

export function Slider(p: SliderProps) {
  const toPos = p.toPos ?? ((v: number) => (v - p.min) / (p.max - p.min));
  const fromPos = p.fromPos ?? ((x: number) => p.min + x * (p.max - p.min));
  const drag = useRef<{ start: number; pos0: number; size: number; v0: number; v: number; moved: boolean } | null>(null);
  const clamp = (v: number) => Math.min(p.max, Math.max(p.min, v));
  // On the fine grid, without the binary float's tail (0.1 × 31 is 3.1, not 3.1000000000000005).
  const round = (v: number) => Number((Math.round(v / p.fine) * p.fine).toFixed(10));

  const down = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (p.disabled) {
      e.currentTarget.focus();
      p.onRefuse?.();
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    drag.current = { start: p.vertical ? e.clientY : e.clientX, pos0: toPos(p.value), size: p.vertical ? r.height : r.width, v0: p.value, v: p.value, moved: false };
    e.preventDefault();
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const delta = (p.vertical ? d.start - e.clientY : e.clientX - d.start) / d.size;
    const pos = Math.min(1, Math.max(0, d.pos0 + delta * (e.altKey ? 0.2 : 1)));
    d.v = clamp(round(fromPos(pos)));
    d.moved = true;
    p.onPreview(d.v);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    p.onPreview(null);
    if (d?.moved && d.v !== d.v0) p.onCommit(d.v);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const s = e.altKey ? p.fine : e.shiftKey ? p.step * 4 : p.step;
    let v: number | null = null;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") v = p.value + s;
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") v = p.value - s;
    else if (e.key === "Home") v = p.neutral;
    else if (e.key === "End") v = p.min;
    if (v === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (p.disabled) {
      // A resting slider changes nothing and says why, once for each press.
      if (!e.repeat) p.onRefuse?.();
      return;
    }
    const next = clamp(round(v));
    if (next !== p.value) p.onCommit(next);
  };

  const pos = toPos(p.value);
  return (
    <div
      className={p.disabled ? `${p.className ?? ""} md-rest` : p.className}
      style={{ ...p.style, ["--p" as string]: String(pos) }}
      role="slider"
      tabIndex={0}
      aria-label={p.label}
      aria-disabled={p.disabled ? true : undefined}
      title={p.disabled ? p.why : undefined}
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
      onKeyDown={key}
    >
      {p.children}
    </div>
  );
}
