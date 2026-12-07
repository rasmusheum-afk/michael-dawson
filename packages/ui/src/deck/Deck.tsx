// The Deck room's timeline (draft pp. 15–21; docs/spec/rooms/deck.md): the Channels column and
// one canvas. One smart tool: the zone under the pointer decides the drag. A drag previews on a
// draft project and becomes one named undo step when released (p. 34). The magnet is on by
// default; ⌘ (Ctrl on Windows and Linux) turns it off while held (p. 19).
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { anyClip, clipEnd, moveClips, pullFade, setClipGainDb, slipTake, trimEnd, trimStart, type Clip, type Edit, type Project } from "@md/project";
import { COLUMN_W, rowAt, rowH, rowY, snapToEighth, tAt, TOP_H, xOf, ROW_H, type DeckView } from "./geometry.ts";
import { paintDeck, readPalette } from "./paint.ts";
import { CURSORS, FADE_HINTS, HINTS, zoneAt, type Zone } from "./zones.ts";
import { edgeTarget } from "./edges.ts";

export interface DeckProps {
  readonly project: Project;
  readonly view: DeckView;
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
  onArmRecord?(trackId: string): void;
}

const DRAG_PX = 3;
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

const free = (e: { metaKey: boolean; ctrlKey: boolean }) => e.metaKey || e.ctrlKey;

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

  // Redraw only when something it shows changed (p. 16).
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const g = c.getContext("2d");
    if (!g) return;
    paintDeck(g, { project, view: shown, width: size.w, height: size.h, dpr, peaks, hover, palette: readPalette(c), ghost });
  }, [project, shown, size, peaks, props.peaksVersion, hover, ghost]);

  function local(e: RPointerEvent): { x: number; y: number } {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function onDown(e: RPointerEvent) {
    if (e.button !== 0) return;
    const { x, y } = local(e);
    const zone = zoneAt(committed, view, x, y);
    canvas.current!.setPointerCapture(e.pointerId);
    drag.current = { zone, x, y, origin: committed, moved: false, label: "", edit: null };
    // ⌥-click on the gain pill sets 0 dB (p. 20).
    if (zone.kind === "gain" && e.altKey) {
      const name = anyClip(committed, zone.clip)!.name;
      props.onEdit(`Clip gain · ${name}`, (p) => setClipGainDb(p, zone.clip, 0));
      drag.current = null;
      return;
    }
    if ((zone.kind === "grab" || zone.kind === "slip") && !view.selectedClips.includes(zone.clip)) {
      props.onView({ ...view, selectedClips: e.shiftKey ? [...view.selectedClips, zone.clip] : [zone.clip], area: null });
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
      if (magnet && !e.shiftKey) delta = snapToEighth(p.rate, lead.start + dt) - lead.start;
      const startRow = rowAt(p, view, d.y);
      const nowRow = rowAt(p, view, Math.max(TOP_H, Math.min(y, rowY(p, view, p.tracks.length) - 1)));
      const drow = Math.abs(y - d.y) > CHANNEL_PX && nowRow >= 0 ? nowRow - startRow : 0;
      const copy = e.altKey;
      d.label = `${copy ? "Copy" : "Move"} · ${lead.name}`;
      d.edit = (q) => moveClips(q, ids, delta, drow, copy);
      const r = moveClips(p, ids, delta, drow, copy);
      if (r.ok) {
        setDraft(r.project);
        d.select = r.moved ?? ids;
      }
    } else if (z.kind === "slip") {
      // The take stays; its audio slides under it, free of the grid: the manual fine-tuning for
      // sync (p. 31).
      const k = anyClip(p, z.clip)!;
      const by = Math.round(dt);
      d.label = `Slide audio · ${k.name}`;
      d.edit = (q) => slipTake(q, z.clip, by);
      const r = d.edit(p);
      if (r.ok) {
        setDraft(r.project);
        setReadout(`Slide audio · ${by >= 0 ? "+" : "−"}${Math.abs(Math.round((by / p.rate) * 1000))} ms`);
      } else setReadout(r.reason);
    } else if (z.kind === "trim") {
      const c = anyClip(p, z.clip)!;
      const edge = z.side === "start" ? c.start : c.start + c.length;
      // The magnet holds clip edges too; ⌘ frees them, and an edge stops at its limit (p. 21).
      const target = edgeTarget(p, z.clip, z.side, edge + dt, magnet);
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
      d.label = `${z.side === "in" ? "Fade in" : "Fade out"} · ${c.name}`;
      d.edit = (q) => pullFade(q, z.clip, z.side, z.part, at);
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
      const from = magnet ? snapToEighth(p.rate, a) : a;
      const to = magnet ? snapToEighth(p.rate, b) : b;
      const r1 = z.row;
      const r2 = Math.max(0, rowAt(p, view, Math.max(TOP_H, Math.min(y, rowY(p, view, p.tracks.length) - 1))));
      setDraftView({ ...view, area: to > from ? { from: Math.max(0, from), to, first: Math.min(r1, r2), last: Math.max(r1, r2) } : null, selectedClips: [] });
    } else if (z.kind === "area-edge" && view.area) {
      const t = magnet ? snapToEighth(p.rate, tAt(p, view, x)) : tAt(p, view, x);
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
    } else if (d.moved && draftView) {
      props.onView(draftView);
    } else if (!d.moved) click(d.zone, x, e.shiftKey);
    void y;
    setDraft(null);
    setDraftView(null);
    setGhost(null);
    setReadout(null);
  }

  function click(z: Zone, x: number, shift: boolean) {
    const t = Math.max(0, tAt(committed, view, x));
    if (z.kind === "ruler") props.onView({ ...view, playhead: t });
    else if (z.kind === "select" || z.kind === "grab" || z.kind === "slip") {
      const track = committed.tracks[z.row]?.id ?? null;
      const clip = z.clip;
      const sel = clip === null ? (shift ? view.selectedClips : []) : shift ? (view.selectedClips.includes(clip) ? view.selectedClips.filter((c) => c !== clip) : [...view.selectedClips, clip]) : [clip];
      props.onView({ ...view, selectedClips: sel, selectedTrack: track, area: null, playhead: t });
    }
  }

  const hint = readout ?? (hover.kind === "fade" ? FADE_HINTS[hover.part] : HINTS[hover.kind]);
  const rowsBottom = rowY(project, shown, project.tracks.length);
  return (
    <div style={{ display: "grid", gridTemplateRows: "1fr auto", height: "100%", minHeight: 0 }}>
      <div style={{ display: "grid", gridTemplateColumns: `${COLUMN_W}px 1fr`, minHeight: 0, border: "1px solid var(--md-line)", borderRadius: 12, overflow: "hidden" }}>
        <div style={{ position: "relative", background: "var(--md-bg)", borderRight: "1px solid var(--md-line)" }} aria-label="Channels">
          <div style={{ height: TOP_H, display: "flex", alignItems: "end", padding: "0 8px 6px", color: "var(--md-text-3)", fontSize: 11.5, boxSizing: "border-box" }}>Channels</div>
          {project.tracks.map((t, i) => (
            <div
              key={t.id}
              data-testid={`channel-${i}`}
              data-guide="channel-header"
              aria-label={`Channel ${t.name}`}
              onClick={() => props.onView({ ...view, selectedTrack: t.id })}
              style={{ position: "absolute", top: rowY(project, shown, i), height: rowH(project, shown, i) ?? ROW_H, left: 0, right: 0, borderBottom: "1px solid var(--md-line)", borderLeft: `4px solid var(--md-hue-${t.hue % 8})`, background: t.id === view.selectedTrack ? "var(--md-surface-2)" : "var(--md-surface-1)", padding: "6px 6px 0 8px", boxSizing: "border-box" }}
            >
              <div style={{ fontWeight: 700, fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.name}</div>
              <div style={{ display: "flex", gap: 3, marginTop: 4 }}>
                <button className="md-mini" data-guide="mute" aria-pressed={t.mute} aria-label={`Mute ${t.name}`} onClick={(e) => { e.stopPropagation(); props.onTrack(t.id, { mute: !t.mute }); }}>M</button>
                <button className="md-mini" data-guide="solo" aria-pressed={t.solo} aria-label={`Solo ${t.name}`} onClick={(e) => { e.stopPropagation(); props.onTrack(t.id, { solo: !t.solo }); }}>S</button>
                {props.onArmRecord && (
                  <button className="md-mini md-rec" aria-pressed={props.recArmed === t.id} aria-label={`Arm ${t.name} for recording`} data-guide="record-arm" onClick={(e) => { e.stopPropagation(); props.onArmRecord!(t.id); }}>R</button>
                )}
              </div>
              {(() => {
                // The reminder that ↑ ↓ tries the channel's other takes (p. 19).
                const n = t.family === null ? 0 : project.pool.filter((x) => x.family === t.family).length;
                return n > 0 ? <div data-testid={`takes-${i}`} data-guide="takes-label" style={{ color: "var(--md-text-3)", fontSize: 11, marginTop: 3, whiteSpace: "nowrap" }}>{n} {n === 1 ? "take" : "takes"} · ↑ ↓</div> : null;
              })()}
            </div>
          ))}
          <div style={{ position: "absolute", top: rowsBottom, left: 0, right: 0, bottom: 0 }} />
        </div>
        <div ref={box} style={{ position: "relative", minWidth: 0, minHeight: 0 }}>
          <canvas
            ref={canvas}
            data-testid="deck-canvas"
            data-guide="timeline"
            role="application"
            aria-label={`Timeline: ${project.tracks.length} channels, ${project.tracks.reduce((n, t) => n + t.clips.length, 0)} clips. ${hint}`}
            style={{ width: "100%", height: "100%", display: "block", cursor: CURSORS[hover.kind], touchAction: "none" }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerLeave={() => !drag.current && setHover({ kind: "none" })}
            onDoubleClick={(e) => {
              const { x, y } = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
              const z = zoneAt(committed, view, x, y);
              if (z.kind === "ruler" || (z.kind === "select" && z.clip === null)) props.onView({ ...view, t0: 0, pps: -1 }); // -1 asks the room to fit
            }}
          />
        </div>
      </div>
      <div data-testid="deck-hint" data-guide="deck-hint" style={{ color: "var(--md-text-3)", fontSize: 11.5, padding: "6px 2px", minHeight: 18 }}>{hint || "Hover a clip to see what dragging does there."}</div>
      <span hidden data-testid="x-of-playhead">{Math.round(xOf(project, shown, shown.playhead))}</span>
    </div>
  );
}
