// The Volume shaper's window (version 8, the owner's list): the envelope drawn over time in ms
// with the song's beats and their halves, amplitude down the side; its points dragged by hand
// (double-click adds or takes one away) or made from the Attack, Decay, Sustain, Hold and Release
// dials; the trigger tied to one place on the time axis, 10 ms after the envelope starts; the
// sidechain's and the channel's sound around the last trigger drawn over it, with a blend between
// them, the picture fading in afresh at each trigger; and a second graph, input level across and
// gain reduction up, where the threshold and the depth are set. Every change is one named step.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { beatTime, beatAt, setShaper, shaperShape, SHAPER_DEFAULTS, SHAPER_RANGES, type ShaperModule, type ShaperPatch, type ShaperPoint } from "@md/project";
import { Slider } from "./Slider.tsx";
import type { WinProps } from "./windows.tsx";

/** What the window draws besides the module: the trigger before the playhead and the two
 *  sounds around it (display only). */
export interface ShaperView {
  /** The trigger, in project samples; null before one. */
  readonly at: number | null;
  /** From 10 ms before the trigger, at the project's rate. */
  readonly side: Float32Array | null;
  readonly chan: Float32Array | null;
  readonly message: string | null;
}

/** The envelope's look-ahead, as the render has it (keyed.ts). */
const LOOK_MS = 10;
const W = 520;
const H = 200;
const PAD = 28;

type Settings = Omit<ShaperModule, "id" | "kind" | "bypass">;

export function ShaperBody(p: WinProps & { m: ShaperModule; shaperView?: (strip: string, module: string) => ShaperView | null }) {
  const t = p.track;
  const m = p.m;
  const [draft, setDraft] = useState<ShaperPoint[] | null>(null);
  const [blend, setBlend] = useState(0.5);
  const shown: Settings = draft ? { ...m, curve: draft } : m;
  const pts = shaperShape(shown);
  const len = Math.max(50, pts[pts.length - 1]!.t + LOOK_MS + 20);
  const span = Math.max(250, Math.ceil(len / 50) * 50);
  const xOf = (ms: number) => PAD + ((ms + LOOK_MS) / (span + LOOK_MS)) * (W - PAD - 8);
  const msOf = (x: number) => ((x - PAD) / (W - PAD - 8)) * (span + LOOK_MS) - LOOK_MS;
  const yOf = (v: number) => 12 + v * (H - 40);
  const vOf = (y: number) => Math.min(1, Math.max(0, (y - 12) / (H - 40)));
  const edit = (label: string, patch: ShaperPatch) => p.onEdit(`${label} · Volume shaper · ${t.name}`, (q) => setShaper(q, t.id, m.id, patch));
  const view = p.shaperView?.(t.id, m.id) ?? null;
  const rate = p.project.rate;

  // The beats and their halves after the trigger, at the tempo there.
  const at0 = view?.at ?? p.playhead;
  const b0 = beatAt(p.project, at0);
  const ticks: { ms: number; beat: boolean }[] = [];
  for (let k = 1; k <= 64; k++) {
    const b = Math.floor(b0 * 2) / 2 + k / 2;
    const ms = ((beatTime(p.project, b) - at0) * 1000) / rate;
    if (ms > span) break;
    if (ms > 0) ticks.push({ ms, beat: Number.isInteger(b) });
  }

  // Waves around the trigger: from 10 ms before it, over the span, as min/max columns.
  const wave = (x: Float32Array | null) => {
    if (!x || x.length === 0) return "";
    const cols = W - PAD - 8;
    const per = (((span + LOOK_MS) / 1000) * rate) / cols;
    let d = "";
    for (let c = 0; c < cols; c++) {
      let lo = 0;
      let hi = 0;
      for (let i = Math.floor(c * per); i < Math.min(x.length, Math.floor((c + 1) * per)); i++) {
        const v = x[i]!;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      const mid = H / 2;
      d += `M${PAD + c} ${mid - hi * (H / 2 - 10)}V${mid - lo * (H / 2 - 10)}`;
    }
    return d;
  };

  // Dragging a point: the ADSR shape becomes a drawn one on the first drag.
  const drag = useRef<{ i: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const local = (e: RPointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const down = (i: number) => (e: RPointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { i };
    setDraft(pts.map((q) => ({ ...q })));
  };
  const move = (e: RPointerEvent) => {
    if (!drag.current || !draft) return;
    const { x, y } = local(e);
    const i = drag.current.i;
    const lo = i === 0 ? 0 : draft[i - 1]!.t + 0.5;
    const hi = i === draft.length - 1 ? 8000 : draft[i + 1]!.t - 0.5;
    const ms = Math.round(Math.min(hi, Math.max(lo, msOf(x))) * 2) / 2;
    const next = draft.map((q, k) => (k === i ? { t: i === 0 ? 0 : ms, v: Math.round(vOf(y) * 100) / 100 } : q));
    setDraft(next);
  };
  const up = () => {
    if (!drag.current || !draft) return;
    drag.current = null;
    const d = draft;
    setDraft(null);
    edit("Envelope point", { curve: d });
  };
  const dbl = (e: React.MouseEvent) => {
    const r = svg.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const y = ((e.clientY - r.top) / r.height) * H;
    const ms = Math.round(msOf(x) * 2) / 2;
    const near = pts.findIndex((q) => Math.abs(xOf(q.t) - x) < 6 && Math.abs(yOf(q.v) - y) < 6);
    if (near > 0 && pts.length > 2) return edit("Remove envelope point", { curve: pts.filter((_, k) => k !== near) });
    if (ms <= 0) return;
    const next = [...pts, { t: ms, v: Math.round(vOf(y) * 100) / 100 }].sort((a, b) => a.t - b.t).filter((q, k, a) => k === 0 || q.t > a[k - 1]!.t);
    edit("Add envelope point", { curve: next });
  };

  // A fresh picture at each trigger fades in.
  const [fade, setFade] = useState(0);
  useEffect(() => setFade((f) => f + 1), [view?.at]);

  const line = pts.map((q, k) => `${k ? "L" : "M"}${xOf(q.t)} ${yOf(q.v)}`).join("");
  const depthTxt = `−${Number(shown.depthDb.toFixed(1))} dB`;
  const row = (label: string, k: keyof typeof SHAPER_RANGES, unit: string, step: number, scale = 1) => (
    <div className="md-row" key={k}>
      <span className="md-lbl" style={{ minWidth: 74 }}>{label}</span>
      <Slider className="md-hbar" label={label} testId={`shaper-${k}`} value={(m[k] as number) * scale} min={SHAPER_RANGES[k][0] * scale} max={SHAPER_RANGES[k][1] * scale} step={step} fine={step / 5} neutral={(SHAPER_DEFAULTS[k] as number) * scale} text={(v) => `${Number(v.toFixed(1))}${unit}`} onPreview={() => undefined} onCommit={(v) => edit(label, { [k]: v / scale, ...(k !== "threshold" && k !== "depthDb" ? { curve: undefined } : {}) } as ShaperPatch)}><i /></Slider>
      <output className="md-val">{Number(((m[k] as number) * scale).toFixed(1))}{unit}</output>
    </div>
  );
  const sources = m.sources.map((id) => p.project.tracks.find((x) => x.id === id)?.name ?? "?");
  return (
    <div className="md-shaper" data-testid="shaper" style={{ display: "grid", gap: 10 }}>
      <p className="md-hint" data-testid="shaper-sources" data-guide="shaper-sources">
        {sources.length ? `Triggered by ${sources.join(", ")}.` : "Not triggered yet: drag a channel's strip onto this tile."}
        {sources.length > 0 && m.sources.map((id, i) => <button key={id} className="md-wb" style={{ marginLeft: 6 }} aria-label={`Remove ${sources[i]} from the triggers`} onClick={() => edit(`Remove trigger ${sources[i]}`, { sources: m.sources.filter((x) => x !== id) })}>× {sources[i]}</button>)}
      </p>
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="application"
        aria-label={`Envelope over ${span} ms: down ${depthTxt} at its deepest, ${pts.length} points${m.curve ? ", drawn by hand" : ", from the dials"}. The trigger is the line at 0 ms. Drag a point; double-click adds one or takes one away.`}
        data-testid="shaper-envelope"
        data-guide="shaper-envelope"
        style={{ background: "var(--md-well)", borderRadius: 10, touchAction: "none", userSelect: "none" }}
        onPointerMove={move}
        onPointerUp={up}
        onDoubleClick={dbl}
      >
        {ticks.map((k) => <line key={k.ms} x1={xOf(k.ms)} x2={xOf(k.ms)} y1={8} y2={H - 24} stroke="var(--md-line)" strokeOpacity={k.beat ? 0.9 : 0.4} strokeDasharray={k.beat ? undefined : "2 3"} />)}
        {[0, 50, 100, 200, 400, 800, 1600].filter((ms) => ms <= span).map((ms) => <text key={ms} x={xOf(ms)} y={H - 8} fontSize="10" fill="var(--md-text-3)" textAnchor="middle">{ms} ms</text>)}
        <text x={4} y={16} fontSize="10" fill="var(--md-text-3)">0 dB</text>
        <text x={4} y={H - 28} fontSize="10" fill="var(--md-text-3)">{depthTxt}</text>
        <g key={fade} className="md-shaper-waves" style={{ animation: "md-fadein 180ms ease-out" }}>
          {view?.side && <path d={wave(view.side)} stroke="var(--md-amber)" strokeOpacity={0.15 + 0.6 * (1 - blend)} fill="none" />}
          {view?.chan && <path d={wave(view.chan)} stroke="var(--md-text-2)" strokeOpacity={0.15 + 0.6 * blend} fill="none" />}
        </g>
        <line x1={xOf(0)} x2={xOf(0)} y1={6} y2={H - 22} stroke="var(--md-amber)" strokeWidth="1.5" data-testid="shaper-trigger" />
        <text x={xOf(0) + 3} y={18} fontSize="10" fill="var(--md-amber)">trigger</text>
        <path d={line} fill="none" stroke="hsl(52 95% 62%)" strokeWidth="2.2" />
        {pts.map((q, i) => (
          <circle key={i} cx={xOf(q.t)} cy={yOf(q.v)} r={5} fill="hsl(52 95% 62%)" stroke="var(--md-bg)" strokeWidth="1.5" style={{ cursor: "grab" }} onPointerDown={down(i)} aria-hidden="true" />
        ))}
      </svg>
      <div className="md-row" data-guide="shaper-blend">
        <span className="md-lbl" style={{ minWidth: 74 }}>Show</span>
        <Slider className="md-hbar" label="Blend between the sidechain and the channel" testId="shaper-blend" value={blend * 100} min={0} max={100} step={5} fine={1} neutral={50} text={(v) => (v < 5 ? "the sidechain" : v > 95 ? "the channel" : `${Math.round(100 - v)} % sidechain, ${Math.round(v)} % channel`)} onPreview={(v) => v !== null && setBlend(v / 100)} onCommit={(v) => setBlend(v / 100)}><i /></Slider>
        <output className="md-val">{view?.at === null || !view ? (view?.message ?? "no trigger yet") : "last trigger"}</output>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.2fr) minmax(0, 1fr)", gap: 18, alignItems: "start" }}>
        <div role="group" aria-label="Envelope dials" data-guide="shaper-adsr">
          {row("Attack", "attackMs", " ms", 1)}
          {row("Decay", "decayMs", " ms", 5)}
          {row("Sustain", "sustain", " %", 1, 100)}
          {row("Hold", "holdMs", " ms", 5)}
          {row("Release", "releaseMs", " ms", 5)}
          {m.curve && <button className="md-wb" data-testid="shaper-to-dials" onClick={() => edit("Envelope from the dials", { curve: undefined })}>Use the dials again</button>}
        </div>
        <div role="group" aria-label="Trigger" data-guide="shaper-trigger">
          <svg viewBox="0 0 160 120" width="100%" height="110" aria-label={`Trigger: at ${m.threshold} dBFS on the sidechain the channel goes down ${depthTxt}.`} role="img" style={{ background: "var(--md-well)", borderRadius: 10 }}>
            {(() => {
              const x = 10 + ((m.threshold + 60) / 60) * 140;
              const y = 10 + (m.depthDb / 48) * 100;
              return (
                <>
                  <path d={`M10 10H${x}V${y}H150`} fill="none" stroke="hsl(52 95% 62%)" strokeWidth="2" />
                  <line x1={x} x2={x} y1={6} y2={114} stroke="var(--md-amber)" strokeDasharray="3 3" />
                  <text x={4} y={118} fontSize="8" fill="var(--md-text-3)">−60 in</text>
                  <text x={128} y={118} fontSize="8" fill="var(--md-text-3)">0 dBFS</text>
                </>
              );
            })()}
          </svg>
          {row("Threshold", "threshold", " dBFS", 1)}
          {row("Depth", "depthDb", " dB", 0.5)}
        </div>
      </div>
    </div>
  );
}
