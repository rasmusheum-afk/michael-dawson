// The chord lane (build prompt §11, §13, "Chord and MIDI input"; draft p. 55; owner's notes,
// 2026-12-10: one of the lanes above the channels): one shared lane of chord blocks that Pitch and
// Bloom read. Open, click an empty stretch, or + in the lane's name, to type symbols from that bar
// ("C Am | F G7", one bar each); Enter puts them on the lane, Esc cancels. A block: click to pick
// it, Enter or double-click to retype it, Delete to take it off, ← → to step between blocks. A
// MIDI file imported with Import fills the lane. Hover a block to read its notes. Slim, the blocks
// are only drawn. Every change is one named step.
// The smart tool on a block (owner's list, 2026-12-19: "drag the start and end of the blocks
// along the timeline"): its first or last 6 px drag that edge, its middle drags the whole chord,
// on the beat unless ⌘ is held. ⌥ ← → (with a block focused) move its end by a beat.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { barAt, barBeat, beatAt, beatTime, chordNotes, chordsOf, editChord, parseChord, removeChord, typeChords, type Project } from "@md/project";
import { tAt, xOf } from "./geometry.ts";
import type { LaneBodyProps } from "./lanes/common.ts";

/** Typing chords: from the bar that holds `at`, or the block `id` retyped. */
export interface ChordTyping {
  readonly at: number;
  readonly id: string | null;
  /** Typed from a click on the lane: from the beat nearest the click (owner's list, 2026-12-20). */
  readonly fromBeat?: boolean;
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
      const why = props.onEdit(`Type chords · ${text.trim()}`, (q: Project) => typeChords(q, t.at, text, { fromBeat: !!t.fromBeat }));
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
    } else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      e.stopPropagation();
      resizeKey(b, e.key === "ArrowRight" ? 1 : -1);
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
  // A drag on a block: which part, where it started, and the block as it would be.
  const [drag, setDrag] = useState<{ id: string; part: "start" | "end" | "move"; x: number; start: number; length: number; moved: boolean } | null>(null);
  const snapT = (t: number, free: boolean) => (free ? Math.round(t) : Math.round(beatTime(p, Math.round(beatAt(p, t)))));
  const dragged = (d: NonNullable<typeof drag>, clientX: number, free: boolean, b: { start: number; length: number }) => {
    const dt = ((clientX - d.x) / v.pps) * p.rate;
    const minLen = Math.max(1, Math.round(beatTime(p, beatAt(p, b.start) + 1) - b.start));
    if (d.part === "start") {
      const end = b.start + b.length;
      const s0 = Math.max(0, Math.min(end - minLen, snapT(b.start + dt, free)));
      return { start: s0, length: end - s0 };
    }
    if (d.part === "end") return { start: b.start, length: Math.max(minLen, snapT(b.start + b.length + dt, free) - b.start) };
    return { start: Math.max(0, snapT(b.start + dt, free)), length: b.length };
  };
  const resizeKey = (b: { id: string; symbol: string; start: number; length: number }, dir: 1 | -1) => {
    const end = Math.round(beatTime(p, Math.round(beatAt(p, b.start + b.length)) + dir));
    if (end <= b.start) return props.onSay("A chord lasts at least one beat.", true);
    const why = props.onEdit(`Chord length · ${b.symbol}`, (q: Project) => editChord(q, b.id, { length: end - b.start }));
    if (why) props.onSay(why, true);
  };
  const typeAt = typing ? (typing.id ? blocks.find((b) => b.id === typing.id) : null) : null;
  const typeFrom = typing ? (typeAt ? typeAt.start : typing.fromBeat ? typing.at : barAt(p, typing.at).start) : 0;
  const inputX = typing ? Math.max(0, xOf(p, v, typeFrom)) : 0;
  // The field covers only the empty stretch it fills, so the chords around it stay in view (at
  // least 36 px, so a symbol can be typed even in a narrow gap).
  const nextBlock = typing && !typeAt ? blocks.filter((b) => b.start > typeFrom).sort((a, b) => a.start - b.start)[0] : undefined;
  const inputW = nextBlock ? Math.max(36, Math.min(210, xOf(p, v, nextBlock.start) - inputX - 2)) : 210;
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
        // From the beat nearest the click, as the field shows.
        props.onTyping({ at: Math.max(0, Math.round(beatTime(p, Math.round(beatAt(p, Math.max(0, tAt(p, v, e.clientX - rc.left))))))), id: null, fromBeat: true });
        e.preventDefault();
      }}
    >
      {blocks.map((b, i) => {
        const shown = drag && drag.id === b.id && drag.moved ? { ...b, start: drag.start, length: drag.length } : b;
        const x0 = xOf(p, v, shown.start);
        const x1 = xOf(p, v, shown.start + shown.length);
        if (x1 < 0 || x0 > props.width) return null;
        const c = parseChord(b.symbol);
        const words = `${b.symbol}, bar ${barBeat(p, b.start)}${c ? `: ${chordNotes(c)}` : ""}`;
        if (!open) {
          return (
            <span key={b.id} aria-hidden="true" style={{ position: "absolute", left: x0 + 1, width: Math.max(6, x1 - x0 - 2), top: 2, height: h - 4, boxSizing: "border-box", borderLeft: "2px solid var(--md-purple)", background: "color-mix(in srgb, var(--md-purple) 16%, transparent)", color: "var(--md-text-2)", font: "calc(9px * var(--md-type, 1)) var(--md-mono)", lineHeight: `${h - 4}px`, paddingLeft: 3, overflow: "hidden", whiteSpace: "nowrap", pointerEvents: "none" }}>{b.symbol}</span>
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
            style={{ position: "absolute", left: x0 + 1, width: Math.max(10, x1 - x0 - 2), top: 14, height: h - 17, fontSize: "calc(11.5px * var(--md-type, 1))", fontWeight: 600, textAlign: "left", padding: "0 6px", overflow: "hidden", whiteSpace: "nowrap", borderRadius: 4, border: `${sel === b.id ? 2 : 1}px solid ${sel === b.id ? "var(--md-outline)" : "var(--md-purple)"}`, borderLeftWidth: 3, borderLeftColor: "var(--md-purple)", background: `color-mix(in srgb, var(--md-purple) ${sel === b.id ? 30 : 18}%, var(--md-surface-1))`, color: "var(--md-text)", textDecoration: sel === b.id ? "underline" : "none", cursor: "pointer" }}
            onClick={() => setSel(b.id)}
            onPointerMove={(e) => {
              if (drag && drag.id === b.id) {
                if (!drag.moved && Math.abs(e.clientX - drag.x) < 3) return;
                setDrag({ ...drag, ...dragged(drag, e.clientX, e.metaKey || e.ctrlKey, b), moved: true });
                return;
              }
              const rc = e.currentTarget.getBoundingClientRect();
              const part = e.clientX - rc.left <= 6 ? "start" : rc.right - e.clientX <= 6 ? "end" : "move";
              e.currentTarget.style.cursor = part === "move" ? "grab" : "ew-resize";
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const rc = e.currentTarget.getBoundingClientRect();
              const part = e.clientX - rc.left <= 6 ? "start" : rc.right - e.clientX <= 6 ? "end" : "move";
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag({ id: b.id, part, x: e.clientX, start: b.start, length: b.length, moved: false });
            }}
            onPointerUp={(e) => {
              const d = drag;
              setDrag(null);
              if (!d || d.id !== b.id || !d.moved) return;
              const n = dragged(d, e.clientX, e.metaKey || e.ctrlKey, b);
              if (n.start === b.start && n.length === b.length) return;
              const label = d.part === "move" ? `Move chord · ${b.symbol}` : `Chord ${d.part === "start" ? "start" : "end"} · ${b.symbol}`;
              const why = props.onEdit(label, (q: Project) => editChord(q, b.id, n));
              if (why) props.onSay(why, true);
              else props.onSay(`${b.symbol} now runs from ${barBeat(p, n.start)} for ${Math.round(beatAt(p, n.start + n.length) - beatAt(p, n.start))} beats. ⌘Z undoes.`);
            }}
            onPointerCancel={() => setDrag(null)}
            onDoubleClick={() => props.onTyping({ at: b.start, id: b.id })}
            onKeyDown={(e) => key(e, i)}
          >{b.symbol}</button>
        );
      })}
      {open && typing && (
        <input
          autoFocus
          data-testid="chord-input"
          aria-label={typing.id ? "Retype the chord" : `Chords from ${barBeat(p, typeFrom)}, one bar each`}
          placeholder="C Am | F G7"
          defaultValue={typeAt ? typeAt.symbol : ""}
          style={{ position: "absolute", left: Math.min(inputX, Math.max(0, props.width - inputW - 10)), top: 13, height: h - 16, width: inputW, boxSizing: "border-box", font: "calc(12px * var(--md-type, 1)) var(--md-mono)", color: "var(--md-text)", background: "var(--md-surface-3)", border: "1px solid var(--md-outline)", borderRadius: 4, padding: "0 6px", zIndex: 2 }}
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
