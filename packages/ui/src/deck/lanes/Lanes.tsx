// The lanes above the Deck's channels (owner's notes, 2026-12-10), stacked under the ruler from the
// top: tempo, time signature, swing, key, chords, then the melody lanes. Each is slim until a click
// opens it, one at a time; a click anywhere else, or Esc, closes it again. Each lane has its own
// colour from the palette, and its name is always written beside it, so colour is never the only
// cue. The names column holds what each open lane takes typed in: the starting tempo, time
// signature, swing and key (the initial conditions), + to type a block from the playhead, and a
// melody lane's label, Import MIDI, another lane and Remove.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { addMelodyLane, barOfBeat, barStart, beatAt, beatTime, KEY_NAMES, melodiesOf, nodesOf, posBeat, removeMelodyLane, renameMelodyLane, swingNodesOf, tempoCurve, type Edit, type Project } from "@md/project";
import { LANE_COLOUR, laneRows, tAt, topH, type DeckView, type LaneRow } from "../geometry.ts";
import { ChordLane, chordSummary, type ChordTyping } from "../ChordLane.tsx";
import { BlockLane, blockSummary, type BlockTyping } from "./BlockLane.tsx";
import { MelodyLane } from "./MelodyLane.tsx";
import { SwingLane, swingSummary } from "./SwingLane.tsx";
import { TempoLane, tempoSummary } from "./TempoLane.tsx";
import { act, type GridEdit, type LaneBodyProps } from "./common.ts";

/** What the names column and the lanes share: typing a block, begun from either. */
export interface LanesShared {
  readonly meter: BlockTyping | null;
  setMeter(t: BlockTyping | null): void;
  readonly key: BlockTyping | null;
  setKey(t: BlockTyping | null): void;
  readonly chord: ChordTyping | null;
  setChord(t: ChordTyping | null): void;
}

export function useLanesShared(): LanesShared {
  const [meter, setMeter] = useState<BlockTyping | null>(null);
  const [key, setKey] = useState<BlockTyping | null>(null);
  const [chord, setChord] = useState<ChordTyping | null>(null);
  return { meter, setMeter, key, setKey, chord, setChord };
}

export interface LanesProps {
  readonly project: Project;
  readonly view: DeckView;
  readonly width: number;
  onEdit(label: string, edit: (p: Project) => Edit): string | null;
  onView(next: DeckView): void;
  onSay(text: string, refusal?: boolean): void;
  onGridEdit?(change: GridEdit): void;
  /** A MIDI file for a melody lane: fills lane `id`, or with null makes a new lane from it. */
  onMelodyMidi?(id: string | null, file: File): void;
  onHint(text: string | null): void;
  /** A click on a lane places the playhead. */
  onLocate?(t: number): void;
  onDraft(p: Project | null): void;
  readonly shared: LanesShared;
}

/** Each lane's Guide entry. */
const GUIDE_KEY: Readonly<Record<LaneRow["kind"], string>> = { tempo: "lane-tempo", meter: "lane-meter", swing: "lane-swing", key: "lane-key", chords: "chord-lane", melody: "lane-melody" };

/** A number typed into a lane's name: committed on Return or when focus leaves; Esc puts it back. */
function LaneNumber({ value, label, width, step, onCommit, testid }: { value: number; label: string; width: number; step: number; onCommit(v: number): void; testid: string }) {
  return (
    <input key={value} type="number" className="md-grid-num" data-testid={testid} aria-label={label} title={label} step={step} defaultValue={value} style={{ width }}
      onBlur={(e) => {
        const v = e.currentTarget.value.trim() === "" ? NaN : Number(e.currentTarget.value);
        if (Number.isFinite(v) && v !== value) onCommit(v);
        e.currentTarget.value = String(value);
      }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = String(value); e.currentTarget.blur(); } }} />
  );
}

/** The value a lane's name shows beside it: what holds at the playhead. */
function summary(p: Project, row: LaneRow, at: number): string {
  switch (row.kind) {
    case "tempo":
      return tempoSummary(p, at).replace(" bpm", "");
    case "meter":
      return blockSummary(p, "meter", at);
    case "swing":
      return swingSummary(p, at);
    case "key":
      return blockSummary(p, "key", at);
    case "chords":
      return chordSummary(p, at);
    case "melody": {
      const n = melodiesOf(p).find((m) => m.id === row.melody)?.notes.length ?? 0;
      return n ? `${n} ${n === 1 ? "note" : "notes"}` : "";
    }
  }
}

/** The names column's part for the lanes: one name per lane at the lane's height. */
export function LaneHeaders(props: LanesProps) {
  const { project: p, view: v } = props;
  const rows = laneRows(p, v);
  return (
    <>
      {rows.map((row) => (
        <LaneHeader key={row.id} {...props} row={row} />
      ))}
    </>
  );
}

function LaneHeader(props: LanesProps & { row: LaneRow }) {
  const { project: p, view: v, row } = props;
  const col = `var(${LANE_COLOUR[row.kind]})`;
  const value = summary(p, row, v.playhead);
  const toggle = () => props.onView({ ...v, lane: row.open ? null : row.id });
  const file = useRef<HTMLInputElement>(null);
  const e = (c: GridEdit) => props.onGridEdit?.(c);
  const g = p.grid;
  let controls: ReactNode = null;
  if (row.open) {
    if (row.kind === "tempo") {
      const start = Math.round(tempoCurve(p, Math.max(0, Math.round(beatTime(p, posBeat(p, 0))))) * 10) / 10;
      const n = nodesOf(p).length;
      const follows = g.beats !== null ? (g.follows ? `beat of ${g.follows}` : "set by hand") : n ? "set by hand" : "straight";
      controls = (
        <>
          <span data-testid="grid-follows" role="note" aria-label={`Grid: ${follows}`} style={{ color: "var(--md-text-2)" }}>{follows}</span>
          <label style={{ display: "inline-flex", gap: 2, alignItems: "center" }}>
            <LaneNumber value={start} label={g.beats !== null || n ? "The tempo at bar 1 in bpm; typing one makes the grid straight" : "The tempo in bpm"} width={46} step={0.1} testid="grid-bpm" onCommit={(x) => e({ bpm: x })} />bpm
          </label>
          <span style={{ color: "var(--md-text-3)" }}>{n ? `${n} ${n === 1 ? "node" : "nodes"}` : "no nodes"} · K adds</span>
        </>
      );
    } else if (row.kind === "meter") {
      const m = g.meter ?? { beats: 4, unit: 4 };
      controls = (
        <span style={{ display: "inline-flex", gap: 1, alignItems: "center" }}>
          <LaneNumber value={m.beats} label="Beats in a bar, from the start" width={26} step={1} testid="grid-beats" onCommit={(x) => e({ meter: { beats: x, unit: m.unit } })} />/
          <select className="md-grid-num" aria-label="The note that is one beat, from the start" data-testid="grid-unit" value={m.unit} onChange={(x) => e({ meter: { beats: m.beats, unit: Number(x.currentTarget.value) } })}>
            {[2, 4, 8].map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
          <button className="md-mini" data-testid="meter-add" aria-label="Type a time signature from the bar at the playhead" title="Type a time signature from the bar at the playhead" style={{ height: 16, marginLeft: 4 }} onClick={() => props.shared.setMeter(startAt(p, v.playhead, "meter"))}>+</button>
        </span>
      );
    } else if (row.kind === "swing") {
      const n = swingNodesOf(p).length;
      controls = (
        <>
          <label style={{ display: "inline-flex", gap: 2, alignItems: "center" }}>start
            <LaneNumber value={Math.round(g.swing * 1000) / 10} label="Swing from the start in %, 50 straight to 75; typing one makes it the same everywhere" width={40} step={0.5} testid="grid-swing" onCommit={(x) => e({ swing: x })} />%
          </label>
          <span style={{ color: "var(--md-text-3)" }}>{n ? `${n} ${n === 1 ? "node" : "nodes"}` : "click to add"}</span>
        </>
      );
    } else if (row.kind === "key") {
      controls = (
        <span style={{ display: "inline-flex", gap: 2, alignItems: "center" }}>
          <select className="md-grid-num" aria-label="Key from the start" data-testid="grid-key" value={g.key ?? ""} onChange={(x) => e({ key: x.currentTarget.value || null })} style={{ maxWidth: 76 }}>
            <option value="">No key</option>
            {KEY_NAMES.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <button className="md-mini" data-testid="key-add" aria-label="Type a key from the bar at the playhead" title="Type a key from the bar at the playhead" style={{ height: 16 }} onClick={() => props.shared.setKey(startAt(p, v.playhead, "key"))}>+</button>
        </span>
      );
    } else if (row.kind === "chords") {
      controls = (
        <button className="md-mini" data-testid="chord-type" aria-label="Type chords at the playhead" title="Type chords from the bar at the playhead" style={{ height: 16, width: "auto", padding: "0 6px" }} onClick={() => props.shared.setChord({ at: v.playhead, id: null })}>+ type</button>
      );
    } else {
      const lane = melodiesOf(p).find((m) => m.id === row.melody) ?? null;
      controls = (
        <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "stretch", marginTop: 2 }}>
          {lane && (
            <input key={lane.name} className="md-grid-num" data-testid="melody-name" aria-label="The melody lane's label" defaultValue={lane.name} maxLength={40} style={{ width: "100%", boxSizing: "border-box" }}
              onBlur={(x) => {
                const t = x.currentTarget.value.trim();
                if (t === lane.name) return;
                if (!act({ project: p, onEdit: props.onEdit, onSay: props.onSay }, `Rename melody lane · ${t}`, (q) => renameMelodyLane(q, lane.id, t))) x.currentTarget.value = lane.name;
              }}
              onKeyDown={(x) => { x.stopPropagation(); if (x.key === "Enter") x.currentTarget.blur(); if (x.key === "Escape") { x.currentTarget.value = lane.name; x.currentTarget.blur(); } }} />
          )}
          <button className="md-mini" data-testid="melody-import" title="Fill this lane from a MIDI file's notes" style={{ width: "auto", height: 18, padding: "0 6px" }} onClick={() => file.current?.click()}>Import MIDI</button>
          <input ref={file} type="file" accept=".mid,.midi,audio/midi" hidden data-testid="melody-file" onChange={(x) => { const f = x.target.files?.[0]; x.target.value = ""; if (f) props.onMelodyMidi?.(lane?.id ?? null, f); }} />
          <button className="md-mini" data-testid="melody-add" title="Another melody lane under this one" style={{ width: "auto", height: 18, padding: "0 6px" }}
            onClick={() => {
              const r = addMelodyLane(p);
              if (act({ project: p, onEdit: props.onEdit, onSay: props.onSay }, `Melody lane · ${r.ok ? (melodiesOf(r.project).at(-1)?.name ?? "") : ""}`.trim(), (q) => addMelodyLane(q)) && r.ok && r.id) props.onView({ ...v, lane: `melody:${r.id}` });
            }}>+ melody lane</button>
          {lane && (
            <button className="md-mini" data-testid="melody-remove" title="Take this melody lane away" style={{ width: "auto", height: 18, padding: "0 6px" }}
              onClick={() => {
                if (act({ project: p, onEdit: props.onEdit, onSay: props.onSay }, `Remove melody lane · ${lane.name}`, (q) => removeMelodyLane(q, lane.id), `${lane.name} is gone. ⌘Z undoes.`)) props.onView({ ...v, lane: null });
              }}>Remove</button>
          )}
        </div>
      );
    }
  }
  return (
    <div
      data-lane-id={row.id}
      data-guide={GUIDE_KEY[row.kind]}
      data-testid={`lane-head-${row.id}`}
      style={{ position: "absolute", top: row.y, height: row.h, left: 0, right: 0, boxSizing: "border-box", borderLeft: `4px solid ${col}`, borderBottom: `1px solid ${row.open ? "var(--md-line)" : "color-mix(in srgb, var(--md-line) 60%, transparent)"}`, background: row.open ? `color-mix(in srgb, ${col} 9%, var(--md-bg))` : "var(--md-bg)", padding: "0 4px 0 5px", overflow: "hidden", fontSize: "calc(10.5px * var(--md-type, 1))", display: "flex", flexDirection: "column", gap: row.kind === "tempo" || row.kind === "swing" ? 4 : 1 }}
    >
      <button
        className="md-lane-name"
        data-testid={`lane-${row.id}`}
        aria-expanded={row.open}
        aria-label={`${row.name} lane${value ? `: ${row.kind === "tempo" ? `${value} bpm` : value}` : ""}. ${row.open ? "Close it" : "Open it"}.`}
        title={`${row.name}${value && row.kind !== "melody" ? `, at the playhead: ${row.kind === "tempo" ? `${value} bpm` : value}` : ""}. Click to ${row.open ? "close" : "open"} the lane.`}
        onClick={toggle}
        style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4, width: "100%", height: 13, flex: "none", padding: 0, border: "none", background: "transparent", color: row.open ? "var(--md-text)" : "var(--md-text-2)", font: `${row.open ? 700 : 600} 10px var(--md-sans)`, cursor: "pointer", textAlign: "left" }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.name}</span>
        <span style={{ font: "calc(9.5px * var(--md-type, 1)) var(--md-mono)", color: col, whiteSpace: "nowrap" }}>{row.kind === "melody" && !row.open ? "" : value}</span>
      </button>
      {controls && <div style={{ display: "flex", flexDirection: row.kind === "tempo" || row.kind === "swing" ? "column" : "row", alignItems: row.kind === "melody" ? "stretch" : "flex-start", gap: 3 }}>{controls}</div>}
    </div>
  );
}

/** Typing a block from the bar at t. */
function startAt(p: Project, t: number, kind: "meter" | "key"): BlockTyping {
  const { bar } = barOfBeat(p, Math.floor(beatAt(p, Math.max(0, t)) + 1e-9));
  return { id: null, bar, at: bar <= 1 ? 0 : Math.max(0, Math.round(beatTime(p, barStart(p, bar)))), text: kind === "meter" ? blockSummary(p, "meter", t) : "" };
}

/** The lanes themselves, over the canvas under the ruler: one body per lane at its height. */
export function LaneBodies(props: LanesProps) {
  const { project: p, view: v, width } = props;
  const rows = laneRows(p, v);
  // A click anywhere but the open lane (its body or its name) closes it.
  const live = useRef(props);
  live.current = props;
  const pressed = useRef(0);
  useEffect(() => {
    const id = v.lane;
    if (!id) return;
    const onClick = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest(`[data-lane-id="${CSS.escape(id)}"]`)) return;
      const q = live.current;
      if (q.view.lane === id) q.onView({ ...q.view, lane: null });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [v.lane]);
  const body = (row: LaneRow): ReactNode => {
    const b: LaneBodyProps = { project: p, view: v, row, width, onEdit: props.onEdit, onView: props.onView, onSay: props.onSay, onHint: props.onHint, onDraft: props.onDraft };
    switch (row.kind) {
      case "tempo":
        return <TempoLane {...b} />;
      case "swing":
        return <SwingLane {...b} />;
      case "meter":
        return <BlockLane {...b} kind="meter" typing={props.shared.meter} onTyping={props.shared.setMeter} />;
      case "key":
        return <BlockLane {...b} kind="key" typing={props.shared.key} onTyping={props.shared.setKey} />;
      case "chords":
        return <ChordLane {...b} typing={props.shared.chord} onTyping={props.shared.setChord} />;
      case "melody":
        return <MelodyLane {...b} />;
    }
  };
  return (
    <div data-testid="lanes" style={{ position: "absolute", left: 0, right: 0, top: 0, height: topH(p, v), pointerEvents: "none", zIndex: 2 }}>
      {rows.map((row) => (
        <div
          key={row.id}
          data-lane-id={row.id}
          data-guide={GUIDE_KEY[row.kind]}
          data-testid={`lane-body-${row.id}`}
          aria-hidden={row.open ? undefined : true}
          onPointerDown={(e) => { pressed.current = e.clientX; }}
          onClick={(e) => {
            // A click on a lane's timeline places the playhead too (owner's notes, 2026-12-21).
            const t = tAt(p, v, e.clientX - e.currentTarget.getBoundingClientRect().left);
            if (!row.open) props.onView({ ...v, lane: row.id });
            const field = e.target instanceof Element && e.target.closest("input, select, textarea");
            if (e.detail > 0 && !field && Math.abs(e.clientX - pressed.current) < 4) props.onLocate?.(Math.max(0, t));
          }}
          style={{ position: "absolute", left: 0, right: 0, top: row.y, height: row.h - 1, overflow: "hidden", pointerEvents: "auto", cursor: row.open ? undefined : "pointer", background: row.open ? `color-mix(in srgb, var(${LANE_COLOUR[row.kind]}) 4%, transparent)` : undefined }}
        >
          {body(row)}
        </div>
      ))}
    </div>
  );
}
