// The Noise editor's window (docs/spec/modules/noise-editor.md; pp. 40–42; demo
// spectrogram-noise-editor.html). A spectrogram of the clip's audio in source time. Draw Noise
// samples (dashed) over stretches where only the noise is heard, and Treat areas (solid) where it
// is removed; with no Treat area the whole clip is treated. Click selects, drag moves, Delete
// removes; the table types exact edges. Every change is one named step. No Apply: the clip
// renders on its own and the tiles report what was measured.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { auxNode } from "@md/graph";
import { NOISE_DEFAULTS, NOISE_RANGES, setNoise, samples, setNoiseAreas, type NoiseArea, type NoiseModule } from "@md/project";
import { NumberField, paintSetup, STATE_TEXT, type WinProps } from "./windows.tsx";

const W = 560;
const H = 220;
/** Pointer travel below which a press is a click, not a drag. */
const CLICK_PX = 4;

type Kind = NoiseArea["kind"];

export function NoiseBody(p: WinProps & { m: NoiseModule }) {
  const t = p.track;
  const view = p.noiseView?.(t.id) ?? null;
  const stats = p.noiseStats?.(t.id, p.m.id) ?? null;
  const st = p.renderState(auxNode(t.id));
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useRef<{ src: Uint8Array; tint: string; c: HTMLCanvasElement } | null>(null);
  const [tool, setTool] = useState<Kind>("noise");
  const [sel, setSel] = useState<number | null>(null);
  const [draft, setDraft] = useState<readonly NoiseArea[] | null>(null);
  const [rubber, setRubber] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const drag = useRef<{ mode: "draw" | "move"; i: number; x0: number; y0: number; moved: boolean } | null>(null);
  const areas = draft ?? p.m.areas;
  const what = (k: Kind) => (k === "noise" ? "Noise sample" : "Treat area");
  const name = (a: NoiseArea, i: number) => `${what(a.kind)} ${areas.slice(0, i + 1).filter((b) => b.kind === a.kind).length}`;

  // Source samples and pitch to the canvas and back (log pitch axis, row 0 at the bottom).
  const span = view ? view.to - view.from : 1;
  const sx = (s: number) => (view ? ((s - view.from) / span) * W : 0);
  const xs = (x: number) => (view ? view.from + Math.round((Math.min(W, Math.max(0, x)) / W) * span) : 0);
  const S = samples;
  const fy = (f: number) => (view ? H - (Math.log(f / view.fmin) / Math.log(view.fmax / view.fmin)) * H : 0);
  const yf = (y: number) => (view ? view.fmin * (view.fmax / view.fmin) ** ((H - Math.min(H, Math.max(0, y))) / H) : 0);
  const secs = (s: number) => (view ? (s - view.from) / view.rate : 0);

  useEffect(() => {
    const c = canvas.current;
    const s = c && paintSetup(c);
    if (!s || !view) return;
    const { g, v } = s;
    // The spectrogram, tinted with the theme's colour; rebuilt only when the data or tint change.
    const tint = v("--md-teal");
    if (!image.current || image.current.src !== view.bytes || image.current.tint !== tint) {
      const off = document.createElement("canvas");
      off.width = view.cols;
      off.height = view.rows;
      const o = off.getContext("2d")!;
      o.fillStyle = tint;
      o.fillRect(0, 0, 1, 1);
      const [r, gg, b] = o.getImageData(0, 0, 1, 1).data;
      const img = o.createImageData(view.cols, view.rows);
      for (let row = 0; row < view.rows; row++) {
        for (let col = 0; col < view.cols; col++) {
          const k = ((view.rows - 1 - row) * view.cols + col) * 4;
          img.data[k] = r!;
          img.data[k + 1] = gg!;
          img.data[k + 2] = b!;
          img.data[k + 3] = view.bytes[row * view.cols + col]!;
        }
      }
      o.putImageData(img, 0, 0);
      image.current = { src: view.bytes, tint, c: off };
    }
    g.imageSmoothingEnabled = true;
    g.drawImage(image.current.c, 0, 0, W, H);
    // Pitch grid.
    g.strokeStyle = v("--md-line");
    g.lineWidth = 1;
    g.fillStyle = v("--md-text-3");
    g.font = `10px ${v("--md-mono")}`;
    for (const [f, l] of [[100, "100"], [1000, "1k"], [10000, "10k"]] as const) {
      if (f <= view.fmin || f >= view.fmax) continue;
      g.beginPath();
      g.moveTo(0, fy(f) + 0.5);
      g.lineTo(W, fy(f) + 0.5);
      g.stroke();
      g.fillText(l, W - 26, fy(f) - 3);
    }
    // Outside the Treat areas is dimmed: nothing there is changed.
    const treat = areas.filter((a) => a.kind === "treat");
    if (treat.length) {
      g.save();
      g.beginPath();
      g.rect(0, 0, W, H);
      for (const a of treat) g.rect(sx(a.to), fy(a.low), sx(a.from) - sx(a.to), fy(a.high) - fy(a.low));
      g.fillStyle = v("--md-bg");
      g.globalAlpha = 0.55;
      g.fill("evenodd");
      g.restore();
    }
    areas.forEach((a, i) => {
      const x = sx(a.from);
      const y = fy(a.high);
      const w = sx(a.to) - x;
      const h = fy(a.low) - y;
      g.strokeStyle = a.kind === "noise" ? v("--md-teal") : v("--md-amber");
      g.lineWidth = i === sel ? 2.5 : 1.5;
      g.setLineDash(a.kind === "noise" ? [5, 4] : []);
      g.strokeRect(x + 0.5, y + 0.5, w, h);
      g.setLineDash([]);
      g.fillStyle = v("--md-text");
      g.font = `600 10px ${v("--md-sans")}`;
      g.fillText(name(a, i), x + 4, y + 12);
    });
    if (rubber) {
      g.strokeStyle = tool === "noise" ? v("--md-teal") : v("--md-amber");
      g.lineWidth = 1.5;
      g.setLineDash(tool === "noise" ? [5, 4] : []);
      g.strokeRect(Math.min(rubber.x0, rubber.x1) + 0.5, Math.min(rubber.y0, rubber.y1) + 0.5, Math.abs(rubber.x1 - rubber.x0), Math.abs(rubber.y1 - rubber.y0));
      g.setLineDash([]);
    }
  });

  if (!view) return <p className="md-hint">This clip has no audio to show.</p>;

  const commit = (next: readonly NoiseArea[], label: string) => p.onEdit(`${label} · ${t.name}`, (q) => setNoiseAreas(q, t.id, p.m.id, next));
  const at = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H] as const;
  };
  const hit = (x: number, y: number) => {
    for (let i = areas.length - 1; i >= 0; i--) {
      const a = areas[i]!;
      if (x >= sx(a.from) && x <= sx(a.to) && y >= fy(a.high) && y <= fy(a.low)) return i;
    }
    return -1;
  };
  const shape = (x0: number, y0: number, x1: number, y1: number, kind: Kind): NoiseArea => {
    const from = xs(Math.min(x0, x1));
    const to = Math.max(from + 1, xs(Math.max(x0, x1)));
    const low = Math.round(yf(Math.max(y0, y1)));
    const high = Math.max(low + 1, Math.round(yf(Math.min(y0, y1))));
    return { kind, from: S(from), to: S(to), low: Math.max(10, low), high: Math.min(24_000, high) };
  };

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const [x, y] = at(e);
    const i = hit(x, y);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { mode: i >= 0 ? "move" : "draw", i, x0: x, y0: y, moved: false };
    if (i >= 0) setSel(i);
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = at(e);
    if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < CLICK_PX) return;
    d.moved = true;
    if (d.mode === "draw") setRubber({ x0: d.x0, y0: d.y0, x1: x, y1: y });
    else {
      const a = p.m.areas[d.i]!;
      const ds = xs(sx(a.from) + x - d.x0) - a.from;
      const from = Math.min(Math.max(view.from, a.from + ds), view.to - (a.to - a.from));
      // Pitch moves keep the area's width in octaves.
      const k = yf(fy(a.low) + y - d.y0) / a.low;
      const kk = Math.min(Math.max(k, 10 / a.low), 24_000 / a.high);
      const moved: NoiseArea = { ...a, from: S(from), to: S(from + (a.to - a.from)), low: Math.round(a.low * kk), high: Math.round(a.high * kk) };
      setDraft(p.m.areas.map((b, j) => (j === d.i ? moved : b)));
    }
  };
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const [x, y] = at(e);
    if (d.mode === "draw") {
      setRubber(null);
      if (!d.moved) {
        setSel(null);
        return;
      }
      const a = shape(d.x0, d.y0, x, y, tool);
      setSel(areas.length);
      commit([...p.m.areas, a], `Draw ${what(tool)}`);
    } else if (d.moved && draft) {
      setDraft(null);
      commit(draft, `Move ${name(p.m.areas[d.i]!, d.i)}`);
    }
  };
  const remove = (i: number) => {
    setSel(null);
    commit(p.m.areas.filter((_, j) => j !== i), `Remove ${name(p.m.areas[i]!, i)}`);
  };
  const key = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if ((e.key === "Delete" || e.key === "Backspace") && sel !== null && p.m.areas[sel]) {
      e.preventDefault();
      e.stopPropagation();
      remove(sel);
    }
  };
  const editArea = (i: number, patch: Partial<NoiseArea>, label: string) => commit(p.m.areas.map((a, j) => (j === i ? { ...a, ...patch } : a)), `${name(p.m.areas[i]!, i)} ${label}`);
  const set = (patch: Parameters<typeof setNoise>[3], label: string) => p.onEdit(`Noise editor ${label} · ${t.name}`, (q) => setNoise(q, t.id, p.m.id, patch));
  const hasNoise = p.m.areas.some((a) => a.kind === "noise");
  const atDefaults = (Object.keys(NOISE_DEFAULTS) as (keyof typeof NOISE_DEFAULTS)[]).every((k) => p.m[k] === NOISE_DEFAULTS[k]);
  // A sample that lies outside every Treat area is left as it is, so it measures no change.
  const treats = p.m.areas.filter((a) => a.kind === "treat");
  const meets = (a: NoiseArea, b: NoiseArea) => a.from < b.to && b.from < a.to && a.low < b.high && b.low < a.high;
  const untouched = treats.length > 0 && p.m.areas.filter((a) => a.kind === "noise").every((a) => !treats.some((b) => meets(a, b)));
  const shortSample = stats?.modelled && stats.frames < 6;
  const fewPitches = stats?.modelled && stats.cover < 0.5;
  const clipSecs = span / view.rate;

  return (
    <div className="md-noise">
      <div className="md-row" role="group" aria-label="What a drag draws">
        <button type="button" className="md-wb" aria-pressed={tool === "noise"} onClick={() => setTool("noise")}>Noise sample</button>
        <button type="button" className="md-wb" aria-pressed={tool === "treat"} onClick={() => setTool("treat")}>Treat area</button>
        <span className="md-hint">Dashed: noise sample. Solid: treat area.</span>
      </div>
      <canvas
        ref={canvas}
        className="md-graph"
        style={{ width: W, height: H, marginTop: 8 }}
        tabIndex={0}
        role="img"
        aria-label={`Spectrogram of ${t.name}, ${clipSecs.toFixed(1)} seconds. ${areas.length ? areas.map((a, i) => name(a, i)).join(", ") : "No areas yet"}.`}
        data-testid="noise-spectrogram"
        data-guide="noise-editor"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onKeyDown={key}
      />
      {!hasNoise && <p className="md-hint" data-testid="noise-empty">Draw a noise sample over a stretch where only the noise is heard.</p>}
      {areas.length > 0 && (
        <table className="md-areas" aria-label="Areas">
          <thead><tr><th>Area</th><th>Start</th><th>End</th><th>Low</th><th>High</th><th /></tr></thead>
          <tbody>
            {p.m.areas.map((a, i) => (
              <tr key={i} data-testid="noise-area" aria-selected={i === sel} onClick={() => setSel(i)}>
                <td>{name(a, i)}</td>
                <td><NumberField label="" name={`${name(a, i)} start`} unit="s" value={secs(a.from)} min={0} max={secs(a.to) - 0.001} onCommit={(v) => editArea(i, { from: S(view.from + Math.round(v * view.rate)) }, "start")} /></td>
                <td><NumberField label="" name={`${name(a, i)} end`} unit="s" value={secs(a.to)} min={secs(a.from) + 0.001} max={clipSecs} onCommit={(v) => editArea(i, { to: S(view.from + Math.round(v * view.rate)) }, "end")} /></td>
                <td><NumberField label="" name={`${name(a, i)} low edge`} unit="Hz" value={a.low} min={10} max={a.high - 1} onCommit={(v) => editArea(i, { low: Math.round(v) }, "low edge")} /></td>
                <td><NumberField label="" name={`${name(a, i)} high edge`} unit="Hz" value={a.high} min={a.low + 1} max={24_000} onCommit={(v) => editArea(i, { high: Math.round(v) }, "high edge")} /></td>
                <td><button type="button" className="md-wb" aria-label={`Remove ${name(a, i)}`} onClick={() => remove(i)}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="md-panel">
        {(Object.keys(NOISE_RANGES) as (keyof typeof NOISE_RANGES)[]).map((k) => {
          const [lo, hi, label, unit] = NOISE_RANGES[k];
          return <NumberField key={k} label={label} unit={unit} value={p.m[k]} min={lo} max={hi} onCommit={(v) => set({ [k]: v }, label.toLowerCase())} />;
        })}
      </div>
      <div className="md-panel">
        <span className="md-row" role="group" aria-label="Stereo handling">
          Stereo
          <button type="button" className="md-wb" aria-pressed={p.m.linked} onClick={() => !p.m.linked && set({ linked: true }, "stereo linked")}>Linked</button>
          <button type="button" className="md-wb" aria-pressed={!p.m.linked} onClick={() => p.m.linked && set({ linked: false }, "stereo independent")}>Independent</button>
        </span>
        <span className="md-row" role="group" aria-label="Pitches the noise sample does not cover">
          Beyond the sample
          <button type="button" className="md-wb" aria-pressed={p.m.extend === 0} onClick={() => p.m.extend !== 0 && set({ extend: 0 }, "beyond the sample, leave alone")}>Leave alone</button>
          <button type="button" className="md-wb" aria-pressed={p.m.extend === 1} onClick={() => p.m.extend !== 1 && set({ extend: 1 }, "beyond the sample, extend 1 octave")}>Extend 1 octave</button>
        </span>
        <button type="button" className="md-wb" disabled={atDefaults} onClick={() => set({ ...NOISE_DEFAULTS }, "reset settings")}>Reset settings</button>
      </div>
      <div className="md-tiles" data-testid="noise-tiles">
        <div>
          <span className="md-lbl">Noise inside your samples</span>
          <b className="md-val" data-testid="noise-reduction">{stats?.modelled ? `${stats.reductionDb.toFixed(1)} dB` : "—"}</b>
          <span className="md-hint">{!hasNoise ? "Draw a noise sample to start." : untouched ? "The samples lie outside the treat areas, so they are left as they are." : treats.length ? "Energy after versus before, where the samples meet the treat areas." : "Energy in the sample areas after versus before."}</span>
        </div>
        <div className={shortSample || fewPitches ? "md-warn" : undefined}>
          <span className="md-lbl">Model</span>
          <b className="md-val">{stats?.modelled ? `${stats.frames < 10 ? stats.frames.toFixed(1) : Math.round(stats.frames)} frames` : "—"}</b>
          <span className="md-hint" data-testid="noise-confidence">
            {!stats ? "Waiting for a render." : !stats.modelled ? (hasNoise ? "The noise samples lie outside the clip, so nothing was learnt." : "Draw a noise sample to start.") : shortSample ? "A short sample: the model is rough. Draw a longer stretch of noise." : `Independent frames behind each pitch; ${Math.round(stats.cover * 100)}% of the pitches are sampled.`}
          </span>
        </div>
        <div>
          <span className="md-lbl">Level change</span>
          <b className="md-val">{stats?.modelled ? `${stats.levelDb.toFixed(1)} dB` : "—"}</b>
          <span className="md-hint">The whole clip after versus before.</span>
        </div>
      </div>
      <p className={`md-state-line md-${st}`} role="status" data-testid="noise-state">{STATE_TEXT[st]}</p>
    </div>
  );
}
