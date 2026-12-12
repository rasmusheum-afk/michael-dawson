// The chord lane (build prompt §11, §13, "Chord and MIDI input"; draft p. 55; owner's notes,
// 2026-12-10: one of the lanes above the channels): one shared lane of chord blocks that Pitch and
// Bloom read. Open, click an empty stretch, or + in the lane's name, to type symbols from that bar
// ("C Am | F G7", one bar each); Enter puts them on the lane, Esc cancels. A block: click to pick
// it, Enter or double-click to retype it, Delete to take it off, ← → to step between blocks. A
// MIDI file imported with Import fills the lane. Hover a block to read its notes. Slim, the blocks
// are only drawn. Every change is one named step.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { barAt, barBeat, chordNotes, chordsOf, editChord, parseChord, removeChord, typeChords, type Project } from "@md/project";
import { tAt, xOf } from "./geometry.ts";
import type { LaneBodyProps } from "./lanes/common.ts";

/** Typing chords: from the bar that holds `at`, or the block `id` retyped. */
export interface ChordTyping {
  readonly at: number;
  readonly id: string | null;
}

export function ChordLane(props: LaneBodyProps & { readonly typing: ChordTyping | null; onTyping(t: ChordTyping | null): void }) {
  const p = props.project;
  const v = props.view;
  const open = props.row.open;
  const h = props.row.h;
  const blocks = chordsOf(p);
  const [sel, setSel] = useState<string | null>(null);
  const typing = props.typing;
  // The field ends once: Enter, Esc or leaving it, whichever comes first.
  const ended = useRef(false);
  useEffect(() => {
    ended.current = false;
  }, [typing]);
  // After a chord is taken off, focus moves to its neighbour, never to the page.
  const refocus = useRef<string | null>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = refocus.current;
    if (id === null) return;
    refocus.current = null;
    laneRef.current?.querySelector<HTMLElement>(`[data-chord="${id}"]`)?.focus();
  }, [blocks]);
  const commit = (text: string) => {
    const t = typing;
    if (ended.current || !t) return;
    ended.current = true;
    props.onTyping(null);
    if (text.trim() === "") return;
    if (t.id) {
      const b = blocks.find((x) => x.id === t.id);
      if (b && b.symbol === text.trim()) return;
      const why = props.onEdit(`Chord · ${text.trim()}`, (q: Project) => editChord(q, t.id!, { symbol: text }));
      if (why) props.onSay(why, true);
    } else {
      const why = props.onEdit(`Type chords · ${text.trim()}`, (q: Project) => typeChords(q, t.at, text));
      if (why) props.onSay(why, true);
    }
  };
  const key = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const b = blocks[i]!;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      props.onEdit(`Remove chord · ${b.symbol}`, (q: Project) => removeChord(q, b.id));
      const next = blocks[i + 1] ?? blocks[i - 1];
      setSel(next?.id ?? null);
      refocus.current = next?.id ?? null;
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      props.onTyping({ at: b.start, id: b.id });
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      const n = blocks[Math.min(blocks.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1)))]!;
      setSel(n.id);
      laneRef.current?.querySelector<HTMLElement>(`[data-chord="${n.id}"]`)?.focus();
    } else if (e.key === "Escape") {
      setSel(null);
    }
  };
  const typeAt = typing ? (typing.id ? blocks.find((b) => b.id === typing.id) : null) : null;
  const inputX = typing ? Math.max(0, xOf(p, v, typeAt ? typeAt.start : barAt(p, typing.at).start)) : 0;
  return (
    <div
      ref={laneRef}
      data-testid="chord-lane"
      data-guide="chord-lane"
      role={open ? "group" : undefined}
      aria-label={open ? `Chord lane: ${blocks.length} chord${blocks.length === 1 ? "" : "s"}` : undefined}
      style={{ position: "absolute", inset: 0, overflow: "hidden" }}
      onPointerDown={(e) => {
        if (!open || e.target !== e.currentTarget || e.button !== 0) return;
        const rc = e.currentTarget.getBoundingClientRect();
        setSel(null);
        props.onTyping({ at: Math.max(0, tAt(p, v, e.clientX - rc.left)), id: null });
        e.preventDefault();
      }}
    >
      {blocks.map((b, i) => {
        const x0 = xOf(p, v, b.start);
        const x1 = xOf(p, v, b.start + b.length);
        if (x1 < 0 || x0 > props.width) return null;
        const c = parseChord(b.symbol);
        const words = `${b.symbol}, bar ${barBeat(p, b.start)}${c ? `: ${chordNotes(c)}` : ""}`;
        if (!open) {
          return (
            <span key={b.id} aria-hidden="true" style={{ position: "absolute", left: x0 + 1, width: Math.max(6, x1 - x0 - 2), top: 2, height: h - 4, boxSizing: "border-box", borderLeft: "2px solid var(--md-purple)", background: "color-mix(in srgb, var(--md-purple) 16%, transparent)", color: "var(--md-text-2)", font: "9px var(--md-mono)", lineHeight: `${h - 4}px`, paddingLeft: 3, overflow: "hidden", whiteSpace: "nowrap", pointerEvents: "none" }}>{b.symbol}</span>
          );
        }
        return (
          <button
            key={b.id}
            data-chord={b.id}
            data-testid={`chord-${i}`}
            aria-label={`Chord ${words}`}
            aria-pressed={sel === b.id}
            title={c ? chordNotes(c) : b.symbol}
            className="md-chord"
            style={{ position: "absolute", left: x0 + 1, width: Math.max(10, x1 - x0 - 2), top: 14, height: h - 17, fontSize: 11.5, fontWeight: 600, textAlign: "left", padding: "0 6px", overflow: "hidden", whiteSpace: "nowrap", borderRadius: 4, border: `${sel === b.id ? 2 : 1}px solid ${sel === b.id ? "var(--md-outline)" : "var(--md-purple)"}`, borderLeftWidth: 3, borderLeftColor: "var(--md-purple)", background: `color-mix(in srgb, var(--md-purple) ${sel === b.id ? 30 : 18}%, var(--md-surface-1))`, color: "var(--md-text)", textDecoration: sel === b.id ? "underline" : "none", cursor: "pointer" }}
            onClick={() => setSel(b.id)}
            onDoubleClick={() => props.onTyping({ at: b.start, id: b.id })}
            onKeyDown={(e) => key(e, i)}
          >{b.symbol}</button>
        );
      })}
      {open && typing && (
        <input
          autoFocus
          data-testid="chord-input"
          aria-label={typing.id ? "Retype the chord" : `Chords from bar ${barBeat(p, barAt(p, typing.at).start)}, one bar each`}
          placeholder="C Am | F G7"
          defaultValue={typeAt ? typeAt.symbol : ""}
          style={{ position: "absolute", left: Math.min(inputX, Math.max(0, props.width - 220)), top: 13, height: h - 16, width: 210, boxSizing: "border-box", font: "12px var(--md-mono)", color: "var(--md-text)", background: "var(--md-surface-3)", border: "1px solid var(--md-outline)", borderRadius: 4, padding: "0 6px", zIndex: 2 }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commit(e.currentTarget.value);
            else if (e.key === "Escape") {
              ended.current = true;
              props.onTyping(null);
            }
          }}
          onBlur={(e) => commit(e.currentTarget.value)}
        />
      )}
    </div>
  );
}

/** The chord at the playhead, for the slim header. */
export function chordSummary(p: Project, t: number): string {
  const b = chordsOf(p).find((c) => c.start <= t && t < c.start + c.length);
  return b ? b.symbol : chordsOf(p).length ? "—" : "none";
}
