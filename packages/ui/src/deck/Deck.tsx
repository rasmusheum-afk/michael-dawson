// The Deck room's timeline (draft pp. 15–21; docs/spec/rooms/deck.md): the Channels column and
// one canvas. One smart tool: the zone under the pointer decides the drag. A drag previews on a
// draft project and becomes one named undo step when released (p. 34). The magnet is on by
// default; ⌘ (Ctrl on Windows and Linux) turns it off while held (p. 19).
import { GainLine } from "./GainLine.tsx";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { freshWheel, wheelIntent } from "./wheel.ts";
import { anyClip, barAndBeat, barName, DEFAULT_FADE_MS, clipEnd, moveClips, moveArea, crossfadeBetween, selectionSet, setCounts, tiersShown, toggleMember, withMates, pullFade, setFade, setClipGainDb, trimEnd, trimStart, type Clip, type CountedNote, type Edit, type Project } from "@md/project";
import { bandH, COLUMN_W, RULER_H, scrollPx, scrollRange, zoomAt, zoomStep, ZOOM_BUTTON, rowAt, rowH, rowY, rowsHeight, scrollRows, snapToLine, magnetStart, tAt, topH, xOf, ROW_H, type DeckView } from "./geometry.ts";
import { paintDeck, readPalette, type PaintInput } from "./paint.ts";
import { cursorFor, FADE_HINTS, XFADE_HINTS, HINTS, zoneAt, type Zone } from "./zones.ts";
import { edgeTarget } from "./edges.ts";
import { ctxChips, ctxTarget } from "./context.ts";
import { MagicCard } from "./MagicCard.tsx";
import { LaneBodies, LaneHeaders, useLanesShared } from "./lanes/Lanes.tsx";
import { KCard, KFlag, type TempoK } from "./lanes/KCard.tsx";
import type { GridEdit } from "./lanes/common.ts";

export type { GridEdit } from "./lanes/common.ts";
export type { TempoK } from "./lanes/KCard.tsx";

export interface DeckProps {
  /** A is held: a click on a channel shows or hides its lanes beneath it (p. 79). */
  readonly aHeld?: boolean;
  onToggleLanes?(trackId: string): void;
  readonly project: Project;
  readonly view: DeckView;
  /** What hovering a clip says: its library file and which use it is ("kick.wav · use 2 of 3", p. 11). */
  clipTitle?(clipId: string): string | null;
  readonly peaks: ReadonlyMap<string, Float32Array>;
  /** Bumped when peaks arrive, so the canvas redraws. */
  readonly peaksVersion: number;
  onView(next: DeckView): void;
  /** Record one named step. Returns the refusal reason, or null when it was applied. */
  onEdit(label: string, edit: (p: Project) => Edit, select?: readonly string[]): string | null;
  onSay(text: string, refusal?: boolean): void;
  onTrack(trackId: string, patch: { mute?: boolean; solo?: boolean }): void;
  /** The channel armed for recording, and how to arm one (pp. 31–32). */
  readonly recArmed?: string | null;
  /** The take being recorded, drawn live. */
  readonly liveTake?: PaintInput["liveTake"];
  onArmRecord?(trackId: string): void;
  /** Switch the set tier (p. 33). */
  onTier?(tier: number): void;
  /** The selected clips' Snap anchors on the timeline (p. 25). */
  readonly anchors?: ReadonlyMap<string, { readonly at: number; readonly user: boolean }>;
  /** While G is held: where Snap would put the selection (p. 25). */
  readonly snap?: { readonly ids: readonly string[]; readonly delta: number; readonly line: number } | null;
  /** A context-strip chip was pressed (p. 22). */
  /** A chip was clicked; ⇧ and ⌥ give its alternatives (p. 22). */
  onChip?(id: string, mods?: { readonly shift: boolean; readonly alt: boolean }): void;
  /** The set whose name the strip asks for after ⌘G, and the answer: a name, or null to keep it. */
  readonly naming?: { readonly id: string; readonly name: string } | null;
  onName?(name: string | null): void;
  /** Whether the click is on, and the grid bar's buttons (p. 24): Grid to beat (⇧ follows
   *  the selected channel), the next doubtful beat, Reset grid and Click. */
  readonly click?: boolean;
  onGrid?(action: GridAction): void;
  /** The grid's typed starting values: tempo, time signature, key, swing. */
  onGridEdit?(change: GridEdit): void;
  /** A MIDI file for a melody lane: fills lane `id`, or with null makes a new lane from it. */
  onMelodyMidi?(id: string | null, file: File): void;
  /** K's pending tempo node, drawn as a marker on the ruler; with ⌘K its card (owner's notes,
   *  2026-12-10). */
  readonly tempoK?: TempoK | null;
  onTempoK?(action: { readonly count: Partial<CountedNote> } | "commit" | "cancel"): void;
  /** Sync by tapping (p. 28): which pass is playing and the taps so far. */
  readonly tapping?: { readonly name: string; readonly pass: "band" | "part"; readonly round: number; readonly band: readonly number[]; readonly part: readonly number[] } | null;
  onTapping?(action: "virtual" | "cancel"): void;
  /** A refused magic crossfade's area, shaken in red for half a second (p. 29). */
  readonly shake?: Flash | null;
  /** Where Space will start when that is not the playhead, and a start marked by ear. */
  readonly returnAt?: number | null;
  readonly markIn?: number | null;
  readonly loop?: { readonly from: number; readonly to: number } | null;
  /** A new magic crossfade's area, glittering for 1.5 s (p. 30). */
  readonly sparkle?: Flash | null;
  /** The magic crossfade whose steps card is open, and the last refusal to mention on it. The
   *  card opens under the strip while that clip is the selection (p. 22). */
  readonly magicCard?: Clip | null;
  readonly magicNote?: string | null;
  /** "How should they meet?" (Clip Desk artifact): two overlapping clips after a trim or a
   *  crossfade drag, offered until anything else changes. */
  readonly seam?: Seam | null;
  /** A trim or a crossfade drag was released: the room offers the seam chip if clips now overlap. */
  onSeam?(left: string, right: string): void;
  /** A click put the playhead here: while playing, playback jumps there. */
  onLocate?(t: number): void;
  /** A highlight was finished: where it starts. */
  onHighlight?(from: number): void;
  /** Processed clips whose cache is out of date (drawn hatched). */
  readonly fxStale?: ReadonlySet<string>;
  /** A floating card over the canvas (the Effects card). */
  readonly overlay?: ReactNode;
  /** The clip or set whose clip gain line is drawn over it while its FX card is open. */
  readonly gainHost?: string | null;
  onMagicStep?(id: string, change: { readonly steps?: { readonly pitch: boolean; readonly phase: boolean; readonly blend: boolean }; readonly capMs?: number } | null): void;
}

/** The Sync by tapping strip at the top of the canvas (p. 28): what is playing, how many taps
 *  each part has, the virtual listener and Cancel. */
function TapStrip(props: DeckProps) {
  const t = props.tapping!;
  const line = t.pass === "band" ? "Listen to the band: tap Space on every beat" : `Now ${t.name} alone: tap Space on the same beats`;
  return (
    <div className="md-glass md-ctx" role="status" aria-live="polite" aria-label="Sync by tapping" data-testid="tap-strip" data-guide="tap-strip" style={{ position: "absolute", right: 6, top: RULER_H + 2, height: 26, boxSizing: "border-box", display: "flex", alignItems: "center", gap: 8, padding: "0 10px", borderRadius: 13, border: "1px solid var(--md-line)", whiteSpace: "nowrap", zIndex: 6 }}>
      <strong style={{ fontSize: "calc(12px * var(--md-type, 1))" }}>Sync by tapping</strong>
      <span style={{ fontSize: "calc(12px * var(--md-type, 1))" }}>{line}{t.round > 0 ? ` (round ${t.round + 1} of 3)` : ""}</span>
      <span data-testid="tap-counts" style={{ fontFamily: "var(--md-mono)", fontSize: "calc(11px * var(--md-type, 1))", color: "var(--md-text-2)" }}>band {t.band.length} · part {t.part.length}</span>
      <button className="md-mini" style={{ ...GRID_BTN }} data-testid="tap-virtual" onClick={() => props.onTapping?.("virtual")}>Let a virtual listener tap</button>
      <button className="md-mini" style={{ ...GRID_BTN }} aria-keyshortcuts="Escape" onClick={() => props.onTapping?.("cancel")}>Cancel <span style={{ color: "var(--md-text-3)" }}>Esc</span></button>
    </div>
  );
}

export type GridAction = "follow" | "doubt" | "reset" | "click";
/** The sparkle or the shake: the area, and when it started (ms on the page's clock) and for how
 *  long it plays. The Deck draws it frame by frame. */
export interface Flash {
  readonly row: number;
  readonly from: number;
  readonly to: number;
  readonly at: number;
  readonly dur: number;
}

/** The seam chip's two clips (left ends inside right) and the project it was offered for: any change since hides it. */
export interface Seam {
  readonly row: number;
  readonly left: string;
  readonly right: string;
  readonly project: Project;
}

/** Grid-bar buttons size to their words, on one line, inside the ruler. */
const GRID_BTN = { width: "auto", height: 18, whiteSpace: "nowrap", padding: "0 8px" } as const;

/** The grid bar at the top right of the canvas, on the ruler (pp. 24–25). */
function GridBar(props: DeckProps) {
  const g = props.project.grid;
  const act = (a: GridAction) => props.onGrid?.(a);
  const n = g.doubt.length;
  return (
    <div role="toolbar" aria-label="Grid" data-testid="grid-bar" data-guide="grid-bar" style={{ position: "absolute", right: 6, top: 3, height: 18, display: "flex", gap: 4, zIndex: 4 }}>
      <button className="md-mini" data-testid="follow" aria-keyshortcuts="Alt+K" title="Listen to the selected clips or set (or the selected channel, or the first) and move the grid so its lines fall on their hits, the tempo and the swing following them beat by beat (⌥K)." onClick={() => act("follow")} style={{ ...GRID_BTN }}>
        {g.conformed ? "Grid to beat again" : "Grid to beat"} <span style={{ color: "var(--md-text-3)" }}>⌥K</span>
      </button>
      {n > 0 && (
        <button className="md-mini" data-testid="doubts" aria-keyshortcuts="N" aria-label={`${n} doubtful ${n === 1 ? "beat" : "beats"}: show the next (N)`} title="Show the next doubtful beat (N)" onClick={() => act("doubt")} style={{ ...GRID_BTN, color: "var(--md-amber)", borderColor: "var(--md-amber)" }}>
          ? {n}
        </button>
      )}
      {(g.beats !== null || g.conformed) && (
        <button className="md-mini" data-testid="reset-grid" title="Return to the straight 100 bpm grid" onClick={() => act("reset")} style={{ ...GRID_BTN }}>
          Reset grid
        </button>
      )}
      <button className="md-mini" data-testid="click" aria-pressed={!!props.click} title="The metronome click on the grid's beats" onClick={() => act("click")} style={{ ...GRID_BTN }}>
        Click
      </button>
    </div>
  );
}

const STRIP_H = 26;

/** The context strip: a small glass bar centred on the selection, 4 px above its top row, or just
 *  under it when the lanes above the channels would be covered; hidden during a drag (p. 22). */
function Strip(props: DeckProps & { width: number; height: number }) {
  const { project: p, view: v } = props;
  const stripRef = useRef<HTMLDivElement>(null);
  const [stripW, setStripW] = useState(0);
  useLayoutEffect(() => {
    const w = stripRef.current?.offsetWidth ?? 0;
    if (w !== stripW) setStripW(w);
  });
  const armedRow = props.recArmed ? p.tracks.findIndex((t) => t.id === props.recArmed) : -1;
  const t = ctxTarget(p, v);
  // The steps card belongs to the one selected magic crossfade (p. 22).
  const steps = props.magicCard?.magic && props.onMagicStep && t.kind === "clips" && t.ids.length === 1 && t.ids[0] === props.magicCard.id ? props.magicCard : null;
  const chips = ctxChips(t, p, v, armedRow >= 0 ? armedRow : null, { stepsOpen: !!steps });
  const naming = props.naming ?? null;
  // The seam chip replaces the strip while it is offered (Clip Desk artifact).
  const seam = props.seam && props.seam.project === p && !naming ? seamOf(p, props.seam) : null;
  if (!seam && (t.kind === "none" || (chips.length === 0 && !naming))) return null;
  const rows = seam ? [seam.row] : t.kind === "clips" ? t.rows : t.kind === "area" ? [t.first, t.last] : [];
  const top = Math.min(...rows);
  const bottom = Math.max(...rows);
  let y = rowY(p, v, top) - 4 - STRIP_H;
  if (y < topH(p, v)) y = rowY(p, v, bottom) + rowH(p, v, bottom) + 4;
  const mid = seam ? xOf(p, v, seam.mid) : t.kind === "none" ? 0 : (xOf(p, v, t.from) + xOf(p, v, t.to)) / 2;
  // Kept whole inside the canvas: its centre stays half its width from either side.
  const half = stripW / 2 + 4;
  const x = props.width > 2 * half ? Math.max(half, Math.min(props.width - half, mid)) : props.width / 2;
  const chip = (id: string, label: ReactNode, key: string, tip: string, aria: string, pressed?: boolean) => (
    <button key={id} className="md-chip" data-chip={id} data-guide={CHIP_GUIDE[id]} title={key ? `${tip} (${key})` : tip} aria-label={`${aria}${key ? `, ${key}` : ""}`} aria-keyshortcuts={ariaKeys(key)} aria-pressed={pressed} onClick={(e) => props.onChip?.(id, { shift: e.shiftKey, alt: e.altKey })}>
      {label}
      {key && <span style={{ color: "var(--md-text-3)", marginLeft: 5 }}>{key}</span>}
    </button>
  );
  const stepsAt = steps ? props.magicCard! : null;
  return (
    <>
      <div ref={stripRef} className="md-glass md-ctx" role="toolbar" aria-label={seam ? "How should they meet?" : "Context strip"} data-testid="context-strip" data-guide={seam ? "seam-chip" : "context-strip"} style={{ position: "absolute", left: x, top: y, transform: "translateX(-50%)", height: STRIP_H, boxSizing: "border-box", display: "flex", flexDirection: "row", alignItems: "center", gap: 4, padding: "0 6px", borderRadius: 13, border: "1px solid var(--md-line)", whiteSpace: "nowrap", zIndex: 5 }}>
        {seam ? (
          <>
            <span style={{ color: "var(--md-text-2)", fontSize: "calc(11.5px * var(--md-type, 1))", margin: "0 2px" }}>How should they meet?</span>
            {chip("seam-edge", "Edge to edge", "", "The two clips just touch: the overlap goes, and the clip you dragged keeps its new edge.", "Edge to edge", seam.overlap <= seam.micro)}
            {chip("seam-crossfade", `Crossfade ${seam.ms} ms`, "", "Keeps the crossfade. Drag across the seam (bottom of the clips) to change its length.", `Crossfade ${seam.ms} ms`, seam.overlap > seam.micro)}
            {chip("seam-magic", "✦ Magic", "⌥X", "Joins the two takes over the overlap and 0.35 s either side: matches pitch and phase, then blends them.", "Magic crossfade")}
          </>
        ) : naming ? (
          <NameField key={naming.id} name={naming.name} onName={(n) => props.onName?.(n)} />
        ) : (
          chips.map(([id, label, key, tip]) => chip(id, label, key, tip, id === "rename" ? `Rename set ${label.replace(/^✎ /, "")}` : label, id === "how" ? !!steps : undefined))
        )}
      </div>
      {stepsAt && !seam && (
        <MagicCard
          clip={stepsAt}
          rate={p.rate}
          where={magicWhere(p, stepsAt)}
          note={props.magicNote ?? null}
          x={x}
          top={y + STRIP_H + 4}
          width={props.width}
          height={props.height}
          onStep={props.onMagicStep!}
        />
      )}
    </>
  );
}

/** Chips with a Guide entry of their own; the rest are explained by the strip's. */
const CHIP_GUIDE: Readonly<Record<string, string>> = { magic: "chip-magic", "seam-magic": "chip-magic", how: "chip-how" };

/** A chip's key as ARIA names it: "⌥X" is "Alt+X", "⇧⌘G" is "Shift+Meta+G Shift+Control+G"
 *  (⌘ is Ctrl on Windows and Linux), "↑ ↓" is "ArrowUp ArrowDown". */
function ariaKeys(k: string): string | undefined {
  if (!k) return undefined;
  if (k === "↑ ↓") return "ArrowUp ArrowDown";
  const shift = k.includes("⇧") ? "Shift+" : "";
  const alt = k.includes("⌥") ? "Alt+" : "";
  const rest = k.replace(/[⇧⌥⌘]/g, "");
  return k.includes("⌘") ? `${shift}${alt}Meta+${rest} ${shift}${alt}Control+${rest}` : `${shift}${alt}${rest}`;
}

/** The seam chip's numbers: where the overlap's middle is, how long it is, and the micro-fade it
 *  must be longer than to count as a crossfade. Null when its clips are gone. */
function seamOf(p: Project, s: Seam): { row: number; mid: number; overlap: number; ms: number; micro: number } | null {
  const a = p.tracks[s.row]?.clips.find((c) => c.id === s.left);
  const b = p.tracks[s.row]?.clips.find((c) => c.id === s.right);
  if (!a || !b) return null;
  // The overlap that plays: a fade pulled in leaves silence before (after) its ramp.
  const overlap = clipEnd(a) - a.fadeOutOffset - (b.start + b.fadeInOffset);
  return { row: s.row, mid: Math.round((clipEnd(a) + b.start) / 2), overlap, ms: Math.round((overlap / p.rate) * 1000), micro: Math.round((DEFAULT_FADE_MS / 1000) * p.rate) };
}

/** "Strings, 2.1 → 2.3+ (0.70 s)": the channel and the area of a magic crossfade. */
function magicWhere(p: Project, c: Clip): string {
  const r = c.magic!;
  const track = p.tracks.find((t) => t.clips.some((x) => x.id === c.id))?.name ?? "";
  const at = (t: number) => {
    const { bar, beat, past } = barAndBeat(p, t);
    return `${barName(bar)}.${beat}${past ? "+" : ""}`;
  };
  return `${track}, ${at(r.from)} → ${at(r.to)} (${((r.to - r.from) / p.rate).toFixed(2)} s)`;
}

/** The set's name field: the suggestion is selected; Return accepts, Esc keeps the suggestion,
 *  and carrying on elsewhere keeps it too (p. 33). */
function NameField(props: { name: string; onName(name: string | null): void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (n: string | null) => {
    if (done.current) return;
    done.current = true;
    props.onName(n);
  };
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "calc(11.5px * var(--md-type, 1))" }}>
      <span style={{ color: "var(--md-text-2)" }}>Set name</span>
      <input
        ref={ref}
        className="md-input"
        aria-label="Set name"
        data-testid="set-name"
        defaultValue={props.name}
        maxLength={24}
        style={{ width: 150, height: 20 }}
        onKeyDown={(e) => {
          if (e.key === "Enter") finish(e.currentTarget.value);
          else if (e.key === "Escape") finish(null);
          e.stopPropagation();
        }}
        onBlur={() => finish(null)}
      />
    </label>
  );
}

const DRAG_PX = 3;
/** How near a grid line a click must be for the playhead to land on it. */
const CLICK_MAGNET_PX = 5;
const CHANNEL_PX = 36; // vertical movement that moves clips to another channel (p. 20)
const GAIN_DB_PER_PX = 0.12;

interface Drag {
  readonly zone: Zone;
  readonly x: number;
  readonly y: number;
  readonly origin: Project;
  moved: boolean;
  label: string;
  edit: ((p: Project) => Edit) | null;
  /** The clip under the press was highlighted already. */
  readonly lit: boolean;
  select?: readonly string[];
}

const ms = (n: number, rate: number): number => Math.round((n / rate) * 1000);

/** "Fade in · from 0 ms to 250 ms, 250 ms long", measured from the clip's start. */
export function fadeReadout(c: Clip, side: "in" | "out", rate: number): string {
  const len = (side === "in" ? c.fadeIn : c.fadeOut) ?? 0;
  const from = side === "in" ? c.fadeInOffset : c.length - c.fadeOutOffset - len;
  // Rounded once each, so "from" plus "long" always gives "to".
  const a = ms(from, rate);
  const l = ms(len, rate);
  return `${side === "in" ? "Fade in" : "Fade out"} · from ${a} ms to ${a + l} ms, ${l} ms long`;
}

const union = (a: readonly string[], b: readonly string[]): string[] => [...a, ...b.filter((x) => !a.includes(x))];

const free = (e: { metaKey: boolean; ctrlKey: boolean }) => e.metaKey || e.ctrlKey;

/** One wheel notch (100 px of delta) zooms by the + key's factor. */
const ZOOM_KEY_WHEEL = 1.4;

export function Deck(props: DeckProps) {
  const { project: committed, view, peaks } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 400 });
  const [hover, setHover] = useState<Zone>({ kind: "none" });
  const [draft, setDraft] = useState<Project | null>(null);
  const [draftView, setDraftView] = useState<DeckView | null>(null);
  /** The grid line a dragged edge will land on: a dashed ghost line with its bar.beat. */
  const [ghost, setGhost] = useState<number | null>(null);
  /** What a fade drag reads out in the hint line: where the ramp starts and ends, in ms (p. 39). */
  const [readout, setReadout] = useState<string | null>(null);
  /** What the lane under the pointer says in the hint line. */
  const [laneHint, setLaneHint] = useState<string | null>(null);
  const lanesShared = useLanesShared();
  const lanesBox = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const project = draft ?? committed;
  const shown = draftView ?? view;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // A vertical mouse wheel zooms around the pointer (owner's request, 2026-12-09; p. 17 had ⌘ +
  // wheel); a trackpad scrolls with two fingers and zooms with a pinch (version 8).
  // ⇧ + wheel or a sideways swipe scrolls in time; ⌥ + wheel scrolls the channels up and down.
  // The listener is not passive, so the wheel never zooms the page instead.
  const live = useRef({ props, size });
  live.current = { props, size };
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const wheelMem = freshWheel();
    const onWheel = (e: WheelEvent) => {
      const { props: q, size: z } = live.current;
      if (drag.current) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? z.w : 1;
      // A mouse wheel zooms; a trackpad's two-finger swipe scrolls the channels or the time and
      // its pinch zooms (owner's list for version 8, `wheel.ts`). ⇧ scrolls in time, ⌥ the
      // channels, ⌘ zooms, on either.
      const intent = wheelIntent(e, wheelMem);
      e.preventDefault();
      if (intent === "rows") {
        const next = scrollRows(q.project, q.view, (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * unit, z.h);
        if (next !== q.view) q.onView(next);
      } else if (intent === "zoom") {
        const x = e.clientX - c.getBoundingClientRect().left;
        const next = zoomAt(q.project, q.view, Math.pow(ZOOM_KEY_WHEEL, -(e.deltaY * unit) / 100), x, z.w);
        if (next !== q.view) q.onView(next);
      } else {
        const d = (Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
        const next = scrollPx(q.project, q.view, d, z.w);
        if (next !== q.view) q.onView(next);
      }
    };
    const l = lanesBox.current;
    c.addEventListener("wheel", onWheel, { passive: false });
    l?.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      c.removeEventListener("wheel", onWheel);
      l?.removeEventListener("wheel", onWheel);
    };
  }, []);

  // The sparkle and the shake play frame by frame for their length, then stop (p. 16: the canvas
  // redraws while animating).
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const live = [props.sparkle, props.shake].filter((a): a is Flash => !!a);
    if (live.length === 0) return;
    let raf = 0;
    const tick = () => {
      setFrame((f) => f + 1);
      if (live.some((a) => performance.now() - a.at < a.dur)) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [props.sparkle, props.shake]);

  // Redraw only when something it shows changed (p. 16).
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const g = c.getContext("2d");
    if (!g) return;
    const now = performance.now();
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const flash = (a: Flash | null | undefined) => (a && now - a.at < a.dur ? { row: a.row, from: a.from, to: a.to, u: (now - a.at) / a.dur, still } : null);
    const k = props.tempoK;
    const nodeGhost = k ? { hit: k.hit, pos: k.pos, refused: k.why !== null } : null;
    const tempoColour = getComputedStyle(c).getPropertyValue("--md-orange").trim() || undefined;
    paintDeck(g, { project, view: shown, width: size.w, height: size.h, dpr, peaks, hover, palette: readPalette(c), ghost, snap: props.snap ?? null, shake: flash(props.shake), sparkle: flash(props.sparkle), nodeGhost, returnAt: props.returnAt ?? null, markIn: props.markIn ?? null, loop: props.loop ?? null, liveTake: props.liveTake ?? null, ...(tempoColour ? { tempoColour } : {}), ...(props.fxStale ? { fxStale: props.fxStale } : {}), ...(props.anchors ? { anchors: props.anchors } : {}) });
  }, [project, shown, size, peaks, props.peaksVersion, hover, ghost, props.snap, props.anchors, props.shake, props.sparkle, props.fxStale, props.tempoK, props.returnAt, props.markIn, props.loop, props.liveTake, frame]);

  function local(e: RPointerEvent): { x: number; y: number } {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function onDown(e: RPointerEvent) {
    if (e.button !== 0) return;
    const { x, y } = local(e);
    const zone = zoneAt(committed, view, x, y);
    canvas.current!.setPointerCapture(e.pointerId);
    drag.current = { zone, x, y, origin: committed, moved: false, label: "", edit: null, lit: "clip" in zone && zone.clip !== null && view.selectedClips.includes(zone.clip) };
    // ⌥-click on the gain pill sets 0 dB (p. 20).
    if (zone.kind === "gain" && e.altKey) {
      const name = anyClip(committed, zone.clip)!.name;
      props.onEdit(`Clip gain · ${name}`, (p) => setClipGainDb(p, zone.clip, 0));
      drag.current = null;
      return;
    }
    // With ⇧ the click itself edits the selection on release (see click()).
    if (zone.kind === "grab" && !e.shiftKey && !view.selectedClips.includes(zone.clip)) {
      // In a tier above 1 a clip is picked up with its whole set (p. 33).
      const picked = withMates(committed, [zone.clip], view.tier);
      props.onView({ ...view, selectedClips: picked, area: null });
    }
  }

  function onMove(e: RPointerEvent) {
    const { x, y } = local(e);
    const d = drag.current;
    if (!d) {
      const z = zoneAt(committed, view, x, y);
      if (z.kind !== hover.kind || JSON.stringify(z) !== JSON.stringify(hover)) setHover(z);
      return;
    }
    if (!d.moved && Math.abs(x - d.x) < DRAG_PX && Math.abs(y - d.y) < DRAG_PX) return;
    d.moved = true;
    const p = d.origin;
    const dt = tAt(p, view, x) - tAt(p, view, d.x);
    const magnet = !free(e);
    const z = d.zone;
    if (z.kind === "grab") {
      const ids = view.selectedClips.includes(z.clip) ? view.selectedClips : [z.clip];
      const lead = anyClip(p, z.clip)!;
      let delta = e.shiftKey ? 0 : dt;
      // The magnet (owner's notes, 2026-12-09): onto a nearby clip's edge first, else the grid; ⌘ frees it.
      if (magnet && !e.shiftKey) delta = magnetStart(p, view.pps, ids, lead.start + dt, lead.length).start - lead.start;
      const startRow = rowAt(p, view, d.y);
      const nowRow = rowAt(p, view, Math.max(topH(p, view), Math.min(y, rowY(p, view, p.tracks.length) - 1)));
      const drow = Math.abs(y - d.y) > CHANNEL_PX && nowRow >= 0 ? nowRow - startRow : 0;
      const copy = e.altKey;
      d.label = `${copy ? "Copy" : "Move"} · ${lead.name}`;
      d.edit = (q) => moveClips(q, ids, delta, drow, copy);
      const r = moveClips(p, ids, delta, drow, copy);
      if (r.ok) {
        setDraft(r.project);
        d.select = r.moved ?? ids;
      }
    } else if (z.kind === "trim") {
      const c = anyClip(p, z.clip)!;
      const edge = z.side === "start" ? c.start : c.start + c.length;
      // The magnet holds clip edges too; ⌘ frees them, and an edge stops at its limit (p. 21).
      const target = edgeTarget(p, view.pps, z.clip, z.side, edge + dt, magnet);
      if (!target) return;
      const at = target.at;
      setGhost(target.snapped ? at : null);
      d.label = `Trim · ${c.name}`;
      d.edit = (q) => (z.side === "start" ? trimStart(q, z.clip, at) : trimEnd(q, z.clip, at));
      const r = d.edit(p);
      if (r.ok) setDraft(r.project);
    } else if (z.kind === "fade") {
      // Fades stay free: their values are durations, not positions (p. 21). The held part moves
      // by the pointer's travel, so grabbing never jumps (p. 39).
      const c = anyClip(p, z.clip)!;
      const outer = z.side === "in" ? c.start + c.fadeInOffset : clipEnd(c) - c.fadeOutOffset;
      const len = (z.side === "in" ? c.fadeIn : c.fadeOut) ?? 0;
      const inner = z.side === "in" ? outer + len : outer - len;
      const at = Math.round((z.part === "inner" ? inner : outer) + dt);
      // In a tier above 1 a fade on one member of a set is the set's fade: every member takes
      // the same length on that side (owner's list, 2026-12-19: fades on clips "and sets").
      const mates = view.tier > 1 ? withMates(p, [z.clip], view.tier).filter((x) => x !== z.clip) : [];
      d.label = `${z.side === "in" ? "Fade in" : "Fade out"} · ${mates.length ? `set of ${mates.length + 1}` : c.name}`;
      d.edit = (q) => {
        const r = pullFade(q, z.clip, z.side, z.part, at);
        if (!r.ok || mates.length === 0) return r;
        const got = anyClip(r.project, z.clip)!;
        const len = (z.side === "in" ? got.fadeIn : got.fadeOut) ?? 0;
        let out = r.project;
        for (const m of mates) {
          const e = setFade(out, m, z.side, len);
          if (e.ok) out = e.project;
        }
        return { ok: true, project: out };
      };
      const r = d.edit(p);
      if (r.ok) {
        setDraft(r.project);
        setReadout(fadeReadout(anyClip(r.project, z.clip)!, z.side, p.rate));
      } else setReadout(r.reason);
    } else if (z.kind === "gain") {
      const c = anyClip(p, z.clip)!;
      const startDb = 20 * Math.log10(c.gain);
      const db = Math.max(-24, Math.min(12, startDb - (y - d.y) * GAIN_DB_PER_PX));
      d.label = `Clip gain · ${c.name}`;
      d.edit = (q) => setClipGainDb(q, z.clip, db);
      const r = d.edit(p);
      if (r.ok) setDraft(r.project);
    } else if (z.kind === "select") {
      // Drag highlights an area, down across channels for more of them (p. 20).
      const a = tAt(p, view, Math.min(d.x, x));
      const b = tAt(p, view, Math.max(d.x, x));
      const from = magnet ? snapToLine(p, view.pps, a) : a;
      const to = magnet ? snapToLine(p, view.pps, b) : b;
      const r1 = z.row;
      const r2 = Math.max(0, rowAt(p, view, Math.max(topH(p, view), Math.min(y, rowY(p, view, p.tracks.length) - 1))));
      setDraftView({ ...view, area: to > from ? { from: Math.max(0, from), to, first: Math.min(r1, r2), last: Math.max(r1, r2) } : null, selectedClips: [] });
    } else if (z.kind === "area-grab" && view.area) {
      // The grabber on the highlight (Clip Desk demo): lift the stretch out and move it.
      const a = view.area;
      let delta = e.shiftKey ? 0 : dt;
      if (magnet && !e.shiftKey) delta = snapToLine(p, view.pps, a.from + dt) - a.from;
      const startRow = rowAt(p, view, d.y);
      const nowRow = rowAt(p, view, Math.max(topH(p, view), Math.min(y, rowY(p, view, p.tracks.length) - 1)));
      const drow = Math.abs(y - d.y) > CHANNEL_PX && nowRow >= 0 ? nowRow - startRow : 0;
      const copy = e.altKey;
      d.label = `${copy ? "Copy" : "Move"} · area`;
      d.edit = (q) => moveArea(q, a, delta, drow, copy);
      const r = moveArea(p, a, delta, drow, copy);
      if (r.ok) {
        setDraft(r.project);
        d.select = r.moved ?? [];
      } else setReadout(r.reason);
    } else if (z.kind === "xfade") {
      // The crossfade's ends move on their own, in both directions, and its middle slides it
      // (owner's notes, 2026-12-21); a seam opens to the side it is pulled.
      const l = anyClip(p, z.left)!;
      const r0 = anyClip(p, z.right)!;
      const start = r0.start;
      const end = Math.max(start, clipEnd(l));
      const by = Math.round(dt);
      const from = z.part === "start" ? Math.min(end, start + by) : z.part === "end" ? start : z.part === "body" ? start + by : Math.min(start, start + by);
      const to = z.part === "start" ? end : z.part === "end" ? Math.max(start, end + by) : z.part === "body" ? end + by : Math.max(start, start + by);
      const r = crossfadeBetween(p, z.left, z.right, from, to);
      const got = r.ok ? r.to! - r.from! : to - from;
      d.label = got === 0 ? `Edge to edge · ${l.name} · ${r0.name}` : `Crossfade · ${l.name} · ${r0.name}`;
      d.edit = (q) => crossfadeBetween(q, z.left, z.right, from, to);
      if (r.ok && got === 0 && z.part === "seam" && from !== to) {
        // A seam pulled where the recording has nothing more: nothing changes, and why is said.
        const [clip, end, other] = by < 0 ? [r0, "before it starts", "right"] : [l, "after it ends", "left"];
        const why = `${clip.name} has no more audio ${end}, so there is nothing to blend. Pull the seam to the ${other} instead.`;
        d.edit = () => ({ ok: false, reason: why });
        setDraft(null);
        setReadout(why);
      } else if (r.ok) {
        setDraft(r.project);
        const short = r.from !== from || r.to !== to;
        setReadout(got === 0 ? "Edge to edge." : `Crossfade ${((got / p.rate) * 1000).toFixed(0)} ms${short ? " (as far as the recordings reach)" : ""}.`);
      } else setReadout(r.reason);
    } else if (z.kind === "area-edge" && view.area) {
      const t = magnet ? snapToLine(p, view.pps, tAt(p, view, x)) : tAt(p, view, x);
      const minLen = Math.round(0.02 * p.rate); // an area keeps at least 20 ms (p. 19)
      const a = view.area;
      const next = z.side === "start" ? { ...a, from: Math.max(0, Math.min(t, a.to - minLen)) } : { ...a, to: Math.max(t, a.from + minLen) };
      setDraftView({ ...view, area: next });
    }
  }

  function onUp(e: RPointerEvent) {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const { x, y } = local(e);
    if (d.moved && d.edit) {
      const refusal = props.onEdit(d.label, d.edit, d.select);
      if (refusal) props.onSay(refusal, true);
      // A crossfade just made is asked how the clips should meet (Clip Desk artifact, the seam chip).
      else if (d.zone.kind === "xfade") props.onSeam?.(d.zone.left, d.zone.right);
      // After a highlight is moved or copied it is gone, as in the demo; the pieces are selected.
      else if (d.zone.kind === "area-grab") props.onView({ ...view, area: null, selectedClips: [...(d.select ?? [])] });
    } else if (d.moved && draftView && d.zone.kind === "select" && e.shiftKey && draftView.area) {
      // ⇧-drag selects every clip the area touches, on any channels, with their sets (p. 33).
      const a = draftView.area;
      const touched = committed.tracks.slice(a.first, a.last + 1).flatMap((t) => t.clips.filter((c) => c.start < a.to && c.start + c.length > a.from).map((c) => c.id));
      props.onView({ ...view, area: null, selectedClips: union(view.selectedClips, withMates(committed, touched, view.tier)) });
    } else if (d.moved && draftView) {
      props.onView(draftView);
      // The playhead goes to where a new highlight starts, so Space plays it from there.
      if (d.zone.kind === "select" && draftView.area) props.onHighlight?.(draftView.area.from);
    } else if (!d.moved) click(d.zone, x, e.shiftKey, !free(e), d.lit);
    void y;
    setDraft(null);
    setDraftView(null);
    setGhost(null);
    setReadout(null);
  }

  /** The playhead goes where the timeline is clicked, whatever is under the pointer (owner's notes,
   *  2026-12-21): onto a grid line when one is a few pixels away, unless ⌘ has the magnet off. */
  function clickedAt(x: number, magnet: boolean): number {
    const t = Math.max(0, tAt(committed, view, x));
    if (!magnet) return t;
    const line = snapToLine(committed, view.pps, t);
    return Math.abs(xOf(committed, view, line) - x) <= CLICK_MAGNET_PX ? line : t;
  }

  /** Whether a click lands inside the highlighted area. */
  function insideArea(z: Zone, x: number): boolean {
    const a = view.area;
    if (!a || !("row" in z) || z.row < a.first || z.row > a.last) return false;
    const t = tAt(committed, view, x);
    return t > a.from && t < a.to;
  }

  /** `lit`: the clip was highlighted already when the button went down. */
  function click(z: Zone, x: number, shift: boolean, magnet: boolean, lit: boolean) {
    if (z.kind === "none" && committed.tracks.length === 0) return;
    const t = clickedAt(x, magnet);
    if (z.kind === "ruler") {
      props.onView({ ...view, playhead: t });
      props.onLocate?.(t);
    } else if (!shift && (lit || insideArea(z, x)) && (z.kind === "select" || z.kind === "grab" || z.kind === "area-grab")) {
      // A click on what is highlighted lets it go, so playback follows the timeline again (owner's
      // notes, 2026-12-23: "click and click again is even simpler").
      props.onView({ ...view, selectedClips: [], selectedTrack: committed.tracks[z.row]?.id ?? null, area: null, playhead: t });
      props.onLocate?.(t);
    } else if (z.kind === "select" || z.kind === "grab") {
      const track = committed.tracks[z.row]?.id ?? null;
      const clip = z.clip;
      // ⇧-click while a set of this tier is the selection edits the set itself (p. 33).
      const current = shift && clip !== null ? selectionSet(committed, view.selectedClips, view.tier) : null;
      if (current && current.tier === view.tier && committed.tracks.some((tr) => tr.clips.some((c) => c.id === clip))) {
        const joining = !current.ids.includes(clip!);
        const name = anyClip(committed, clip!)!.name;
        props.onEdit(`${joining ? "Add to set" : "Remove from set"} · ${current.name} · ${name}`, (p) => toggleMember(p, current.id, clip!));
        const left = joining ? [...current.ids, clip!] : current.ids.filter((c) => c !== clip);
        props.onView({ ...view, selectedClips: left.length >= 2 ? left : [], selectedTrack: track, area: null });
        props.onSay(joining ? `${name} joined ${current.name}. ⌘Z undoes.` : left.length >= 2 ? `${name} left ${current.name}. ⌘Z undoes.` : `${name} left ${current.name}, which had one clip left and is gone. ⌘Z undoes.`);
        return;
      }
      const picked = clip === null ? [] : withMates(committed, [clip], view.tier);
      const all = picked.every((c) => view.selectedClips.includes(c));
      const sel = clip === null ? (shift ? view.selectedClips : []) : shift ? (all ? view.selectedClips.filter((c) => !picked.includes(c)) : union(view.selectedClips, picked)) : picked;
      props.onView({ ...view, selectedClips: sel, selectedTrack: track, area: null, playhead: t });
      props.onLocate?.(t);
    } else {
      // An edge, a corner, the gain pill or a seam: the clip is picked.
      const clip = "clip" in z && z.clip ? z.clip : null;
      props.onView({ ...view, ...(clip ? { selectedClips: withMates(committed, [clip], view.tier), area: null } : {}), playhead: t });
      props.onLocate?.(t);
    }
  }

  /** ← → on the timeline pick the previous or next clip of the selected channel, from the
   *  keyboard (p. 47): the same selection a click makes, with its set at this tier, said aloud,
   *  and scrolled into view. The context strip then offers every action on it. */
  function pickByKey(dir: 1 | -1, size: { w: number }): boolean {
    const p = committed;
    const at = view.selectedClips[0];
    const owner = at ? p.tracks.find((t) => t.clips.some((c) => c.id === at)) : undefined;
    const track = owner ?? p.tracks.find((t) => t.id === view.selectedTrack) ?? p.tracks[0];
    if (!track) return false;
    const clips = [...track.clips].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
    if (clips.length === 0) {
      props.onSay(`${track.name} has no clips. Tab to another channel's name and press Enter to choose it.`, true);
      return true;
    }
    const i = at ? clips.findIndex((c) => c.id === at) : -1;
    const next = i < 0 ? (dir === 1 ? 0 : clips.length - 1) : i + dir;
    if (next < 0 || next >= clips.length) {
      props.onSay(`${dir === 1 ? "That is the last" : "That is the first"} clip on ${track.name}.`);
      return true;
    }
    const c = clips[next]!;
    const sel = withMates(p, [c.id], view.tier);
    const secs = (n: number) => (n / p.rate).toFixed(2);
    const span = (Math.max(1, size.w) / view.pps) * p.rate;
    const t0 = c.start < view.t0 || c.start > view.t0 + span * 0.9 ? Math.max(0, Math.round(c.start - span * 0.1)) : view.t0;
    props.onView({ ...view, t0, selectedClips: sel, selectedTrack: track.id, area: null });
    props.onSay(`${c.name}, clip ${next + 1} of ${clips.length} on ${track.name}, ${secs(c.start)} s to ${secs(clipEnd(c))} s${sel.length > 1 ? `, with its set of ${sel.length}` : ""}. The context strip has its actions.`);
    return true;
  }

  const hint = readout ?? laneHint ?? (hover.kind === "fade" ? FADE_HINTS[hover.part] : hover.kind === "xfade" ? XFADE_HINTS[hover.part] : HINTS[hover.kind]);
  const rowsBottom = rowY(project, shown, project.tracks.length);
  const lanes = {
    project,
    view: shown,
    width: size.w,
    onEdit: (label: string, edit: (p: Project) => Edit) => props.onEdit(label, edit),
    onView: props.onView,
    onSay: props.onSay,
    ...(props.onGridEdit ? { onGridEdit: props.onGridEdit } : {}),
    ...(props.onMelodyMidi ? { onMelodyMidi: props.onMelodyMidi } : {}),
    onHint: setLaneHint,
    ...(props.onLocate ? { onLocate: props.onLocate } : {}),
    onDraft: setDraft,
    shared: lanesShared,
  };
  return (
    <div style={{ display: "grid", gridTemplateRows: "1fr auto", height: "100%", minHeight: 0 }}>
      <div style={{ display: "grid", gridTemplateColumns: `${COLUMN_W}px 1fr`, minHeight: 0, border: "1px solid var(--md-line)", borderRadius: 12, overflow: "hidden" }}>
        <div style={{ position: "relative", background: "var(--md-bg)", borderRight: "1px solid var(--md-line)" }} aria-label="Channels">
          <div style={{ height: RULER_H, display: "flex", alignItems: "center", padding: "0 6px 0 8px", boxSizing: "border-box", borderBottom: "1px solid var(--md-line)" }}>
            {/* The tier bar: the tiers in use plus one spare, each with a count of its sets (p. 17). */}
            <div role="toolbar" aria-label="Set tiers" data-guide="tier-bar" style={{ display: "flex", gap: 2 }}>
              {Array.from({ length: Math.max(tiersShown(project), view.tier) }, (_, k) => k + 1).map((n) => {
                const count = setCounts(project)[n - 1]!;
                return (
                  <button key={n} className="md-mini md-tier" aria-pressed={view.tier === n} aria-label={`Tier ${n}${n === 1 ? ", every clip on its own" : `, ${count} ${count === 1 ? "set" : "sets"}`}`} aria-keyshortcuts={String(n)} onClick={() => props.onTier?.(n)} style={{ position: "relative", minWidth: 17, padding: "0 3px" }}>
                    {n}
                    {count > 0 && <sup style={{ fontSize: "calc(8px * var(--md-type, 1))", marginLeft: 1 }}>{count}</sup>}
                  </button>
                );
              })}
            </div>
          </div>
          <LaneHeaders {...lanes} />
          <div
            style={{ position: "absolute", top: topH(project, shown), left: 0, right: 0, bottom: 0, overflow: "hidden" }}
            onWheel={(e) => {
              // A plain wheel over the channel names scrolls the channels (owner's list, 2026-12-19).
              const next = scrollRows(project, view, e.deltaY * (e.deltaMode === 1 ? 16 : 1), size.h);
              if (next !== view) props.onView(next);
            }}
          >
          {project.tracks.map((t, i) => (
            <div
              key={t.id}
              data-testid={`channel-${i}`}
              data-guide="channel-header"
              role="button"
              tabIndex={0}
              aria-pressed={t.id === view.selectedTrack}
              aria-label={`Channel ${t.name}${t.id === view.selectedTrack ? ", selected: paste and ⌥-Import go here" : ""}`}
              onClick={() => (props.aHeld && props.onToggleLanes ? props.onToggleLanes(t.id) : props.onView({ ...view, selectedTrack: t.id }))}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
                e.preventDefault();
                e.stopPropagation();
                props.onView({ ...view, selectedTrack: t.id });
              }}
              style={{ position: "absolute", top: rowY(project, shown, i) - topH(project, shown), height: (rowH(project, shown, i) ?? ROW_H) + bandH(project, shown, i), left: 0, right: 0, borderBottom: "1px solid var(--md-line)", borderLeft: `4px solid var(--md-hue-${t.hue % 8})`, background: t.id === view.selectedTrack ? "var(--md-lane-sel)" : "var(--md-lane)", boxShadow: t.id === view.selectedTrack ? "inset 0 0 0 1.5px var(--md-text-2)" : undefined, padding: "6px 6px 0 8px", boxSizing: "border-box" }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <div title={t.name} style={{ flex: "1 1 auto", minWidth: 0, fontWeight: 700, fontSize: "calc(12.5px * var(--md-type, 1))", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.name}</div>
                {/* Named in words, beside the name, so the mute, solo and arm row keeps its spacing
                    (Nielsen review of revision 4, H6: a bare "A" said nothing). */}
                {props.onToggleLanes && (
                  <button className="md-mini" data-guide="lanes-toggle" aria-pressed={!!view.lanesShown?.includes(t.id)} aria-label={`Show lanes of ${t.name}`} title="Lanes beneath the channel (or hold A and click the channel)" onClick={(e) => { e.stopPropagation(); props.onToggleLanes!(t.id); }} style={{ flex: "none", width: "auto", height: 18, padding: "0 4px", fontSize: "calc(10px * var(--md-type, 1))" }}>Lanes</button>
                )}
              </div>
              <div style={{ display: "flex", gap: 3, marginTop: 4 }}>
                <button className="md-mini" data-guide="mute" aria-pressed={t.mute} aria-label={`Mute ${t.name}`} onClick={(e) => { e.stopPropagation(); props.onTrack(t.id, { mute: !t.mute }); }}>M</button>
                <button className="md-mini" data-guide="solo" aria-pressed={t.solo} aria-label={`Solo ${t.name}`} onClick={(e) => { e.stopPropagation(); props.onTrack(t.id, { solo: !t.solo }); }}>S</button>
                {props.onArmRecord && (
                  <button className="md-mini md-rec" aria-pressed={props.recArmed === t.id} aria-label={`Arm ${t.name} for recording`} data-guide="record-arm" onClick={(e) => { e.stopPropagation(); props.onArmRecord!(t.id); }}>R</button>
                )}
              </div>
            </div>
          ))}
          </div>
          <div style={{ position: "absolute", top: Math.max(rowsBottom, topH(project, shown)), left: 0, right: 0, bottom: 0 }} />
        </div>
        <div ref={box} style={{ position: "relative", minWidth: 0, minHeight: 0 }}>
          <canvas
            ref={canvas}
            data-testid="deck-canvas"
            data-guide="timeline"
            role="application"
            tabIndex={0}
            aria-keyshortcuts="ArrowLeft ArrowRight"
            onKeyDown={(e) => {
              // While K's marker is up, ← → choose its beat instead (owner's notes, 2026-12-10).
              if (props.tempoK || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
              if (pickByKey(e.key === "ArrowRight" ? 1 : -1, size)) e.preventDefault();
            }}
            aria-label={`Timeline: ${project.tracks.length} channels, ${project.tracks.reduce((n, t) => n + t.clips.length, 0)} clips.${view.tier > 1 ? ` Tier ${view.tier}: ${project.sets.filter((x) => x.tier === view.tier).map((x) => `${x.name}, ${x.ids.length} clips`).join("; ") || "no sets"}.` : ""} ${hint}`}
            title={"clip" in hover && hover.clip ? props.clipTitle?.(hover.clip) ?? undefined : undefined}
            style={{ width: "100%", height: "100%", display: "block", cursor: cursorFor(hover), touchAction: "none" }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerLeave={() => !drag.current && setHover({ kind: "none" })}
            onDoubleClick={(e) => {
              const { x, y } = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
              const z = zoneAt(committed, view, x, y);
              if (z.kind === "ruler" || (z.kind === "select" && z.clip === null)) props.onView({ ...view, t0: 0, pps: -1 }); // -1 asks the room to fit
              else if ("clip" in z && z.clip) {
                // Double-click a clip: the whole of it is highlighted, to swap with ↑ ↓, move or loop
                // (owner's notes, 2026-12-21).
                const ti = committed.tracks.findIndex((t) => t.clips.some((c) => c.id === z.clip));
                props.onView({ ...view, area: null, selectedClips: withMates(committed, [z.clip], view.tier), ...(ti >= 0 ? { selectedTrack: committed.tracks[ti]!.id } : {}) });
              }
            }}
          />
          <div ref={lanesBox}>
            <LaneBodies {...lanes} />
          </div>
          {(() => {
            // The channels' scroll bar (owner's list, 2026-12-19), when they do not all fit.
            const top = topH(project, shown);
            const room = size.h - top;
            const total = rowsHeight(project, shown) + 40;
            if (room <= 0 || total <= room) return null;
            const max = total - room;
            const y0 = Math.min(view.y0 ?? 0, max);
            return (
              <input
                type="range"
                data-testid="deck-rows-scroll"
                data-guide="deck-rows-scroll"
                aria-label="Scroll the channels"
                aria-orientation="vertical"
                min={0}
                max={max}
                step={1}
                value={max - y0}
                onChange={(e) => props.onView(scrollRows(project, view, max - Number(e.target.value) - (view.y0 ?? 0), size.h))}
                style={{ position: "absolute", right: 1, top: top + 2, height: room - 4, width: 12, writingMode: "vertical-lr", direction: "rtl", opacity: 0.75, zIndex: 3 }}
              />
            );
          })()}
          {!draft && !draftView && !props.tapping && <Strip {...props} project={committed} view={view} width={size.w} height={size.h} />}
          {props.onGrid && !props.tapping && <GridBar {...props} />}
          {props.tempoK && <KFlag project={committed} view={shown} width={size.w} k={props.tempoK} box={box} />}
          {props.tempoK?.counted && props.onTempoK && (
            <KCard
              project={committed}
              view={view}
              width={size.w}
              k={props.tempoK}
              onCount={(count) => props.onTempoK!({ count })}
              onCommit={() => props.onTempoK!("commit")}
              onCancel={() => props.onTempoK!("cancel")}
            />
          )}
          {props.tapping && <TapStrip {...props} />}
          {props.gainHost && !draft && <GainLine project={committed} view={view} width={size.w} host={props.gainHost} onEdit={(l, e) => props.onEdit(l, e)} onSay={props.onSay} />}
          {props.overlay}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 2px", minHeight: 18 }}>
        {(() => {
          // The footer (p. 16): scroll slider, − Fit +, then the hint line.
          const r = scrollRange(committed, view, size.w);
          return (
            <input type="range" data-testid="deck-scroll" data-guide="deck-scroll" aria-label="Scroll the timeline" min={0} max={Math.max(1, r.max)} step={1} value={Math.min(view.t0, r.max)} disabled={r.max <= 0}
              onChange={(e) => props.onView({ ...view, t0: Math.round(Number(e.target.value)) })} style={{ width: 160, flex: "none" }} />
          );
        })()}
        <div role="group" aria-label="Zoom" data-guide="deck-zoom" style={{ display: "flex", gap: 2, flex: "none" }}>
          <button className="md-mini" aria-label="Zoom out" aria-keyshortcuts="-" onClick={() => props.onView(zoomStep(committed, view, 1 / ZOOM_BUTTON, size.w))}>−</button>
          <button className="md-mini" aria-label="Fit the session" aria-keyshortcuts="0" onClick={() => props.onView({ ...view, t0: 0, pps: -1 })}>Fit</button>
          <button className="md-mini" aria-label="Zoom in" aria-keyshortcuts="+" onClick={() => props.onView(zoomStep(committed, view, ZOOM_BUTTON, size.w))}>+</button>
        </div>
        <div data-testid="deck-hint" data-guide="deck-hint" style={{ color: "var(--md-text-3)", fontSize: "calc(12px * var(--md-type, 1))", minWidth: 0 }}>{hint || "Hover a clip to see what dragging does there."}</div>
      </div>
      <span hidden data-testid="return-at">{props.returnAt ?? ""}</span>
      <span hidden data-testid="x-of-playhead">{Math.round(xOf(project, shown, shown.playhead))}</span>
    </div>
  );
}
