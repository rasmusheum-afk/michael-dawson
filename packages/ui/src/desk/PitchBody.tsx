// Pitch's window (docs/spec/modules/pitch.md; pp. 52–56). Time across in source samples, pitch up
// the side with note names. Drawn: the raw pitch (thin grey), the average pitch (medium), each
// note as a bar at its sung pitch, its target as a bold line, and the gap between them as a shaded
// ribbon. Unvoiced stretches are grey gaps and are never shifted. Every note carries a chip with
// the source of its target (♯ 12TET, C chord, ✎ by hand) and its correction in cents; a target off
// the piano keys gets a hue, a chevron and its signed cents, so colour is never the only cue.
// Click a note to select it; ← → move between notes. Drag a note up or down to move its target
// (it snaps to semitones; ⌥ frees it to cents, ⇧ is one-tenth speed). Keys: ↑↓ a semitone, ⇧↑↓
// 1¢, ⌥↑↓ 10¢, ⌘↑↓ an octave, Q snaps to the nearest semitone, M leaves the note as sung, R
// resets it to the automatic result, ⇧R removes every note set by hand. The Target field types
// "Eb4", "Eb4 −14¢" or "+12¢". Every change is one named step; no Apply.
import { useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { auxNode } from "@md/graph";
import { refuse, setPitch, type PitchManual, type PitchModule } from "@md/project";
import type { PitchView } from "./Desk.tsx";
import { NumberField, STATE_TEXT, type WinProps } from "./windows.tsx";
import { rove } from "./BloomBody.tsx";

const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"] as const;
const SOURCE_CHIP = { tet: "♯", chord: "C", manual: "✎", left: "✎" } as const;
const SOURCE_WORDS = { tet: "nearest semitone", chord: "chord tone", manual: "set by hand", left: "left as sung" } as const;
/** The highest target a note can take (G9) and the lowest (C−1), in cents. */
const TOP = 12_700;
/** Pointer travel below which a press is a click, not a drag. */
const CLICK_PX = 4;

/** "A3", or "A3 +14¢" off the key. */
export function noteName(cents: number): string {
  const k = Math.round(cents / 100);
  const off = Math.round(cents - k * 100);
  const name = `${NAMES[((k % 12) + 12) % 12]}${Math.floor(k / 12) - 1}`;
  return off === 0 ? name : `${name} ${off > 0 ? "+" : "−"}${Math.abs(off)}¢`;
}

/** Signed cents in words for a label: "+30¢", "−4¢", "0¢". */
const signed = (c: number) => {
  const r = Math.round(c);
  return r === 0 ? "0¢" : `${r > 0 ? "+" : "−"}${Math.abs(r)}¢`;
};

/** A typed target: a note name with an optional octave and cents ("Eb4", "F#3 -14¢"), or cents
 *  relative to the current target ("+12¢", "-30"). Null when it does not read. */
export function parseTarget(text: string, current: number): number | null {
  const s = text.trim().replace(/−/g, "-").replace(/♯/g, "#").replace(/♭/g, "b");
  const rel = /^([+-]\d+(?:\.\d+)?)\s*¢?$/.exec(s);
  if (rel) return current + Number(rel[1]);
  const m = /^([A-Ga-g])([#b]?)(-?\d+)?\s*(?:([+-]\d+(?:\.\d+)?)\s*¢?)?$/.exec(s);
  if (!m) return null;
  const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1]!.toLowerCase() as "c"]!;
  const acc = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
  // Without an octave, the one nearest the current target.
  const pc = base + acc;
  let key: number;
  if (m[3] !== undefined) key = (Number(m[3]) + 1) * 12 + pc;
  else {
    const near = Math.round(current / 100);
    key = near + ((((pc - near) % 12) + 18) % 12) - 6;
  }
  return key * 100 + (m[4] ? Number(m[4]) : 0);
}

export function PitchBody(p: WinProps & { m: PitchModule }) {
  const t = p.track;
  const v: PitchView | null = p.pitchView?.(t.id, p.m.id) ?? null;
  const st = p.renderState(auxNode(t.id));
  const [sel, setSel] = useState<number | null>(null);
  const [live, setLive] = useState<{ i: number; cents: number } | null>(null);
  const drag = useRef<{ i: number; y0: number; c0: number; moved: boolean } | null>(null);
  const W = 640;
  const H = 260;
  const KEYS = 34;
  const no = (why: string) => p.onEdit(`Pitch · ${t.name}`, () => refuse(why));
  const edit = (label: string, manual: readonly PitchManual[]) => p.onEdit(`${label} · ${t.name}`, (q) => setPitch(q, t.id, p.m.id, { manual: [...manual] }));

  // The last render's notes, with targets set by hand since then shown at once (the render follows).
  const notes = (v?.notes ?? []).map((n) => {
    const x = p.m.manual.find((e) => e.at >= n.start && e.at < n.end);
    if (!x) return n.source === "manual" || n.source === "left" ? { ...n, target: Math.round(n.pitch / 100) * 100, source: "tet" as const } : n;
    return x.cents === null ? { ...n, target: n.pitch, source: "left" as const } : { ...n, target: x.cents, source: "manual" as const };
  });
  const note = sel !== null ? notes[sel] : undefined;
  // The manual entry that lands in a note, if any; a new one goes to the note's middle.
  const entryOf = (i: number) => {
    const n = notes[i]!;
    return p.m.manual.findIndex((x) => x.at >= n.start && x.at < n.end);
  };
  const setTarget = (i: number, cents: number | null, label: string) => {
    const n = notes[i];
    if (!n) return;
    const k = entryOf(i);
    const at = k >= 0 ? p.m.manual[k]!.at : Math.round((n.start + n.end) / 2);
    const next = p.m.manual.filter((_, j) => j !== k);
    const c = cents === null ? null : Math.round(Math.min(TOP, Math.max(0, cents)) * 10) / 10;
    edit(label, [...next, { at, cents: c }].sort((a, b) => a.at - b.at));
  };
  const reset = (i: number) => {
    const k = entryOf(i);
    if (k < 0) return no("That note already follows the automatic result.");
    edit("Reset pitch target", p.m.manual.filter((_, j) => j !== k));
  };

  if (!v) {
    return (
      <div className="md-pitch">
        <Controls {...p} />
        <p className={`md-state-line md-${st}`} role="status" data-testid="pitch-state">{st === "solid" ? "No audio to read pitch from yet." : STATE_TEXT[st]}</p>
      </div>
    );
  }

  // The view: the clip across, the sung and target pitches up the side with a little room.
  let lo = Infinity;
  let hi = -Infinity;
  for (const n of notes) {
    lo = Math.min(lo, n.pitch, n.target);
    hi = Math.max(hi, n.pitch, n.target);
  }
  for (let k = 0; k < v.avg.length; k++) {
    if (!v.voiced[k]) continue;
    lo = Math.min(lo, v.raw[k]!);
    hi = Math.max(hi, v.raw[k]!);
  }
  if (!Number.isFinite(lo)) {
    lo = 4_800;
    hi = 7_200;
  }
  const mid = (lo + hi) / 2;
  const span = Math.max(1_200, hi - lo + 400);
  const c0 = Math.floor((mid - span / 2) / 100) * 100;
  const c1 = Math.ceil((mid + span / 2) / 100) * 100;
  const sx = (s: number) => KEYS + ((s - v.clipFrom) / Math.max(1, v.clipTo - v.clipFrom)) * (W - KEYS);
  const cy = (c: number) => H - ((c - c0) / (c1 - c0)) * H;
  const frameAt = (k: number) => v.origin + k * v.hop;
  const pxPerCent = H / (c1 - c0);

  // Traces: broken at unvoiced frames.
  const trace = (a: Float32Array) => {
    let d = "";
    let pen = false;
    for (let k = 0; k < a.length; k++) {
      if (!v.voiced[k] || a[k]! <= 0) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${sx(frameAt(k) + v.hop / 2).toFixed(1)} ${cy(a[k]!).toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  // Unvoiced stretches inside the clip, as grey gaps.
  const gaps: { a: number; b: number }[] = [];
  for (let k = 0; k < v.voiced.length; k++) {
    if (v.voiced[k]) continue;
    const a = frameAt(k);
    const last = gaps[gaps.length - 1];
    if (last && last.b === a) last.b = a + v.hop;
    else gaps.push({ a, b: a + v.hop });
  }

  const down = (i: number) => (e: RPointerEvent<SVGGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.ownerSVGElement?.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSel(i);
    drag.current = { i, y0: e.clientY, c0: notes[i]!.target, moved: false };
  };
  const move = (e: RPointerEvent<SVGGElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientY - d.y0) < CLICK_PX) return;
    d.moved = true;
    const rc = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const scale = H / rc.height;
    let c = d.c0 - ((e.clientY - d.y0) * scale * (e.shiftKey ? 0.1 : 1)) / pxPerCent;
    if (!e.altKey) c = Math.round(c / 100) * 100;
    setLive({ i: d.i, cents: Math.min(TOP, Math.max(0, c)) });
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved && live && live.i === d.i && live.cents !== d.c0) setTarget(d.i, live.cents, "Pitch target");
    setLive(null);
  };

  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    // Typing in a field stays in the field.
    if ((e.target as HTMLElement).closest("input, select, textarea")) return;
    const cmd = e.metaKey || e.ctrlKey;
    const letter = !cmd && !e.altKey ? e.key.toLowerCase() : "";
    // The window's letters never reach the Deck behind it, chosen note or not.
    if (letter === "q" || letter === "m" || letter === "r") {
      e.preventDefault();
      e.stopPropagation();
      if (letter === "r" && e.shiftKey) {
        if (p.m.manual.length === 0) no("No note is set by hand.");
        else edit("Remove pitch edits", []);
        return;
      }
      if (sel === null || !note) return no("Pick a note first: click it, or press → to step through the notes.");
      if (letter === "q") setTarget(sel, Math.round(note.target / 100) * 100, "Snap pitch target");
      else if (letter === "m") setTarget(sel, null, "Leave note as sung");
      else reset(sel);
      return;
    }
    if (notes.length === 0) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const d = e.key === "ArrowRight" ? 1 : -1;
      setSel((s) => (s === null ? (d > 0 ? 0 : notes.length - 1) : Math.min(notes.length - 1, Math.max(0, s + d))));
      return;
    }
    if (sel === null || !note) return;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const s = e.key === "ArrowUp" ? 1 : -1;
      const step = cmd ? 1_200 : e.shiftKey ? 1 : e.altKey ? 10 : 100;
      // A semitone step lands on the grid; cents steps keep the offset.
      const next = step === 100 ? Math.round(note.target / 100) * 100 + s * 100 : note.target + s * step;
      setTarget(sel, next, "Pitch target");
    } else if (e.key === "Escape") {
      e.stopPropagation();
      setSel(null);
    }
  };

  // Grid lines: every semitone faint, every C labelled.
  const grid = [];
  for (let c = c0; c <= c1; c += 100) {
    const k = c / 100;
    const isC = ((k % 12) + 12) % 12 === 0;
    const black = [1, 3, 6, 8, 10].includes(((k % 12) + 12) % 12);
    grid.push(
      <g key={c}>
        <rect x={0} y={cy(c + 50)} width={KEYS - 4} height={pxPerCent * 100} fill={black ? "var(--md-surface-1)" : "var(--md-surface-3)"} opacity={black ? 1 : 0.55} />
        <line x1={KEYS} x2={W} y1={cy(c)} y2={cy(c)} stroke="var(--md-line)" strokeWidth={isC ? 1 : 0.5} opacity={isC ? 0.9 : 0.4} />
        {isC && <text x={3} y={cy(c) + 3.5} fontSize={9} fill="var(--md-text-2)">{noteName(c)}</text>}
      </g>,
    );
  }

  return (
    <div className="md-pitch" onKeyDown={key}>
      <Controls {...p} />
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        className="md-pitch-graph"
        role="group"
        aria-label={`Pitch of ${t.name}: ${notes.length} note${notes.length === 1 ? "" : "s"}. Arrow keys pick and move a note.`}
        data-testid="pitch-graph"
        data-guide="pitch-graph"
        style={{ display: "block", background: "var(--md-bg)", borderRadius: 6, userSelect: "none", touchAction: "none" }}
        tabIndex={0}
        onPointerDown={(e) => e.target === e.currentTarget && setSel(null)}
      >
        {grid}
        {gaps.map((g, i) => <rect key={i} x={sx(g.a)} width={Math.max(0.5, sx(g.b) - sx(g.a))} y={0} height={H} fill="var(--md-text-dim)" opacity={0.12} data-unvoiced="" />)}
        {notes.map((n, i) => {
          const target = live?.i === i ? live.cents : n.target;
          const x0 = sx(n.start);
          const x1 = Math.max(x0 + 2, sx(n.end));
          const off = target - Math.round(target / 100) * 100;
          const onKey = Math.abs(off) < 0.5;
          const moveC = target - n.pitch;
          const hue = n.source === "left" ? "var(--md-text-3)" : onKey ? "var(--md-text)" : off < 0 ? "var(--md-gold)" : "var(--md-orange)";
          const chosen = sel === i;
          return (
            <g
              key={i}
              role="button"
              aria-pressed={chosen}
              aria-label={`Note ${i + 1}: sung ${noteName(n.pitch)}, target ${noteName(target)} (${SOURCE_WORDS[n.source]}), ${signed(moveC)}`}
              data-testid={`pitch-note-${i}`}
              data-source={n.source}
              data-target={target}
              style={{ cursor: "ns-resize" }}
              onPointerDown={down(i)}
              onPointerMove={move}
              onPointerUp={up}
              onLostPointerCapture={up}
            >
              <rect x={x0} y={Math.min(cy(n.pitch), cy(target)) - 1} width={x1 - x0} height={Math.max(2, Math.abs(cy(n.pitch) - cy(target))) + 2} fill={hue} opacity={0.16} />
              <rect x={x0} y={cy(n.pitch) - 3} width={x1 - x0} height={6} rx={2} fill="var(--md-surface-3)" fillOpacity={0.45} stroke={chosen ? "var(--md-outline)" : "var(--md-line)"} strokeWidth={chosen ? 1.5 : 1} />
              <line x1={x0} x2={x1} y1={cy(target)} y2={cy(target)} stroke={hue} strokeWidth={2.6} strokeDasharray={n.source === "left" ? "3 3" : undefined} />
              <text x={x0 + 2} y={cy(target) - 5} fontSize={9} fill={hue}>
                {SOURCE_CHIP[n.source]} {onKey ? "" : `${off > 0 ? "▲" : "▼"}${signed(off)} `}{signed(moveC)}
              </text>
            </g>
          );
        })}
        <g pointerEvents="none">
          <path d={trace(v.raw)} fill="none" stroke="var(--md-text-3)" strokeWidth={0.8} data-testid="pitch-raw" />
          <path d={trace(v.avg)} fill="none" stroke="var(--md-text-2)" strokeWidth={1.6} data-testid="pitch-avg" />
        </g>
      </svg>
      <span aria-live="polite" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }} data-testid="pitch-said">
        {note && sel !== null ? `Note ${sel + 1}: sung ${noteName(note.pitch)}, target ${noteName(live?.i === sel ? live.cents : note.target)}, ${SOURCE_WORDS[note.source]}.` : ""}
      </span>
      {note && sel !== null && <Inspector {...p} note={{ ...note, target: live?.i === sel ? live.cents : note.target }} index={sel} onTarget={(c) => setTarget(sel, c, "Pitch target")} onReset={() => reset(sel)} onLeave={() => setTarget(sel, null, "Leave note as sung")} />}
      <p className={`md-state-line md-${st}`} role="status" data-testid="pitch-state">
        {STATE_TEXT[st]} {notes.length} note{notes.length === 1 ? "" : "s"}, {p.m.manual.length} set by hand.
      </p>
      <p className="md-hint">Click a note, then ↑↓ a semitone, ⇧ 1¢, ⌥ 10¢, ⌘ an octave. Q snaps, M leaves it as sung, R resets it, ⇧R resets every note.</p>
    </div>
  );
}

/** The top bar: target source, Strength and Natural feel. */
function Controls(p: WinProps & { m: PitchModule }) {
  const t = p.track;
  const set = (label: string, patch: Partial<Pick<PitchModule, "strength" | "natural" | "source">>) => p.onEdit(`${label} · ${t.name}`, (q) => setPitch(q, t.id, p.m.id, patch));
  return (
    <div className="md-panel" data-guide="pitch-controls">
      <span role="radiogroup" aria-label="Target source" style={{ display: "inline-flex", gap: 4 }}>
        {(["chromatic", "chords"] as const).map((s, i, all) => (
          <button
            key={s}
            role="radio"
            aria-checked={p.m.source === s}
            tabIndex={p.m.source === s ? 0 : -1}
            onKeyDown={(e) => rove(e, all, i, (x) => set("Pitch source", { source: x }))}
            className="md-wb"
            data-testid={`pitch-source-${s}`}
            onClick={() => p.m.source !== s && set("Pitch source", { source: s })}
          >{s === "chromatic" ? "Chromatic" : "Chords"}</button>
        ))}
      </span>
      <NumberField label="Strength" unit="%" value={p.m.strength * 100} min={0} max={100} refuse onCommit={(x) => set("Pitch strength", { strength: x / 100 })} />
      <NumberField label="Natural feel" unit="%" value={p.m.natural * 100} min={0} max={100} refuse onCommit={(x) => set("Natural feel", { natural: x / 100 })} />
    </div>
  );
}

/** The selected note: its sung pitch, its target (typed), and its source. */
function Inspector(p: WinProps & { note: PitchView["notes"][number]; index: number; onTarget(c: number): void; onReset(): void; onLeave(): void }) {
  const n = p.note;
  return (
    <div className="md-panel" role="group" aria-label={`Note ${p.index + 1}`} data-testid="pitch-inspector" data-guide="pitch-inspector">
      <span>Note {p.index + 1}: sung <b>{noteName(n.pitch)}</b></span>
      <label>
        Target{" "}
        <input
          key={`${p.index}:${n.target}`}
          defaultValue={noteName(n.target)}
          aria-label={`Target of note ${p.index + 1}`}
          data-testid="pitch-target"
          style={{ width: 96 }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            e.stopPropagation();
          }}
          onBlur={(e) => {
            const text = e.target.value;
            if (text.trim() === noteName(n.target)) return;
            const c = parseTarget(text, n.target);
            if (c === null) {
              p.onEdit(`Pitch target · ${p.track.name}`, () => refuse("Type a note such as Eb4 or F♯3 −14¢, or cents such as +12¢."));
              e.target.value = noteName(n.target);
              return;
            }
            p.onTarget(c);
          }}
        />
      </label>
      <span className="md-chip">{SOURCE_CHIP[n.source]} {SOURCE_WORDS[n.source]}</span>
      <button className="md-wb" onClick={p.onLeave} title="M">Leave as sung</button>
      <button className="md-wb" onClick={p.onReset} title="R">Reset</button>
    </div>
  );
}
