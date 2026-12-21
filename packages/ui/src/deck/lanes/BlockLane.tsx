// The time-signature and key lanes (owner's notes, 2026-12-10): blocks, each from the bar where it
// starts until the next. Open, a block is picked with a click; Enter or a double-click retypes it
// (a fraction such as 3/4 or 6/8; a key such as Am, F♯ or E♭ major); a double-click on a later bar
// of a block starts a new one there, and + in the lane's name types one from the bar at the
// playhead. Delete takes a block away, ← → step between blocks, Esc cancels typing. Slim, the
// blocks are only drawn. Every change is one named step.
import { useEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import { barAt, barName, barOfBeat, beatAt, keyBlocks, meterBlocks, parseKey, projectLength, removeKeyFrom, removeMeterFrom, setKeyFrom, setMeterFrom, type Edit, type Project } from "@md/project";
import { tAt, xOf } from "../geometry.ts";
import { act, localXY, type LaneBodyProps } from "./common.ts";

export type BlockKind = "meter" | "key";

interface Block {
  readonly id: string;
  /** Where it starts and ends on the timeline. */
  readonly at: number;
  readonly end: number;
  readonly text: string;
  /** What screen readers hear. */
  readonly words: string;
  readonly first: boolean;
  /** The bar it starts on (time signatures). */
  readonly bar: number;
}

/** "A minor" reads "Am" and "E♭ major" "E♭" where the block is narrow. */
export function keyShort(name: string): string {
  const [root, q] = name.split(" ");
  return `${root ?? name}${q === "minor" ? "m" : ""}`;
}

function blocksOf(p: Project, kind: BlockKind, end: number): Block[] {
  if (kind === "meter") {
    return meterBlocks(p, end).map((b) => ({ id: `m${b.bar}`, at: b.at, end: b.end, text: `${b.beats}/${b.unit}`, words: `Time signature ${b.beats}/${b.unit} from bar ${barName(b.bar)}${b.first ? " (and the pre-roll)" : ""}`, first: b.first, bar: b.bar }));
  }
  return keyBlocks(p, end).map((b) => {
    const bar = barOfBeat(p, Math.floor(beatAt(p, b.at) + 1e-9)).bar;
    return { id: `k${b.at}`, at: b.at, end: b.end, text: b.key, words: `Key ${b.key} ${b.first ? "from the start" : `from bar ${barName(bar)}`}`, first: b.first, bar };
  });
}

/** The bar under t: its number and where it starts. */
function barUnder(p: Project, t: number): { bar: number; start: number } {
  return { bar: barOfBeat(p, Math.floor(beatAt(p, t) + 1e-9)).bar, start: barAt(p, t).start };
}

export interface BlockTyping {
  /** The block retyped, or null for a new one. */
  readonly id: string | null;
  readonly bar: number;
  readonly at: number;
  readonly text: string;
}

export function BlockLane(props: LaneBodyProps & { readonly kind: BlockKind; readonly typing: BlockTyping | null; onTyping(t: BlockTyping | null): void }) {
  const { project: p, view: v, row, width, kind } = props;
  const end = Math.max(projectLength(p), tAt(p, v, width));
  const blocks = blocksOf(p, kind, end);
  const [sel, setSel] = useState<string | null>(null);
  const typing = props.typing;
  const done = useRef(false);
  const laneRef = useRef<HTMLDivElement>(null);
  const refocus = useRef<string | null>(null);
  /** After typing ends by key, the block now under where it was typed takes the focus, so the
   *  keys stay on the lane (Delete never reaches the clips). */
  const refocusAt = useRef<number | null>(null);
  useEffect(() => {
    done.current = false;
  }, [typing]);
  useEffect(() => {
    // An effect still pending from an earlier draw runs before the typed block is drawn when the
    // key lands between them (often, on a busy machine): it waits until the field has gone.
    if (refocusAt.current !== null && typing) return;
    const t = refocusAt.current;
    refocusAt.current = null;
    const id = refocus.current ?? (t === null ? null : ([...blocks].reverse().find((b) => b.at <= t) ?? blocks[0])?.id ?? null);
    refocus.current = null;
    if (id === null) return;
    const el = laneRef.current?.querySelector<HTMLElement>(`[data-block="${id}"]`);
    if (!el) return;
    setSel(id);
    el.focus();
  });

  /** Commit what was typed: once, on Enter or when the field loses focus. */
  function commit(text: string) {
    if (done.current || !typing) return;
    done.current = true;
    props.onTyping(null);
    const s = text.trim();
    if (s === "" || s === typing.text) return;
    let label = "";
    let edit: (q: Project) => Edit;
    if (kind === "meter") {
      const m = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
      if (!m) return props.onSay("Type a time signature as a fraction, such as 3/4 or 6/8. Nothing changed.", true);
      const beats = Number(m[1]);
      const unit = Number(m[2]);
      label = `Time signature ${beats}/${unit} · bar ${barName(Math.max(1, typing.bar))}`;
      edit = (q) => setMeterFrom(q, typing.bar, beats, unit);
    } else {
      const none = /^(none|no key|-|—)$/i.test(s);
      const key = none ? null : parseKey(s);
      if (!none && key === null) return props.onSay(`“${s}” is not a key the lane reads. Type a root and major or minor, such as Am, F♯ or E♭ major. Nothing changed.`, true);
      label = `${key ? `Key ${key}` : "No key"} · ${typing.at === 0 ? "from the start" : `bar ${barName(typing.bar)}`}`;
      edit = (q) => setKeyFrom(q, typing.at, key);
    }
    act(props, label, edit);
  }

  function remove(b: Block, i: number) {
    const label = kind === "meter" ? `Remove time signature · bar ${barName(b.bar)}` : `Remove key · ${b.text}`;
    if (!act(props, label, (q) => (kind === "meter" ? removeMeterFrom(q, b.bar) : removeKeyFrom(q, b.at)))) return;
    const next = blocks[i + 1] ?? blocks[i - 1];
    setSel(next?.id ?? null);
    refocus.current = next?.id ?? null;
  }

  function retype(b: Block) {
    props.onTyping({ id: b.id, bar: b.first ? 1 : b.bar, at: b.first ? 0 : b.at, text: b.text });
  }

  function key(e: RKeyboardEvent<HTMLButtonElement>, i: number) {
    const b = blocks[i]!;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      remove(b, i);
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      retype(b);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      const n = blocks[Math.min(blocks.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1)))]!;
      setSel(n.id);
      laneRef.current?.querySelector<HTMLElement>(`[data-block="${n.id}"]`)?.focus();
    }
  }

  /** A double-click on the lane: retype the block that starts on that bar, or start one there. */
  function typeAt(x: number) {
    const t = Math.max(0, tAt(p, v, x));
    const u = barUnder(p, t);
    const startsHere = blocks.find((b) => (kind === "meter" ? b.bar === u.bar || (b.first && u.bar <= 1) : b.at === u.start || (b.first && u.bar <= 1)));
    if (startsHere) return retype(startsHere);
    const inside = [...blocks].reverse().find((b) => b.at <= t);
    props.onTyping({ id: null, bar: u.bar, at: u.bar <= 1 ? 0 : u.start, text: kind === "meter" ? (inside?.text ?? "4/4") : inside ? keyShort(inside.text) : "" });
  }

  const colour = kind === "meter" ? "var(--md-gold)" : "var(--md-teal)";
  const typeX = typing ? Math.max(0, Math.min(xOf(p, v, typing.at), width - 150)) : 0;
  return (
    <div
      ref={laneRef}
      data-testid={`${kind}-lane-body`}
      role={row.open ? "group" : undefined}
      aria-label={row.open ? `${kind === "meter" ? "Time signature" : "Key"} lane: ${blocks.map((b) => b.words).join("; ") || "no key set"}` : undefined}
      style={{ position: "absolute", inset: 0 }}
      onDoubleClick={(e) => {
        if (!row.open || e.target !== e.currentTarget) return;
        typeAt(localXY(e).x);
      }}
    >
      {blocks.map((b, i) => {
        const x0 = Math.max(-2, xOf(p, v, b.at));
        const x1 = Math.min(width + 2, xOf(p, v, b.end));
        if (x1 < 0 || x0 > width) return null;
        const w = Math.max(6, x1 - x0 - 2);
        const text = kind === "key" && w < 64 ? keyShort(b.text) : b.text;
        if (!row.open) {
          return (
            <span key={b.id} aria-hidden="true" style={{ position: "absolute", left: x0 + 1, width: w, top: 2, height: row.h - 4, boxSizing: "border-box", borderLeft: `2px solid ${colour}`, background: `color-mix(in srgb, ${colour} 16%, transparent)`, color: "var(--md-text-2)", font: "calc(9px * var(--md-type, 1)) var(--md-mono)", lineHeight: `${row.h - 4}px`, paddingLeft: 3, overflow: "hidden", whiteSpace: "nowrap", pointerEvents: "none" }}>{text}</span>
          );
        }
        return (
          <button
            key={b.id}
            data-block={b.id}
            data-testid={`${kind}-block-${i}`}
            aria-label={`${b.words}. Enter retypes it${b.first && kind === "meter" ? "" : ", Delete takes it away"}.`}
            aria-pressed={sel === b.id}
            title={b.words}
            onClick={() => setSel(b.id)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              // A double-click on a later bar of the block starts a new block there.
              const rc = laneRef.current!.getBoundingClientRect();
              const t = Math.max(0, tAt(p, v, e.clientX - rc.left));
              const u = barUnder(p, t);
              if ((kind === "meter" ? u.bar === b.bar : u.start === b.at) || (b.first && u.bar <= 1)) retype(b);
              else props.onTyping({ id: null, bar: u.bar, at: u.start, text: kind === "meter" ? b.text : keyShort(b.text) });
            }}
            onKeyDown={(e) => key(e, i)}
            style={{ position: "absolute", left: x0 + 1, width: w, top: 14, height: row.h - 17, boxSizing: "border-box", padding: "0 6px", borderRadius: 4, border: `${sel === b.id ? 2 : 1}px solid ${sel === b.id ? "var(--md-outline)" : colour}`, borderLeftWidth: 3, borderLeftColor: colour, background: `color-mix(in srgb, ${colour} ${sel === b.id ? 30 : 18}%, var(--md-surface-1))`, color: "var(--md-text)", font: "600 calc(11px * var(--md-type, 1)) var(--md-sans)", textAlign: "left", overflow: "hidden", whiteSpace: "nowrap", cursor: "pointer", textDecoration: sel === b.id ? "underline" : "none" }}
          >{text}</button>
        );
      })}
      {row.open && typing && (
        <input
          autoFocus
          data-testid={`${kind}-input`}
          aria-label={kind === "meter" ? `Time signature from bar ${barName(Math.max(1, typing.bar))}, as a fraction such as 3/4` : `Key ${typing.at === 0 ? "from the start" : `from bar ${barName(typing.bar)}`}, such as Am or E♭ major; none for no key`}
          placeholder={kind === "meter" ? "3/4" : "Am"}
          defaultValue={typing.text}
          onFocus={(e) => e.currentTarget.select()}
          style={{ position: "absolute", left: typeX, top: 13, height: row.h - 16, width: 140, boxSizing: "border-box", font: "calc(12px * var(--md-type, 1)) var(--md-mono)", color: "var(--md-text)", background: "var(--md-surface-3)", border: "1px solid var(--md-outline)", borderRadius: 4, padding: "0 6px", zIndex: 2 }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              refocusAt.current = typing.at;
              commit(e.currentTarget.value);
            } else if (e.key === "Escape") {
              done.current = true;
              refocusAt.current = typing.at;
              props.onTyping(null);
            }
          }}
          onBlur={(e) => commit(e.currentTarget.value)}
        />
      )}
    </div>
  );
}

/** What the slim header says: the time signature or key at the playhead. */
export function blockSummary(p: Project, kind: BlockKind, t: number): string {
  const all = blocksOf(p, kind, Math.max(projectLength(p), t + 1));
  const b = all.find((x) => x.at <= t && t < x.end) ?? (kind === "meter" ? all[all.length - 1] : undefined);
  return b ? (kind === "key" ? keyShort(b.text) : b.text) : "—";
}
