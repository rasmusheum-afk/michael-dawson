// The Spectral Attenuator's window (docs/spec/modules/spectral-attenuator.md; pp. 47–48). One
// display and three controls with one job: find harshness above about 2 kHz and turn it down. The
// display runs from 1 to 20 kHz on a log axis; the cut hangs from 0 dB as a filled area (the mean
// over the clip) with a line for the deepest moment; outside the range is shaded and untouched.
// The range's two edges are dragged on the display or typed. Depth, Sensitivity and Speed sit
// below; Sharpness, Stereo, Mix and Output trim sit under Detail. The resonances the last render
// found are listed in words. Every change is one named step; the clip renders again (hatched until
// it has).
import { useRef, useState } from "react";
import { auxNode } from "@md/graph";
import { SPECTRAL_DEFAULTS, SPECTRAL_RANGE, SPECTRAL_SENSITIVITY, SPECTRAL_SHARPNESS, setSpectral, type SpectralModule } from "@md/project";
import type { SpectralView } from "./Desk.tsx";
import { rove } from "./BloomBody.tsx";
import { NumberField, STATE_TEXT, type WinProps } from "./windows.tsx";

type Settings = Omit<SpectralModule, "id" | "kind" | "bypass">;
const F0 = 1_000, F1 = 20_000;
/** The deepest cut the engine makes (p. 47's "hard ceiling"), and the display's floor. */
export const SPECTRAL_CEILING_DB = 12;

/** A frequency in words: 2.5 kHz, 800 Hz. */
export function hzWords(f: number): string {
  return f >= 1_000 ? `${(f / 1_000).toFixed(f < 10_000 ? 1 : 0).replace(/\.0$/, "")} kHz` : `${Math.round(f)} Hz`;
}

/** Speed in words: Smooth at 0, Quick at 100, and its smoothing time (800 ms down to 25 ms). */
export function speedWords(speed: number): string {
  const ms = 800 * (25 / 800) ** speed;
  return `${speed < 0.34 ? "Smooth" : speed > 0.66 ? "Quick" : "Medium"}, about ${ms < 100 ? Math.round(ms) : Math.round(ms / 10) * 10} ms`;
}

/** The cut picture folded over time: per row, the mean and the deepest cut in dB. */
export function foldCut(cut: Uint8Array, cols: number): { mean: number[]; peak: number[] } {
  const rows = cols > 0 ? Math.floor(cut.length / cols) : 0;
  const mean: number[] = [], peak: number[] = [];
  for (let q = 0; q < rows; q++) {
    let s = 0, m = 0;
    for (let c = 0; c < cols; c++) {
      const v = cut[q * cols + c]! / 10;
      s += v;
      if (v > m) m = v;
    }
    mean.push(s / cols);
    peak.push(m);
  }
  return { mean, peak };
}

/** Clamp a dragged edge to its limits, as the demo does: the high edge stays at least half as high again. */
export function clampEdge(edge: "lo" | "hi", f: number, s: { lo: number; hi: number }): number {
  const R = SPECTRAL_RANGE;
  // To 10 Hz, rounded away from the other edge, so a clamped edge is always one the range keeps.
  if (edge === "lo") return Math.floor(Math.min(Math.min(R.loMax, s.hi / R.ratio), Math.max(R.loMin, f)) / 10) * 10;
  return Math.ceil(Math.max(Math.max(R.hiMin, s.lo * R.ratio), Math.min(R.hiMax, f)) / 10) * 10;
}

export function SpectralBody(p: WinProps & { m: SpectralModule }) {
  const t = p.track;
  const m = p.m;
  const v: SpectralView | null = p.spectralView?.(t.id, m.id) ?? null;
  const st = p.renderState(auxNode(t.id));
  const set = (label: string, patch: Partial<Settings>) => p.onEdit(`${label} · ${t.name}`, (q) => setSpectral(q, t.id, m.id, patch));
  const [drag, setDrag] = useState<{ edge: "lo" | "hi"; f: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const lo = drag?.edge === "lo" ? drag.f : m.lo;
  const hi = drag?.edge === "hi" ? drag.f : m.hi;

  const W = 560, H = 170, L = 34, R = 10, T = 10, B = 22;
  const X = (f: number) => L + (Math.log(f / F0) / Math.log(F1 / F0)) * (W - L - R);
  const Fx = (x: number) => F0 * (F1 / F0) ** Math.min(1, Math.max(0, (x - L) / (W - L - R)));
  const Y = (db: number) => T + (db / SPECTRAL_CEILING_DB) * (H - T - B);
  const fold = v ? foldCut(v.stats.cut, v.stats.cols) : null;
  const rows = fold?.mean.length ?? 0;
  const rowF = (q: number) => F0 * (F1 / F0) ** ((q + 0.5) / rows);
  const area = fold ? `M${X(F0)},${Y(0)} ${fold.mean.map((d, q) => `L${X(rowF(q)).toFixed(1)},${Y(d).toFixed(1)}`).join(" ")} L${X(F1)},${Y(0)} Z` : "";
  const peakLine = fold ? fold.peak.map((d, q) => `${X(rowF(q)).toFixed(1)},${Y(d).toFixed(1)}`).join(" ") : "";

  const svgX = (e: { clientX: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return ((e.clientX - r.left) / r.width) * W;
  };
  const down = (e: React.PointerEvent<SVGSVGElement>) => {
    const x = svgX(e);
    const dl = Math.abs(x - X(m.lo)), dh = Math.abs(x - X(m.hi));
    if (Math.min(dl, dh) > 12) return;
    // No text selection and no native drag: either would cancel the pointer mid-drag.
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const edge = dl <= dh ? "lo" : "hi";
    setDrag({ edge, f: m[edge] });
  };
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    if (drag) setDrag({ edge: drag.edge, f: clampEdge(drag.edge, Fx(svgX(e)), m) });
  };
  const up = () => {
    if (!drag) return;
    setDrag(null);
    if (drag.f !== m[drag.edge]) set(drag.edge === "lo" ? "Range low edge" : "Range high edge", { [drag.edge]: drag.f });
  };

  const sens = SPECTRAL_SENSITIVITY.find((x) => x.id === m.sensitivity)!;
  const sharp = SPECTRAL_SHARPNESS.find((x) => x.octaves === m.sharpness) ?? SPECTRAL_SHARPNESS[1];
  const marks = v?.stats.marks ?? [];
  const found = !v ? "" : marks.length ? `Resonances found near ${marks.map((x) => `${hzWords(x.hz)} (cut ${x.db.toFixed(1)} dB on average)`).join(", ")}.` : v.stats.peakDb > 0.05 ? "No single resonance stands out; the cut is spread thin." : "No resonance stands out at this sensitivity, so nothing is cut.";
  const ticks = [1_000, 2_000, 5_000, 10_000, 20_000];

  return (
    <div className="md-spectral">
      <div className="md-panel" style={{ alignItems: "center", gap: 12 }}>
        <span role="status" data-testid="spectral-state" style={{ fontSize: 12, minWidth: 220, color: st === "solid" ? "var(--md-text-2)" : "var(--md-amber)" }}>{st ? STATE_TEXT[st] : ""}</span>
        <span className="md-dim" data-testid="spectral-report" style={{ fontSize: 12 }}>
          {v ? `Last render: deepest cut ${v.stats.peakDb.toFixed(1)} dB, ${v.stats.meanDb.toFixed(1)} dB on average where it acted` : ""}
        </span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" data-testid="spectral-reset" onClick={() => set("Reset Spectral Attenuator", { ...SPECTRAL_DEFAULTS })}>Reset all</button>
      </div>
      <figure data-guide="spectral-display" style={{ margin: "8px 0 0" }}>
        <svg
          ref={svg}
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          data-testid="spectral-display"
          aria-label={`The cut from 1 to 20 kHz, hanging from 0 dB. ${found} Processed range ${hzWords(lo)} to ${hzWords(hi)}.`}
          style={{ background: "var(--md-bg)", borderRadius: 6, touchAction: "none", userSelect: "none", cursor: drag ? "ew-resize" : "default", maxWidth: "100%" }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => setDrag(null)}
        >
          {[0, 3, 6, 9, 12].map((d) => (
            <g key={d}>
              <line x1={L} x2={W - R} y1={Y(d)} y2={Y(d)} stroke="var(--md-line)" strokeOpacity={d === 0 ? 1 : 0.5} />
              <text x={L - 4} y={Y(d) + 3} fontSize={9.5} textAnchor="end" fill="var(--md-text-3)">{d === 0 ? "0" : `−${d}`}</text>
            </g>
          ))}
          {ticks.map((f) => <text key={f} x={X(f)} y={H - 6} fontSize={9.5} textAnchor={f === F1 ? "end" : f === F0 ? "start" : "middle"} fill="var(--md-text-3)">{hzWords(f)}</text>)}
          {/* Outside the range nothing is touched: shaded and hatched. */}
          <rect x={L} y={T} width={Math.max(0, X(lo) - L)} height={H - T - B} fill="var(--md-text)" fillOpacity={0.06} />
          <rect x={X(hi)} y={T} width={Math.max(0, W - R - X(hi))} height={H - T - B} fill="var(--md-text)" fillOpacity={0.06} />
          {fold && <path d={area} fill="hsl(46 70% 60%)" fillOpacity={0.45} stroke="none" data-testid="spectral-area" />}
          {fold && <polyline points={peakLine} fill="none" stroke="hsl(46 70% 72%)" strokeWidth={1.2} strokeDasharray="3 2" />}
          {marks.map((x) => <line key={x.hz} x1={X(x.hz)} x2={X(x.hz)} y1={Y(0)} y2={Y(Math.min(SPECTRAL_CEILING_DB, x.db)) + 6} stroke="var(--md-text)" strokeWidth={1} />)}
          {(["lo", "hi"] as const).map((k) => {
            const x = X(k === "lo" ? lo : hi);
            return (
              <g key={k} data-testid={`spectral-edge-${k}`}>
                <line x1={x} x2={x} y1={T} y2={H - B} stroke="var(--md-text)" strokeWidth={1.4} />
                <rect x={x - 5} y={T + (H - T - B) / 2 - 11} width={10} height={22} rx={5} fill="var(--md-text)" />
              </g>
            );
          })}
          {/* Hatched while the cut drawn is older than the settings: the clip renders again. */}
          {fold && st && st !== "solid" && (
            <g data-testid="spectral-hatch">
              <defs>
                <pattern id="md-sa-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <line x1="0" y1="0" x2="0" y2="6" stroke="var(--md-text-3)" strokeWidth="1.5" />
                </pattern>
              </defs>
              <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="url(#md-sa-hatch)" fillOpacity={0.35} />
            </g>
          )}
          {!fold && <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={11} fill="var(--md-text-3)">The cut appears when the clip has rendered.</text>}
        </svg>
        <figcaption className="md-dim" style={{ fontSize: 11, marginTop: 2 }}>Filled: the mean cut over the clip. Dashed: the deepest moment. Shaded: outside the range, untouched. Drag the two edges to set the range.</figcaption>
      </figure>
      <p className="md-dim" data-testid="spectral-marks" data-guide="spectral-marks" style={{ fontSize: 12, margin: "4px 0", minHeight: "2.6em" }}>{found}</p>
      <div className="md-panel" data-guide="spectral-range" style={{ gap: 12, alignItems: "center" }}>
        <NumberField label="Range from" unit="kHz" name="Range low edge" value={lo / 1000} min={SPECTRAL_RANGE.loMin / 1000} max={SPECTRAL_RANGE.loMax / 1000} refuse onCommit={(x) => set("Range low edge", { lo: Math.round(x * 1000) })} />
        <NumberField label="to" unit="kHz" name="Range high edge" value={hi / 1000} min={SPECTRAL_RANGE.hiMin / 1000} max={SPECTRAL_RANGE.hiMax / 1000} refuse onCommit={(x) => set("Range high edge", { hi: Math.round(x * 1000) })} />
      </div>
      <div className="md-panel" data-guide="spectral-knobs" style={{ gap: 14, alignItems: "flex-start", flexWrap: "wrap", marginTop: 6 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <NumberField label="Depth" unit="%" value={m.depth * 100} min={0} max={100} refuse onCommit={(x) => set("Spectral depth", { depth: x / 100 })} />
          <small className="md-dim">How much of each excess comes off, up to {SPECTRAL_CEILING_DB} dB.</small>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span role="radiogroup" aria-label="Sensitivity" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
            Sensitivity{" "}
            {SPECTRAL_SENSITIVITY.map((x, i, all) => (
              <button key={x.id} role="radio" aria-checked={m.sensitivity === x.id} tabIndex={m.sensitivity === x.id ? 0 : -1} className="md-wb" data-testid={`spectral-sens-${x.id}`}
                onKeyDown={(e) => rove(e, all, i, (y) => set("Spectral sensitivity", { sensitivity: y.id }))}
                onClick={() => m.sensitivity !== x.id && set("Spectral sensitivity", { sensitivity: x.id })}>{x.name}</button>
            ))}
          </span>
          <small className="md-dim" data-testid="spectral-sens-words">A bump counts when it stands {sens.db} dB above the spectrum on either side.</small>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <NumberField label="Speed" unit="" name="Speed, Smooth 0 to Quick 100" value={m.speed * 100} min={0} max={100} refuse onCommit={(x) => set("Spectral speed", { speed: x / 100 })} />
          <small className="md-dim">{speedWords(m.speed)}</small>
        </div>
      </div>
      <details className="md-panel" data-guide="spectral-detail" style={{ display: "block", marginTop: 6 }}>
        <summary>Detail</summary>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 6, alignItems: "center" }}>
          <span role="radiogroup" aria-label="Sharpness" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
            Sharpness{" "}
            {SPECTRAL_SHARPNESS.map((x, i, all) => (
              <button key={x.name} role="radio" aria-checked={sharp === x} tabIndex={sharp === x ? 0 : -1} className="md-wb" title={x.words} data-testid={`spectral-sharp-${i}`}
                onKeyDown={(e) => rove(e, all, i, (y) => set("Spectral sharpness", { sharpness: y.octaves }))}
                onClick={() => m.sharpness !== x.octaves && set("Spectral sharpness", { sharpness: x.octaves })}>{x.name}</button>
            ))}
          </span>
          <span role="radiogroup" aria-label="Stereo" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
            Stereo{" "}
            {(["coupled", "independent"] as const).map((x, i, all) => (
              <button key={x} role="radio" aria-checked={m.stereo === x} tabIndex={m.stereo === x ? 0 : -1} className="md-wb" data-testid={`spectral-stereo-${x}`}
                onKeyDown={(e) => rove(e, all, i, (y) => set("Spectral stereo", { stereo: y }))}
                onClick={() => m.stereo !== x && set("Spectral stereo", { stereo: x })}>{x === "coupled" ? "Coupled" : "Independent"}</button>
            ))}
          </span>
          <NumberField label="Mix" unit="%" name="Spectral mix" value={m.mix * 100} min={0} max={100} refuse onCommit={(x) => set("Spectral mix", { mix: x / 100 })} />
          <NumberField label="Output trim" unit="dB" value={m.trimDb} min={-6} max={3} refuse onCommit={(x) => set("Spectral output trim", { trimDb: x })} />
        </div>
        <small className="md-dim" style={{ display: "block", marginTop: 4 }}>
          {sharp.name}: {sharp.words}. {m.stereo === "coupled" ? "Coupled cuts both sides by the same amount and keeps the image steady." : "Independent follows each side on its own."} Like EQ, it runs where it sits in the chain: on this clip, before the channel.
        </small>
      </details>
    </div>
  );
}
