// The Export panel (docs/spec/panels/export.md; draft p. 3): one dialog in the module window's
// frame. It exports the Mix as one WAV (16-bit, 24-bit or 32-bit float) or Opus, of the whole
// project or the highlighted area. It renders offline with progress and time left, shows the
// loudness and true peak for the range before anything is written, and only then asks where the
// file goes. It never changes loudness.

export interface ExportPanelState {
  readonly range: "whole" | "selection";
  readonly bits: 16 | 24 | 32;
  readonly format: "wav" | "opus";
  readonly job: { readonly done: number; readonly total: number; readonly started: number } | null;
  readonly result: { readonly frames: number; readonly lufs: number; readonly truePeak: number; readonly hash: string; readonly range: string } | null;
  readonly note: string;
  readonly saving: boolean;
}

export interface ExportPanelProps {
  readonly state: ExportPanelState;
  readonly rate: number;
  readonly hasSelection: boolean;
  readonly now: number;
  onChoice(patch: { range?: "whole" | "selection"; bits?: 16 | 24 | 32; format?: "wav" | "opus" }): void;
  onRender(): void;
  onCancel(): void;
  onSave(): void;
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
  return (
    <div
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
        <span className="md-chip">Mix · {st.format === "opus" ? "Opus" : "WAV"} · stereo</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-label="Close Export" onClick={p.onClose}>×</button>
      </header>
      <div className="md-wbody md-export-body">
        <fieldset disabled={busy}>
          <legend>Range</legend>
          <label><input type="radio" name="md-range" checked={st.range === "whole"} onChange={() => p.onChoice({ range: "whole" })} /> Whole project</label>
          <label title={p.hasSelection ? "" : "Highlight an area on the Deck first"}><input type="radio" name="md-range" checked={st.range === "selection"} disabled={!p.hasSelection} onChange={() => p.onChoice({ range: "selection" })} /> Highlighted area</label>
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
        {st.job ? (
          <div className="md-row">
            <progress max={st.job.total} value={st.job.done} aria-label="Rendering the export" />
            <span className="md-val">{left === null ? "starting…" : `${Math.ceil(left)} s left`}</span>
            <button className="md-btn" onClick={p.onCancel}>Cancel</button>
          </div>
        ) : st.result ? (
          <div className="md-readings" data-testid="export-readings">
            <div><span className="md-lbl">Loudness</span><b>{fmt(st.result.lufs, "LUFS")}</b></div>
            <div><span className="md-lbl">True peak</span><b>{fmt(st.result.truePeak, "dBTP")}</b></div>
            <div><span className="md-lbl">Length</span><b>{secs(st.result.frames, p.rate)}</b></div>
            <div><span className="md-lbl">Hash</span><b data-testid="export-hash">{st.result.hash}</b></div>
            <p className="md-hint">Readings for {st.result.range}. Export never changes loudness.{st.result.truePeak > 0 ? " The true peak is over 0 dBTP: the file may clip on playback." : ""}</p>
            <button className="md-btn md-primary" disabled={st.saving} onClick={p.onSave}>Save…</button>
          </div>
        ) : (
          <button className="md-btn md-primary" onClick={p.onRender}>Render</button>
        )}
        {st.note && <p role="status" className="md-export-note">{st.note}</p>}
      </div>
    </div>
  );
}
