// The Export panel (docs/spec/panels/export.md; draft p. 3): one dialog in the module window's
// frame. It exports the Mix as one WAV (16-bit, 24-bit or 32-bit float) or Opus, of the whole
// project or the highlighted area. It renders offline with progress and time left, shows the
// loudness and true peak for the range before anything is written, and only then asks where the
// file goes. It never changes loudness. It takes the focus when it opens; opening another panel
// closes it (Nielsen review of revision 4, H3), except while it renders or saves. It stays open
// while the project is edited, so a change can be seen dropping the renders.
import { useEffect, useRef } from "react";

type Mix = "mono" | "stereo" | "binaural";
const MIXES: readonly { readonly id: Mix; readonly name: string; readonly hint: string }[] = [
  { id: "mono", name: "Mono", hint: "one channel, every strip folded to the centre" },
  { id: "stereo", name: "Stereo", hint: "two channels, panned" },
  { id: "binaural", name: "Binaural", hint: "for headphones, each strip placed by PAN+" },
];

interface ExportReading {
  readonly frames: number;
  readonly channels: 1 | 2;
  readonly lufs: number;
  readonly truePeak: number;
  readonly hash: string;
  readonly range: string;
}

export interface ExportPanelState {
  readonly range: "whole" | "selection";
  readonly bits: 16 | 24 | 32;
  readonly format: "wav" | "opus";
  readonly mixes: readonly Mix[];
  readonly job: { readonly mix: Mix; readonly done: number; readonly total: number; readonly started: number; readonly queue: readonly Mix[] } | null;
  readonly note: string;
  readonly saving: boolean;
}

export interface ExportPanelProps {
  readonly state: ExportPanelState;
  /** The renders that still match the project (a change since drops them). */
  readonly results: Partial<Record<Mix, ExportReading>>;
  /** The master's own format, the one playback is heard in. */
  readonly heard: Mix;
  readonly rate: number;
  readonly hasSelection: boolean;
  readonly now: number;
  onChoice(patch: { range?: "whole" | "selection"; bits?: 16 | 24 | 32; format?: "wav" | "opus"; mixes?: readonly Mix[] }): void;
  onRender(): void;
  onCancel(): void;
  onSave(mix: Mix): void;
  onClose(): void;
}

function secs(n: number, rate: number): string {
  const s = n / rate;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

export function ExportPanel(p: ExportPanelProps) {
  const st = p.state;
  const busy = st.job !== null || st.saving;
  const left = st.job && st.job.done > 0 ? ((p.now - st.job.started) / st.job.done) * (st.job.total - st.job.done) / 1000 : null;
  const fmt = (v: number, unit: string) => (v <= -199 ? "silent" : `${v.toFixed(1)} ${unit}`);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  return (
    <div
      ref={box}
      tabIndex={-1}
      className="md-win md-glass md-export"
      role="dialog"
      aria-label="Export"
      data-guide="export-panel"
      style={{ right: 16, top: 60 }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          p.onClose();
        }
      }}
    >
      <header style={{ ["--plate" as string]: "var(--md-surface-2)", ["--edge" as string]: "var(--md-line)", cursor: "default" }}>
        <b>Export</b>
        <span className="md-chip">{st.mixes.map((m) => MIXES.find((x) => x.id === m)!.name).join(" + ") || "No mix ticked"} · {st.format === "opus" ? "Opus" : "WAV"}</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-label="Close Export" onClick={p.onClose}>×</button>
      </header>
      <div className="md-wbody md-export-body">
        <fieldset disabled={busy}>
          <legend>Range</legend>
          <label><input type="radio" name="md-range" checked={st.range === "whole"} onChange={() => p.onChoice({ range: "whole" })} /> Whole project</label>
          <label title={p.hasSelection ? "" : "Highlight an area on the Deck first"}><input type="radio" name="md-range" checked={st.range === "selection"} disabled={!p.hasSelection} onChange={() => p.onChoice({ range: "selection" })} /> Highlighted area</label>
        </fieldset>
        <fieldset disabled={busy} data-guide="export-mixes">
          <legend>Mixes</legend>
          {MIXES.map((m) => (
            <label key={m.id} title={m.hint}>
              <input type="checkbox" data-testid={`export-mix-${m.id}`} checked={st.mixes.includes(m.id)} onChange={(e) => p.onChoice({ mixes: e.target.checked ? [...st.mixes, m.id] : st.mixes.filter((x) => x !== m.id) })} /> {m.name}
              {m.id === p.heard ? <span className="md-dim"> (heard now)</span> : null}
            </label>
          ))}
          <span className="md-hint">One file for each mix ticked. Each renders the whole chain in that format.</span>
        </fieldset>
        <fieldset disabled={busy} data-guide="export-format">
          <legend>Format</legend>
          <label><input type="radio" name="md-format" checked={st.format === "wav"} onChange={() => p.onChoice({ format: "wav" })} /> WAV</label>
          <label><input type="radio" name="md-format" checked={st.format === "opus"} onChange={() => p.onChoice({ format: "opus" })} /> Opus</label>
          {st.format === "opus" && <span className="md-hint">160 kbps in an Ogg file, encoded by the browser. The readings and the hash are the render's, before encoding.</span>}
        </fieldset>
        {st.format === "wav" && <fieldset disabled={busy}>
          <legend>Bit depth</legend>
          {([16, 24, 32] as const).map((b) => (
            <label key={b}><input type="radio" name="md-bits" checked={st.bits === b} onChange={() => p.onChoice({ bits: b })} /> {b === 32 ? "32-bit float" : `${b}-bit`}</label>
          ))}
          {st.bits !== 32 && <span className="md-hint">Dithered, because the bit depth is lowered.</span>}
        </fieldset>}
        {st.job && (
          <div className="md-row">
            <span className="md-lbl">{MIXES.find((x) => x.id === st.job!.mix)!.name}</span>
            <progress max={st.job.total} value={st.job.done} aria-label={`Rendering the ${MIXES.find((x) => x.id === st.job!.mix)!.name} mix`} />
            <span className="md-val">{left === null ? "starting…" : `${Math.ceil(left)} s left`}{st.job.queue.length ? `, then ${st.job.queue.map((q) => MIXES.find((x) => x.id === q)!.name).join(" and ")}` : ""}</span>
            <button className="md-btn" onClick={p.onCancel}>Cancel</button>
          </div>
        )}
        {MIXES.filter((m) => p.results[m.id]).map((m) => {
          const r = p.results[m.id]!;
          return (
            <div key={m.id} className="md-readings" data-testid={`export-readings-${m.id}`}>
              <div><span className="md-lbl">{m.name}</span><b>{r.channels === 1 ? "1 channel" : "2 channels"}</b></div>
              <div><span className="md-lbl">Loudness</span><b>{fmt(r.lufs, "LUFS")}</b></div>
              <div><span className="md-lbl">True peak</span><b>{fmt(r.truePeak, "dBTP")}</b></div>
              <div><span className="md-lbl">Length</span><b>{secs(r.frames, p.rate)}</b></div>
              <div><span className="md-lbl">Hash</span><b data-testid={`export-hash-${m.id}`}>{r.hash}</b></div>
              <p className="md-hint">Readings for {r.range}. Export never changes loudness.{r.truePeak > 0 ? " The true peak is over 0 dBTP: the file may clip on playback." : ""}</p>
              <button className="md-btn md-primary" disabled={st.saving} aria-label={`Save the ${m.name} mix`} onClick={() => p.onSave(m.id)}>Save {m.name}…</button>
            </div>
          );
        })}
        {!st.job && <button className="md-btn md-primary" disabled={st.mixes.length === 0} onClick={p.onRender}>{Object.keys(p.results).length ? "Render again" : "Render"}</button>}
        {st.note && <p role="status" className="md-export-note">{st.note}</p>}
      </div>
    </div>
  );
}
