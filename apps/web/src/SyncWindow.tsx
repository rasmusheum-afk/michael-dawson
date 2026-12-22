// The sync window (owner's notes, 2026-12-10): a library file opened large to line it up with the
// song once. Its timestamp goes on a transient (drag across it: the strongest onset in the
// highlight) or on a point clicked or typed by hand; where it falls in the song is typed (bar.beat
// or seconds) and nudged with ← → while the file plays over the mix (Space). Over the waveform lie
// the song's bars, keys and chords, and the bar with the file's name drags it along them as a clip
// on the Deck (owner's notes, 2026-12-21). From then on the file keeps that place: swapped in, it
// is already lined up. Every change is one named step.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { peakRange, PEAK_BLOCK } from "@md/audio";
import { barAndBeat, barName, barStart, beatAt, beatTime, keyBlocks, parsePlace, placeName, sourceZero } from "@md/project";
import { alpha, frameFor, LANE_COLOUR, readPalette, useMovable } from "@md/ui";
import type { Session } from "./session/session.ts";
import { usePanelFocus } from "./Studio.tsx";

/** The closest the waveform zooms: 16 samples a pixel (a peak block spans four pixels). */
const MIN_SPP = 16;
/** Above the waveform: the bar numbers, the keys and the chords (16 px each), then the file's bar. */
const ROW = 16;
const SONG_H = 3 * ROW;
const HEAD_H = SONG_H + 18;
/** How near a line pulls the file while it is dragged, in pixels. */
const PULL = 8;

/** "−6 dB" with a true minus, "0 dB". */
const dbText = (db: number) => (db < 0 ? `−${-db} dB` : `${db} dB`);

export function SyncWindow({ s }: { s: Session }) {
  const ref = usePanelFocus<HTMLDivElement>();
  const [frame] = useState(() => frameFor("large"));
  const mv = useMovable(() => ({ x: frame.x, y: frame.y }));
  const f = s.syncing!;
  const p = s.project;
  const rate = p.rate;
  const src = s.syncSource();
  const placed = s.syncZero();
  const hit = src?.hit ?? null;
  const [view, setView] = useState({ from: 0, to: f.frames });
  const [drag, setDrag] = useState<{ a: number; b: number; x0: number; moved: boolean } | null>(null);
  /** The file on its way along the song: where it was, where it is now, and the view it began in. */
  const [carry, setCarry] = useState<{ x0: number; zero0: number; zero: number; from: number; to: number; moved: boolean } | null>(null);
  const [onBar, setOnBar] = useState<"wave" | "file" | "song">("wave");
  const [hitText, setHitText] = useState<string | null>(null);
  const [fallsText, setFallsText] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 600, h: 220 });
  const peaks = s.peaks.get(f.id) ?? null;
  const owner = src?.family ? p.tracks.find((t) => t.family === src.family) ?? null : null;
  const on = p.tracks.find((t) => t.clips.some((c) => c.source === src?.id)) ?? null;
  const hue = (owner ?? on)?.hue ?? null;
  const playing = s.syncPlaying;
  const zero = carry?.zero ?? placed;
  const cursor = playing || s.syncMark !== null ? (playing ? s.view.playhead : s.syncMark!) - zero : null;

  // A new file opens whole.
  useEffect(() => setView({ from: 0, to: f.frames }), [f.path, f.frames]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: Math.max(200, Math.round(el.clientWidth)), h: Math.max(160, Math.round(el.clientHeight)) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const spp = (view.to - view.from) / size.w;
  const xOf = (smp: number) => (smp - view.from) / spp;
  const sampleAt = (x: number) => Math.max(0, Math.min(f.frames - 1, Math.round(view.from + x * spp)));

  const chords = p.chords ?? [];
  const keys = keyBlocks(p, Math.max(zero + view.to, zero + f.frames) + 1);
  const beatWidth = () => {
    const b = beatAt(p, zero + view.from);
    return (beatTime(p, b + 1) - beatTime(p, b)) / spp;
  };

  // The waveform, the song's bars where the file sits, the hit, the highlight and the playhead:
  // colours read from the CSS variables on each redraw, drawn at the device pixel ratio, and drawn
  // again only when one of them changed.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const g = c.getContext("2d");
    if (!g) return;
    const k = readPalette(c);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = k.surface1;
    g.fillRect(0, 0, size.w, size.h);
    const mid = HEAD_H + (size.h - HEAD_H) / 2;
    const amp = (size.h - HEAD_H) * 0.46;
    // The song's beats and bars, mapped onto the file at its place.
    const t0 = zero + view.from;
    const t1 = zero + view.to;
    const firstBar = barAndBeat(p, Math.max(0, t0)).bar - 1;
    const lastBar = barAndBeat(p, t1).bar + 1;
    const beatPx = beatWidth();
    g.font = "10.5px ui-monospace, monospace";
    for (let bar = firstBar; bar <= lastBar; bar++) {
      const b0 = barStart(p, bar);
      const b1 = barStart(p, bar + 1);
      for (let b = b0; b < b1; b++) {
        const x = xOf(Math.round(beatTime(p, b)) - zero);
        if (x < -1 || x > size.w + 1) continue;
        const isBar = b === b0;
        if (!isBar && beatPx < 10) continue;
        g.fillStyle = alpha(k.text3, isBar ? 0.55 : 0.22);
        g.fillRect(Math.round(x), 0, 1, size.h);
        if (isBar) {
          g.fillStyle = k.text3;
          g.fillText(barName(bar), Math.round(x) + 3, 12);
        }
      }
    }
    // The song's keys and chords, where they fall on the file.
    const css = getComputedStyle(c);
    const strip = (row: number, colour: string, blocks: readonly { a: number; b: number; text: string }[]) => {
      const col = css.getPropertyValue(colour).trim() || k.text3;
      const y = row * ROW;
      for (const q of blocks) {
        const a = Math.max(0, xOf(q.a - zero));
        const b = Math.min(size.w, xOf(q.b - zero));
        if (b - a < 1) continue;
        g.fillStyle = k.surface1;
        g.fillRect(a, y + 1, b - a, ROW - 2);
        g.fillStyle = alpha(col, 0.16);
        g.fillRect(a, y + 1, b - a, ROW - 2);
        g.fillStyle = col;
        g.fillRect(a, y + 1, 2, ROW - 2);
        g.save();
        g.beginPath();
        g.rect(a, y, b - a, ROW);
        g.clip();
        g.fillStyle = k.text2;
        g.fillText(q.text, a + 5, y + 12);
        g.restore();
      }
    };
    strip(1, LANE_COLOUR.key, keys.map((q) => ({ a: q.at, b: q.end, text: q.key })));
    strip(2, LANE_COLOUR.chords, chords.map((q) => ({ a: q.start, b: q.start + q.length, text: q.symbol })));
    // The file's bar: what is dragged to move it, with its name.
    const fa = Math.max(0, xOf(0));
    const fb = Math.min(size.w, xOf(f.frames));
    if (fb > fa) {
      g.fillStyle = k.surface2;
      g.fillRect(fa, SONG_H, fb - fa, HEAD_H - SONG_H);
      g.fillStyle = alpha(hue === null ? k.text2 : (k.hues[hue % k.hues.length] ?? k.text2), carry ? 0.5 : 0.3);
      g.fillRect(fa, SONG_H, fb - fa, HEAD_H - SONG_H);
      g.save();
      g.beginPath();
      g.rect(fa, SONG_H, fb - fa, HEAD_H - SONG_H);
      g.clip();
      g.fillStyle = k.text;
      g.fillText(`${f.name} · starts on ${placeName(p, zero)}`, fa + 6, SONG_H + 13);
      g.restore();
    }
    // The highlight being dragged.
    if (drag && drag.moved) {
      const a = xOf(Math.min(drag.a, drag.b));
      const b = xOf(Math.max(drag.a, drag.b));
      g.fillStyle = alpha(k.select, 0.22);
      g.fillRect(a, HEAD_H, Math.max(1, b - a), size.h - HEAD_H);
    }
    // The waveform: min and max of the peak blocks under each pixel.
    g.fillStyle = hue === null ? k.text2 : (k.hues[hue % k.hues.length] ?? k.text2);
    if (peaks) {
      for (let x = 0; x < size.w; x++) {
        const a = view.from + x * spp;
        const fromB = Math.floor(a / PEAK_BLOCK);
        const toB = Math.max(fromB + 1, Math.ceil((a + spp) / PEAK_BLOCK));
        if (fromB < 0) continue;
        if (fromB * PEAK_BLOCK >= f.frames) break;
        const [lo, hi] = peakRange(peaks, fromB, toB);
        const y0 = mid - Math.min(1, hi) * amp;
        const y1 = mid - Math.max(-1, lo) * amp;
        g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
      }
    }
    // The file's own start and end, where they are in view.
    g.fillStyle = alpha(k.text, 0.5);
    for (const e of [0, f.frames]) {
      const x = xOf(e);
      if (x >= 0 && x <= size.w) g.fillRect(Math.round(x), 0, 1, size.h);
    }
    // The hit: its line and what it falls on.
    if (hit !== null) {
      const x = xOf(hit);
      if (x >= -1 && x <= size.w + 1) {
        g.fillStyle = k.amber;
        g.fillRect(Math.round(x) - 1, 0, 2, size.h);
        const label = `hit ${(hit / rate).toFixed(3)} s → ${placeName(p, zero + hit)}`;
        const w = g.measureText(label).width + 10;
        const lx = x + 4 + w > size.w ? x - 4 - w : x + 4;
        // At the top of the waveform: the status toast may cover the bottom for a moment.
        g.fillStyle = alpha(k.bg, 0.85);
        g.fillRect(lx, HEAD_H + 4, w, 16);
        g.fillStyle = k.amber;
        g.fillText(label, lx + 5, HEAD_H + 16);
      }
    }
    // Where the audition is.
    if (cursor !== null) {
      const x = xOf(cursor);
      if (x >= 0 && x <= size.w) {
        g.fillStyle = k.text;
        g.fillRect(Math.round(x), 0, 1, size.h);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, view, peaks, zero, hit, drag, cursor, hue, p.grid, p.chords, carry, rate, f.frames, f.name]);

  const zoom = (factor: number, at?: number) => {
    const centre = at ?? (hit !== null && hit >= view.from && hit <= view.to ? hit : (view.from + view.to) / 2);
    const span = Math.max(MIN_SPP * size.w, Math.min(f.frames, (view.to - view.from) * factor));
    let from = centre - (centre - view.from) * (span / (view.to - view.from));
    from = Math.max(0, Math.min(f.frames - span, from));
    setView({ from, to: from + span });
  };
  const pan = (px: number) => {
    const span = view.to - view.from;
    const from = Math.max(0, Math.min(f.frames - span, view.from + px * spp));
    setView({ from, to: from + span });
  };

  // The wheel zooms around the pointer, as on the Deck; sideways or with ⇧ it scrolls.
  const live = useRef({ zoom, pan, spp });
  live.current = { zoom, pan, spp };
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const x = e.clientX - c.getBoundingClientRect().left;
      if (sideways) live.current.pan(e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX);
      else live.current.zoom(Math.pow(1.0018, e.deltaY), Math.round(x * live.current.spp) + Math.round(view.from));
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    return () => c.removeEventListener("wheel", onWheel);
  }, [view.from]);

  const grab = useRef(false);
  const zoneAt = (x: number, y: number): "wave" | "file" | "song" =>
    y >= HEAD_H ? "wave" : y >= SONG_H && x >= xOf(0) && x <= xOf(f.frames) ? "file" : "song";
  /** The magnet: the hit, or the file's start without one, meets the nearest line drawn; ⌘ turns it off. */
  const pulled = (to: number, step: number, off: boolean): number => {
    if (off) return to;
    const at = to + (hit ?? 0);
    const b = beatAt(p, at);
    const bar = barAndBeat(p, Math.max(0, at)).bar;
    const lines = beatWidth() >= 10 ? [Math.floor(b), Math.floor(b) + 1] : [barStart(p, bar), barStart(p, bar + 1)];
    let best = to;
    let near = PULL * step;
    for (const l of lines) {
      const d = Math.round(beatTime(p, l)) - at;
      if (Math.abs(d) <= near) {
        near = Math.abs(d);
        best = to + d;
      }
    }
    return best;
  };

  const down = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (e.clientY - r.top < HEAD_H) {
      // On the file's bar a drag carries the file; a click there or on the song places the playhead.
      const file = zoneAt(x, e.clientY - r.top) === "file";
      setCarry({ x0: x, zero0: placed, zero: placed, from: view.from, to: view.to, moved: false });
      grab.current = file;
      return;
    }
    const a = sampleAt(x);
    setDrag({ a, b: a, x0: x, moved: false });
  };
  const move = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (carry) {
      if (!grab.current || (!carry.moved && Math.abs(x - carry.x0) < 3)) return;
      const step = (carry.to - carry.from) / size.w;
      const to = pulled(Math.round(carry.zero0 + (x - carry.x0) * step), step, e.metaKey || e.ctrlKey);
      // The song stays where it is on the screen and the file moves over it.
      const d = to - carry.zero0;
      setView({ from: carry.from - d, to: carry.to - d });
      setCarry({ ...carry, zero: to, moved: true });
      return;
    }
    if (!drag) return setOnBar(zoneAt(x, e.clientY - r.top));
    setDrag({ ...drag, b: sampleAt(x), moved: drag.moved || Math.abs(x - drag.x0) >= 3 });
  };
  const up = () => {
    if (carry) {
      setCarry(null);
      if (!carry.moved) s.syncPlaceMark(zero + Math.round(view.from + carry.x0 * spp));
      else if (carry.zero !== carry.zero0) s.syncMoveTo(carry.zero);
      return;
    }
    const d = drag;
    setDrag(null);
    if (!d) return;
    // A highlight finds the transient in it; a click sets the hit exactly there, by hand.
    if (d.moved) s.syncFindHit(d.a, d.b);
    else s.syncSetHit(d.a);
  };

  // Enter in a field commits it and gives the keys back to the window, so ← → nudge at once;
  // leaving a field commits what was typed in it. The typing is kept in a ref too, so the blur
  // that follows Enter finds it already committed.
  const typed = useRef<{ hit: string | null; falls: string | null }>({ hit: null, falls: null });
  const commitHit = () => {
    const raw = typed.current.hit;
    typed.current.hit = null;
    setHitText(null);
    if (raw === null) return;
    const t = raw.trim().replace(/\s*s$/, "");
    const v = Number(t);
    if (t === "" || !Number.isFinite(v)) return s.say("Type the hit's time in the file in seconds, such as 3.214.", true);
    s.syncSetHit(Math.round(v * rate));
  };
  const commitFalls = () => {
    const raw = typed.current.falls;
    typed.current.falls = null;
    setFallsText(null);
    if (raw === null) return;
    const r = parsePlace(p, raw);
    if (typeof r === "string") return s.say(r, true);
    s.syncFallsOn(r);
  };

  const now = (t: number) => t >= zero && t < zero + f.frames;
  const said = [...new Set(keys.filter((q) => q.end > zero && now(q.at) || (q.at <= zero && q.end > zero)).map((q) => q.key))];
  const heard = chords.filter((q) => now(q.start)).slice(0, 8).map((q) => q.symbol);
  const here = `${said.length ? `, key ${said.join(", then ")}` : ""}${heard.length ? `, chords ${heard.join(", ")}` : ""}`;
  const where = owner ? `Filed under ${owner.name}` : on ? `On ${on.name}` : "Not in a channel";
  const placeText = src?.synced
    ? hit !== null ? `Synced: its hit falls on ${placeName(p, zero + hit)} (${((zero + hit) / rate).toFixed(3)} s).` : `Synced: it starts on ${placeName(p, zero)}.`
    : owner ? `Not synced yet: it lines up with ${owner.name}'s original, starting on ${placeName(p, src ? sourceZero(src) : zero)}.` : `Not synced yet: it starts on ${placeName(p, zero)}.`;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="md-win md-glass md-sync"
      role="dialog"
      aria-label={`Sync ${f.name}`}
      data-guide="sync-window"
      data-testid="sync-window"
      style={{ left: mv.pos.x, top: mv.pos.y, width: frame.w, height: frame.h ?? undefined, maxHeight: `calc(100vh - ${Math.max(8, Math.round(mv.pos.y) + 8)}px)` }}
      onKeyDownCapture={mv.moveKey}
      onKeyDown={(e) => {
        const target = e.target as HTMLElement;
        if (target.tagName === "INPUT" && (target as HTMLInputElement).type !== "range") return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        // On the Mix slider, Space still plays over the mix and Esc still closes; its arrows set the level.
        if (target.tagName === "INPUT" && (e.code === "Space" || e.key === "Escape")) {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === "Escape") s.closeSync();
          else if (!e.repeat) s.syncPlay();
          return;
        }
        // + and − zoom the waveform here, not the Deck behind; 0 shows the whole file.
        if (e.code === "Equal" || e.code === "NumpadAdd") {
          e.preventDefault();
          e.stopPropagation();
          zoom(0.5);
        } else if (e.code === "Minus" || e.code === "NumpadSubtract") {
          e.preventDefault();
          e.stopPropagation();
          zoom(2);
        } else if (e.code === "Digit0") {
          e.preventDefault();
          e.stopPropagation();
          setView({ from: 0, to: f.frames });
        }
      }}
    >
      <header {...mv.header} title="Drag to move the window (⌥⇧ and the arrows move it too)" data-guide="window" style={{ ["--plate" as string]: "var(--md-surface-2)", ["--edge" as string]: "var(--md-line)" }}>
        <b>Sync {f.name}</b>
        <span className="md-lib-where">{where} · {(f.frames / rate).toFixed(1)} s</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-label={`Close Sync ${f.name}`} title="Close (Esc): back to the Library" onClick={() => s.closeSync()}>×</button>
      </header>
      <div className="md-sync-body">
        <p className="md-sync-state" data-testid="sync-state" aria-live="polite">{placeText}</p>
        <div className="md-sync-row">
          <form className="md-sync-field" onSubmit={(e) => { e.preventDefault(); commitHit(); ref.current?.focus(); }}>
            <label htmlFor="sync-hit">Hit in the file</label>
            <input id="sync-hit" data-testid="sync-hit" inputMode="decimal" value={hitText ?? (hit === null ? "" : (hit / rate).toFixed(3))} placeholder="3.214" onChange={(e) => { typed.current.hit = e.target.value; setHitText(e.target.value); }} onBlur={commitHit} aria-describedby="sync-hint" />
            <span className="md-sync-unit">s</span>
          </form>
          <form className="md-sync-field" onSubmit={(e) => { e.preventDefault(); commitFalls(); ref.current?.focus(); }}>
            <label htmlFor="sync-falls">Falls on in the song</label>
            <input id="sync-falls" data-testid="sync-falls" value={fallsText ?? (hit === null ? "" : placeName(p, zero + hit))} placeholder="5.1 or 12.5 s" disabled={hit === null} title={hit === null ? "Set the hit first" : "bar.beat, such as 5.1, or seconds, such as 12.5 s"} onChange={(e) => { typed.current.falls = e.target.value; setFallsText(e.target.value); }} onBlur={commitFalls} />
          </form>
          <button className="md-btn" data-testid="sync-play" aria-pressed={playing} aria-keyshortcuts="Space" title="Plays the file over the mix from two seconds before its hit (Space)" onClick={() => s.syncPlay()}>{playing ? "Stop" : "Play over the mix"}</button>
          <label className="md-sync-mix" title="How loud the mix plays under the file">Mix under it <input type="range" min={-40} max={0} step={1} value={s.syncMixDb} data-testid="sync-mix" aria-label="Mix under it" aria-valuetext={dbText(s.syncMixDb)} onChange={(e) => s.setSyncMixDb(Number(e.target.value))} /> <span className="md-sync-unit">{dbText(s.syncMixDb)}</span></label>
          <span style={{ flex: 1 }} />
          <div className="md-sync-zoom" role="group" aria-label="Zoom the waveform">
            <button className="md-wb" data-testid="sync-zoom-out" aria-label="Zoom out" aria-keyshortcuts="-" title="Zoom out (−)" onClick={() => zoom(2)}>−</button>
            <button className="md-wb" data-testid="sync-zoom-in" aria-label="Zoom in" aria-keyshortcuts="+" title="Zoom in around the hit (+)" onClick={() => zoom(0.5)}>+</button>
            <button className="md-wb" data-testid="sync-fit" aria-keyshortcuts="0" title="The whole file (0, or double-click the waveform)" onClick={() => setView({ from: 0, to: f.frames })}>Whole file</button>
          </div>
        </div>
        <div className="md-sync-wave" ref={box}>
          <canvas
            ref={canvas}
            data-testid="sync-canvas"
            data-view={`${Math.round(view.from)} ${Math.round(view.to)}`}
            role="img"
            aria-label={`The waveform of ${f.name}, with the song's bars, keys and chords where it sits${here}. ${hit !== null ? `Its hit is at ${(hit / rate).toFixed(3)} s.` : "No hit set yet."} Drag across a transient to set the hit there, or click where it is.`}
            style={{ width: size.w, height: size.h, cursor: carry?.moved ? "grabbing" : onBar === "file" ? "grab" : onBar === "song" ? "default" : "crosshair", display: "block" }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={() => { if (carry) setView({ from: carry.from, to: carry.to }); setCarry(null); setDrag(null); }}
            onDoubleClick={() => setView({ from: 0, to: f.frames })}
          />
        </div>
        <p className="md-sync-hint" id="sync-hint">Drag the bar with the file's name to move it along the song (⌘ without the magnet). Or drag across a transient in the waveform to make it the hit, click to set it exactly, and type where it falls. Nudge with ← → (⇧ 10 ms, ⌥ one sample) while Space plays it over the mix; a click above the waveform sets where Space starts. Each change is one step: ⌘Z undoes it.</p>
      </div>
    </div>
  );
}
