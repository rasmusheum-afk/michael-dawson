// Master Metrics' window (docs/spec/modules/metering.md; draft pp. 76–78): a reading of the whole
// song as the master's modules leave it, before the master fader. It never judges: numbers only,
// no pass or fail. Version one reads loudness, true peak, DC offset and mono-fold loss, with the
// tiles the draft lists beside them and the level-and-balance relatives.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { removeMasterModule, setMasterBypass, type Edit, type MetricsModule, type Project } from "@md/project";

/** What Master Metrics reads (the engine's report). */
export interface MetricsReadout {
  readonly integrated: number;
  readonly range: number;
  readonly shortMax: number;
  readonly tpL: number;
  readonly tpR: number;
  readonly samplePeak: number;
  readonly rms: number;
  readonly dcL: number;
  readonly dcR: number;
  readonly monoLoss: number;
  readonly lMinusR: number;
  readonly sMinusM: number;
}

interface Props {
  readonly mod: MetricsModule;
  readonly report: MetricsReadout | null;
  readonly rendering: boolean;
  onEdit(label: string, edit: (p: Project) => Edit): unknown;
  onClose(): void;
}

const num = (v: number, d = 1) => (v <= -199 ? "—" : `${v >= 0 ? "" : "−"}${Math.abs(v).toFixed(d)}`);
const signed = (v: number, d = 1) => (v <= -199 ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(d)}`);
/** DC as a percentage of full scale, with its level. */
const dc = (v: number) => (Math.abs(v) < 1e-6 ? "none" : `${signed(v * 100, 2)}% (${num(20 * Math.log10(Math.abs(v)))} dBFS)`);

export function MetricsWindow(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [pos, setPos] = useState({ x: Math.max(8, window.innerWidth / 2 - 200), y: 64 });
  useEffect(() => box.current?.focus(), []);
  const r = p.report;
  const rows: [string, string, string][] = r
    ? [
        ["Integrated loudness", `${num(r.integrated)} LUFS`, "Gated, the whole song"],
        ["Loudness range", `${num(r.range)} LU`, "10th to 95th percentile of the 3 s loudness"],
        ["Short-term maximum", `${num(r.shortMax)} LUFS`, "The loudest 3 s"],
        ["True peak", `L ${num(r.tpL)} · R ${num(r.tpR)} dBTP`, "4× oversampled"],
        ["Sample peak", `${num(r.samplePeak)} dBFS`, ""],
        ["RMS", `${num(r.rms)} dBFS`, "Both channels"],
        ["Peak to loudness", `${num(Math.max(r.tpL, r.tpR) - r.integrated)} dB`, "True peak minus integrated loudness"],
        ["Crest factor", `${num(r.samplePeak - r.rms)} dB`, "Sample peak minus RMS"],
        ["DC offset", `L ${dc(r.dcL)} · R ${dc(r.dcR)}`, "Mean of each channel"],
        ["Mono-fold loss", r.monoLoss >= 199 ? "the fold is silent" : `${signed(r.monoLoss)} LU`, "How much quieter (L + R) / 2 is"],
        ["L − R", r.lMinusR >= 199 ? "left only" : r.lMinusR <= -199 ? "right only" : `${signed(r.lMinusR)} dB`, "Left level minus right"],
        ["S − M", r.sMinusM >= 199 ? "sides only" : r.sMinusM <= -199 ? "no sides" : `${signed(r.sMinusM)} dB`, "Sides level minus middle"],
      ]
    : [];
  return (
    <div
      ref={box}
      className={`md-win md-lv md-glass md-metwin${p.mod.bypass ? " md-off" : ""}`}
      style={{ left: pos.x, top: pos.y, ["--h" as string]: 48, ["--s" as string]: 60, width: 440 }}
      role="dialog"
      aria-label="Master Metrics, Master"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          p.onClose();
        }
        if (!e.metaKey && !e.ctrlKey && ["Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) e.stopPropagation();
      }}
    >
      <header
        onPointerDown={(e: RPointerEvent<HTMLElement>) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX - pos.x, y: e.clientY - pos.y };
        }}
        onPointerMove={(e) => drag.current && setPos({ x: Math.max(8 - 300, e.clientX - drag.current.x), y: Math.max(48, e.clientY - drag.current.y) })}
        onPointerUp={() => (drag.current = null)}
      >
        <b>Master Metrics</b>
        <span className="md-chip">Master · Whole song</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-pressed={p.mod.bypass} aria-label={p.mod.bypass ? "Switch Master Metrics back on" : "Bypass Master Metrics"} onClick={() => p.onEdit(`Master Metrics · ${p.mod.bypass ? "on" : "bypass"}`, (q) => setMasterBypass(q, p.mod.id, !p.mod.bypass))}>{p.mod.bypass ? "Bypassed" : "On"}</button>
        <button className="md-wb" aria-label="Remove Master Metrics" onClick={() => { p.onEdit("Remove · Master Metrics · Master", (q) => removeMasterModule(q, p.mod.id)); p.onClose(); }}>Remove</button>
        <button className="md-wb" aria-label="Close Master Metrics" onClick={p.onClose}>×</button>
      </header>
      <div className="md-wbody">
        {r ? (
          <table className="md-metrics" data-testid="metrics-table" aria-label="Master Metrics, whole song">
            <tbody>
              {rows.map(([k, v, tip]) => (
                <tr key={k} title={tip}>
                  <th scope="row">{k}</th>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="md-hint" data-testid="metrics-table">{p.mod.bypass ? "Bypassed: switch it on to read the mix." : p.rendering ? "Reading the whole song…" : "The readings appear when the master has rendered."}</p>
        )}
        <p className="md-hint">Read after the master's other modules, before the master fader.</p>
      </div>
    </div>
  );
}
