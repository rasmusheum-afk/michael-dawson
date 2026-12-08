// The chord lane (build prompt §11, §13, "Chord and MIDI input"; draft p. 55): one shared lane of
// chord blocks under the Deck's timeline that Pitch and Bloom read. Click an empty stretch, or
// "Type chords", to type symbols from that bar ("C Am | F G7", one bar each); Enter puts them on
// the lane, Esc cancels. A block: click to pick it, Enter or double-click to retype it, Delete
// to take it off, ← → to step between blocks. A MIDI file imported with Import fills the lane.
// Hover a block to read its notes. Every change is one named step.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { barAt, barBeat, chordNotes, chordsOf, editChord, parseChord, removeChord, typeChords, type Edit, type Project } from "@md/project";
import { COLUMN_W, tAt, xOf, type DeckView } from "./geometry.ts";

export const CHORD_H = 26;

export interface ChordLaneProps {
  readonly project: Project;
  readonly view: DeckView;
  readonly width: number;
  onEdit(label: string, edit: (p: Project) => Edit): string | null;
  onView(next: DeckView): void;
}

export function ChordLane(props: ChordLaneProps) {
  const p = props.project;
  const v = props.view;
  const blocks = chordsOf(p);
  const [sel, setSel] = useState<string | null>(null);
  // Typing: new chords from a bar, or a block retyped.
  const [typing, setTypingState] = useState<{ at: number; id: string | null } | null>(null);
  // The field ends once: Enter, Esc or leaving it, whichever comes first.
  const live = useRef<{ at: number; id: string | null } | null>(null);
  const setTyping = (t: { at: number; id: string | null } | null) => {
    live.current = t;
    setTypingState(t);
  };
  // After a chord is taken off, focus moves to its neighbour (or the + button), never to the page.
  const refocus = useRef<string | null>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = refocus.current;
    if (id === null) return;
    refocus.current = null;
    const el = laneRef.current?.querySelector<HTMLElement>(id === "" ? '[data-testid="chord-type"]' : `[data-chord="${id}"]`);
    el?.focus();
  }, [blocks]);
  const commit = (text: string) => {
    const t = live.current;
    setTyping(null);
    if (!t || text.trim() === "") return;
    if (t.id) {
      const b = blocks.find((x) => x.id === t.id);
      if (b && b.symbol === text.trim()) return;
      props.onEdit(`Chord · ${text.trim()}`, (q) => editChord(q, t.id!, { symbol: text }));
    } else props.onEdit(`Type chords · ${text.trim()}`, (q) => typeChords(q, t.at, text));
  };
  const key = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const b = blocks[i]!;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      props.onEdit(`Remove chord · ${b.symbol}`, (q) => removeChord(q, b.id));
      const next = blocks[i + 1] ?? blocks[i - 1];
      setSel(next?.id ?? null);
      refocus.current = next?.id ?? "";
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      setTyping({ at: b.start, id: b.id });
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      const n = blocks[Math.min(blocks.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1)))]!;
      setSel(n.id);
      (e.currentTarget.parentElement?.querySelector(`[data-chord="${n.id}"]`) as HTMLElement | null)?.focus();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      setSel(null);
    }
  };
  const typeAt = typing ? (typing.id ? blocks.find((b) => b.id === typing.id) : null) : null;
  const inputX = typing ? Math.max(0, xOf(p, v, typeAt ? typeAt.start : barAt(p, typing.at).start)) : 0;
  return (
    <div ref={laneRef} style={{ display: "grid", gridTemplateColumns: `${COLUMN_W}px 1fr`, height: CHORD_H, borderTop: "1px solid var(--md-line)", background: "var(--md-bg)" }} data-testid="chord-lane" data-guide="chord-lane">
      <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "0 6px 0 8px", borderRight: "1px solid var(--md-line)", fontSize: 11.5, color: "var(--md-text-3)" }}>
        <span>Chords</span>
        <button className="md-mini" data-testid="chord-type" aria-label="Type chords at the playhead" title="Type chords from the bar at the playhead" onClick={() => setTyping({ at: v.playhead, id: null })}>+</button>
      </div>
      <div
        role="group"
        aria-label={`Chord lane: ${blocks.length} chord${blocks.length === 1 ? "" : "s"}`}
        style={{ position: "relative", overflow: "hidden" }}
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget || e.button !== 0) return;
          const rc = e.currentTarget.getBoundingClientRect();
          setSel(null);
          setTyping({ at: Math.max(0, tAt(p, v, e.clientX - rc.left)), id: null });
          e.preventDefault();
        }}
      >
        {blocks.map((b, i) => {
          const x0 = xOf(p, v, b.start);
          const x1 = xOf(p, v, b.start + b.length);
          if (x1 < 0 || x0 > props.width) return null;
          const c = parseChord(b.symbol);
          const words = `${b.symbol}, bar ${barBeat(p, b.start)}${c ? `: ${chordNotes(c)}` : ""}`;
          return (
            <button
              key={b.id}
              data-chord={b.id}
              data-testid={`chord-${i}`}
              aria-label={`Chord ${words}`}
              aria-pressed={sel === b.id}
              title={c ? chordNotes(c) : b.symbol}
              className="md-chord"
              style={{ position: "absolute", left: x0 + 1, width: Math.max(10, x1 - x0 - 2), top: 3, height: CHORD_H - 7, fontSize: 11.5, fontWeight: 600, textAlign: "left", padding: "0 6px", overflow: "hidden", whiteSpace: "nowrap", borderRadius: 5, border: `${sel === b.id ? 2 : 1}px solid ${sel === b.id ? "var(--md-outline)" : "var(--md-line)"}`, background: sel === b.id ? "var(--md-surface-3)" : "var(--md-surface-2)", color: "var(--md-text)", textDecoration: sel === b.id ? "underline" : "none", cursor: "pointer" }}
              onClick={() => setSel(b.id)}
              onDoubleClick={() => setTyping({ at: b.start, id: b.id })}
              onKeyDown={(e) => key(e, i)}
            >{b.symbol}</button>
          );
        })}
        {typing && (
          <input
            autoFocus
            data-testid="chord-input"
            aria-label={typing.id ? "Retype the chord" : `Chords from bar ${barBeat(p, barAt(p, typing.at).start)}, one bar each`}
            placeholder="C Am | F G7"
            defaultValue={typeAt ? typeAt.symbol : ""}
            style={{ position: "absolute", left: Math.min(inputX, Math.max(0, props.width - 220)), top: 2, height: CHORD_H - 6, width: 210, font: "12px var(--md-mono)", color: "var(--md-text)", background: "var(--md-surface-3)", border: "1px solid var(--md-outline)", borderRadius: 5, padding: "0 6px", zIndex: 2 }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") commit(e.currentTarget.value);
              else if (e.key === "Escape") setTyping(null);
            }}
            onBlur={(e) => commit(e.currentTarget.value)}
          />
        )}
      </div>
    </div>
  );
}
