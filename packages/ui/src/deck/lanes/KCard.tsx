// ⌘K's card (owner's notes, 2026-12-10): when the highlighted hit belongs to a subdivision, say
// which note it is. Type the bar, click the kind of note counted (a small note symbol for each:
// half, quarter, eighth, sixteenth, thirty-second), type a tuplet under its illustration (3, 5, 6
// or 7 notes in the time of 2 or 4; empty for none) and which such note from beat 1 it is. The card
// names the place it comes to and says why when it does not fit. Enter, Set node or a click
// elsewhere sets the node; Esc cancels; ← → step to the next or previous such note.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { NOTE_VALUES, noteWord, posName, type CountedNote, type NoteValue, type Project } from "@md/project";
import { RULER_H, xOf, type DeckView } from "../geometry.ts";

/** K's pending node: the highlighted hit (a timeline sample), the grid position it will hold, and
 *  ⌘K's counted note (null after a plain K). `why` says why it cannot be set as it stands. */
export interface TempoK {
  readonly hit: number;
  readonly pos: number;
  readonly counted: CountedNote | null;
  readonly why: string | null;
}

/** A note symbol: an oval head (hollow for a half note) and a stem with one flag per halving
 *  past the quarter. */
export function NoteGlyph({ note, size = 22 }: { note: number; size?: number }) {
  const flags = Math.max(0, Math.round(Math.log2(note)) - 2);
  return (
    <svg width={size * 0.75} height={size} viewBox="0 0 15 22" aria-hidden="true">
      <ellipse cx="6" cy="17" rx="4.2" ry="3" transform="rotate(-22 6 17)" fill={note <= 2 ? "none" : "currentColor"} stroke="currentColor" strokeWidth="1.4" />
      <line x1="9.6" y1="16" x2="9.6" y2="2.5" stroke="currentColor" strokeWidth="1.4" />
      {Array.from({ length: flags }, (_, i) => (
        <path key={i} d={`M9.6 ${2.5 + i * 3.6} q 4.6 2.4 3.8 7.2`} fill="none" stroke="currentColor" strokeWidth="1.5" />
      ))}
    </svg>
  );
}

/** A tuplet: three beamed notes under a bracket with the tuplet's number. */
export function TupletGlyph({ n }: { n: number }) {
  return (
    <svg width="34" height="24" viewBox="0 0 34 24" aria-hidden="true">
      <path d="M3 7 V4 H13 M21 4 H31 V7" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <text x="17" y="7.5" textAnchor="middle" fontSize="8" fontFamily="ui-monospace, monospace" fill="currentColor">{n > 1 ? n : 3}</text>
      {[6, 17, 28].map((x) => (
        <g key={x}>
          <ellipse cx={x - 2.4} cy="20" rx="2.8" ry="2" transform={`rotate(-22 ${x - 2.4} 20)`} fill="currentColor" />
          <line x1={x} y1="19.5" x2={x} y2="10" stroke="currentColor" strokeWidth="1.2" />
        </g>
      ))}
      <line x1="6" y1="10" x2="28" y2="10" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

const NOTE_NAME: Readonly<Record<NoteValue, string>> = { 2: "Half notes", 4: "Quarter notes", 8: "Eighth notes", 16: "Sixteenth notes", 32: "Thirty-second notes" };

/** A whole number typed in: kept as text while it is being typed, sent once it reads as one. */
function WholeField({ value, label, testid, min, max, width, onValue, onEnter, onEsc, empty }: { value: number | null; label: string; testid: string; min: number; max: number; width: number; onValue(v: number | null): void; onEnter(): void; onEsc(): void; empty?: string }) {
  const [text, setText] = useState(value === null ? "" : String(value));
  useEffect(() => setText(value === null ? "" : String(value)), [value]);
  return (
    <input
      type="number"
      className="md-grid-num"
      data-testid={testid}
      aria-label={label}
      min={min}
      max={max}
      step={1}
      value={text}
      placeholder={empty}
      style={{ width, height: 20, boxSizing: "border-box", border: "1px solid var(--md-line)", background: "var(--md-surface-1)" }}
      onChange={(e) => {
        const t = e.currentTarget.value;
        setText(t);
        if (t.trim() === "") {
          if (empty !== undefined) onValue(null);
          return;
        }
        const n = Number(t);
        if (Number.isInteger(n)) onValue(n);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onEnter();
        } else if (e.key === "Escape") {
          e.preventDefault();
          onEsc();
        }
        e.stopPropagation();
      }}
    />
  );
}

export interface KCardProps {
  readonly project: Project;
  readonly view: DeckView;
  readonly width: number;
  readonly k: TempoK;
  onCount(change: Partial<CountedNote>): void;
  onCommit(): void;
  onCancel(): void;
}

export function KCard(props: KCardProps) {
  const { project: p, view: v, k } = props;
  const c = k.counted!;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  const w = 300;
  const x = Math.max(4, Math.min(props.width - w - 4, xOf(p, v, k.hit) - w / 2));
  const place = posName(p, k.pos);
  return (
    <div
      ref={ref}
      data-k-card=""
      data-testid="k-card"
      data-guide="k-card"
      role="dialog"
      aria-label="Which note is this hit?"
      tabIndex={-1}
      className="md-glass"
      style={{ position: "absolute", left: x, top: RULER_H + 6, width: w, boxSizing: "border-box", padding: "8px 10px", borderRadius: 10, border: "1px solid var(--md-orange)", background: "color-mix(in srgb, var(--md-bg) 88%, transparent)", zIndex: 8, display: "flex", flexDirection: "column", gap: 7, fontSize: "calc(11.5px * var(--md-type, 1))", color: "var(--md-text)", outline: "none" }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <strong>Which note is this hit?</strong>
        <span data-testid="k-place" style={{ font: "calc(11px * var(--md-type, 1)) var(--md-mono)", color: k.why ? "var(--md-red)" : "var(--md-orange)" }}>{place}</span>
      </div>
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <label style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>Bar
          <WholeField value={c.bar} label="The bar the hit is in" testid="k-bar" min={-99} max={9999} width={48} onValue={(n) => n !== null && props.onCount({ bar: n })} onEnter={props.onCommit} onEsc={props.onCancel} />
        </label>
        <label style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>Which from beat 1
          <WholeField value={c.which} label="Which such note from beat 1 the hit is, beat 1 itself being the first" testid="k-which" min={1} max={256} width={44} onValue={(n) => n !== null && props.onCount({ which: n })} onEnter={props.onCommit} onEsc={props.onCancel} />
        </label>
      </div>
      <div role="radiogroup" aria-label="The kind of note counted" style={{ display: "flex", gap: 4, alignItems: "center" }}>
        {NOTE_VALUES.map((n) => (
          <button
            key={n}
            role="radio"
            aria-checked={c.note === n}
            aria-label={NOTE_NAME[n]}
            title={NOTE_NAME[n]}
            data-testid={`k-note-${n}`}
            onClick={() => props.onCount({ note: n })}
            style={{ width: 30, height: 30, display: "grid", placeItems: "center", padding: 0, borderRadius: 6, border: `1px solid ${c.note === n ? "var(--md-orange)" : "var(--md-line)"}`, background: c.note === n ? "color-mix(in srgb, var(--md-orange) 26%, var(--md-surface-2))" : "var(--md-surface-2)", color: c.note === n ? "var(--md-text)" : "var(--md-text-2)", cursor: "pointer", boxShadow: c.note === n ? "inset 0 0 0 1px var(--md-orange)" : undefined }}
          >
            <NoteGlyph note={n} />
          </button>
        ))}
        <span style={{ width: 1, height: 22, background: "var(--md-line)", margin: "0 4px" }} aria-hidden="true" />
        <label style={{ display: "inline-flex", gap: 3, alignItems: "center", color: c.tuplet > 1 ? "var(--md-text)" : "var(--md-text-2)" }} title="A tuplet: 3, 5, 6 or 7 notes in the time of 2 or 4. Empty for none.">
          <TupletGlyph n={c.tuplet} />
          <WholeField value={c.tuplet > 1 ? c.tuplet : null} empty="—" label="Tuplet: how many notes in the group, 3, 5, 6 or 7; empty for none" testid="k-tuplet" min={0} max={7} width={36} onValue={(n) => props.onCount({ tuplet: n ?? 0 })} onEnter={props.onCommit} onEsc={props.onCancel} />
        </label>
      </div>
      <div data-testid="k-why" role="status" aria-live="polite" style={{ color: k.why ? "var(--md-red)" : "var(--md-text-2)", minHeight: 15, lineHeight: 1.35 }}>
        {k.why ?? `The ${c.which}${ordinal(c.which)} ${c.tuplet > 1 ? `${c.tuplet}-tuplet ` : ""}${noteWord(c.note)} of bar ${c.bar}, ${place}, goes onto this hit.`}
      </div>
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        <button className="md-mini" data-testid="k-cancel" style={{ width: "auto", padding: "0 8px" }} onClick={props.onCancel}>Cancel <span style={{ color: "var(--md-text-3)" }}>Esc</span></button>
        <button className="md-mini" data-testid="k-set" style={{ width: "auto", padding: "0 8px" }} onClick={props.onCommit}>Set node <span style={{ color: "var(--md-text-3)" }}>Enter</span></button>
      </div>
    </div>
  );
}

function ordinal(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return "th";
  return ["th", "st", "nd", "rd"][n % 10] ?? "th";
}

/** K's flag (owner's notes, 2026-12-10: "a little marker on the timeline will show which beat, in
 *  which measure, is assumed"): the beat's name at the hit, on the ruler. Where the ruler's grid
 *  bar would hide it, it drops just under the ruler, above the lanes. Red while it cannot be set.
 *  The canvas draws the hit's line and the arrow from where that beat is now. */
export function KFlag(props: { readonly project: Project; readonly view: DeckView; readonly width: number; readonly k: TempoK; readonly box: RefObject<HTMLDivElement | null> }) {
  const { project: p, view: v, width, k } = props;
  const [barLeft, setBarLeft] = useState<number | null>(null);
  useLayoutEffect(() => {
    const box = props.box.current;
    const bar = box?.querySelector<HTMLElement>('[data-testid="grid-bar"]');
    const left = box && bar ? bar.getBoundingClientRect().left - box.getBoundingClientRect().left : null;
    setBarLeft((was) => (was === left ? was : left));
  });
  const hx = xOf(p, v, k.hit);
  if (hx < -60 || hx > width + 60) return null;
  const label = posName(p, k.pos);
  // DM Mono at 11 px is about 6.6 px a character; the flag's padding is 5 px a side.
  const w = Math.ceil(label.length * 7 + 10);
  const left = Math.round(hx + w + 2 > width ? hx - w - 1 : hx + 1);
  const under = barLeft !== null && left + w > barLeft - 2;
  return (
    <div
      data-testid="k-flag"
      data-under={under ? "true" : "false"}
      aria-hidden="true"
      style={{ position: "absolute", left, top: under ? RULER_H + 2 : 1, height: RULER_H - 9, lineHeight: `${RULER_H - 9}px`, padding: "0 5px", borderRadius: 3, background: k.why !== null ? "var(--md-red)" : "var(--md-orange)", color: "var(--md-bg)", font: "700 calc(11px * var(--md-type, 1)) var(--md-mono)", whiteSpace: "nowrap", pointerEvents: "none", zIndex: 5 }}
    >
      {label}
    </div>
  );
}
