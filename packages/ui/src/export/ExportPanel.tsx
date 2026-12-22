// The Export panel (docs/spec/panels/export.md; draft p. 3): one dialog in the module window's
// frame. It exports the Mix as one WAV (16-bit, 24-bit or 32-bit float), MP3 or Opus, of the whole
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

interface StemReading {
  readonly id: string;
  readonly name: string;
  readonly frames: number;
  readonly channels: 1 | 2;
  readonly lufs: number;
  readonly truePeak: number;
  readonly hash: string;
}

export interface ExportPanelState {
  readonly what: "mix" | "stems" | "bundle";
  readonly stemsOff: readonly string[];
  readonly range: "whole" | "selection";
  readonly bits: 16 | 24 | 32;
  readonly format: "wav" | "mp3" | "opus";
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
  /** Every strip a stem can be made of (version 8), and the stems rendered. */
  readonly targets: readonly { readonly id: string; readonly kind: "channel" | "group" | "aux"; readonly name: string }[];
  readonly stems: readonly StemReading[] | null;
  onSaveStems(): void;
  onSaveBundle(): void;
  onChoice(patch: { range?: "whole" | "selection"; bits?: 16 | 24 | 32; format?: "wav" | "mp3" | "opus"; mixes?: readonly Mix[]; what?: "mix" | "stems" | "bundle"; stemsOff?: readonly string[] }): void;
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
        <span className="md-chip">{st.what === "bundle" ? "Handoff bundle" : st.what === "stems" ? `Stems · ${p.targets.filter((t) => !st.stemsOff.includes(t.id)).length} of ${p.targets.length} · WAV` : `${st.mixes.map((m) => MIXES.find((x) => x.id === m)!.name).join(" + ") || "No mix ticked"} · ${{ wav: "WAV", mp3: "MP3", opus: "Opus" }[st.format]}`}</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-label="Close Export" onClick={p.onClose}>×</button>
      </header>
      <div className="md-wbody md-export-body">
        <fieldset disabled={busy} data-guide="export-what">
          <legend>What</legend>
          <label><input type="radio" name="md-what" data-testid="export-what-mix" checked={st.what === "mix"} onChange={() => p.onChoice({ what: "mix" })} /> Mix</label>
          <label><input type="radio" name="md-what" data-testid="export-what-stems" checked={st.what === "stems"} onChange={() => p.onChoice({ what: "stems", format: "wav" })} /> Stems</label>
          <label><input type="radio" name="md-what" data-testid="export-what-bundle" checked={st.what === "bundle"} onChange={() => p.onChoice({ what: "bundle", format: "wav" })} /> Handoff bundle</label>
        </fieldset>
        {st.what === "bundle" && <p className="md-hint" data-guide="export-bundle">A folder for anyone on another program: every strip's stem from bar 1's sample, a MIDI file with the tempo, metre and chords, the notes as text, the project file and the original audio.</p>}
        {st.what === "stems" && (
          <fieldset disabled={busy} data-guide="export-stems" data-testid="export-stems">
            <legend>Stems</legend>
            {(["channel", "group", "aux"] as const).map((k) => {
              const list = p.targets.filter((t) => t.kind === k);
              if (list.length === 0) return null;
              return (
                <div key={k} role="group" aria-label={k === "channel" ? "Channels" : k === "group" ? "Group buses" : "Auxes"} style={{ display: "flex", flexWrap: "wrap", gap: "2px 12px" }}>
                  <span className="md-lbl" style={{ width: "100%" }}>{k === "channel" ? "Channels" : k === "group" ? "Group buses" : "Auxes"}</span>
                  {list.map((t) => (
                    <label key={t.id}><input type="checkbox" data-testid={`stem-${t.id}`} checked={!st.stemsOff.includes(t.id)} onChange={(e) => p.onChoice({ stemsOff: e.target.checked ? st.stemsOff.filter((x) => x !== t.id) : [...st.stemsOff, t.id] })} /> {t.name}</label>
                  ))}
                </div>
              );
            })}
            <span className="md-hint">One WAV for each strip ticked, all from the song's first sample to the end of the longest tail, before the master. A channel's stem goes straight out, without its group bus; a mono channel in the centre writes a mono file.</span>
          </fieldset>
        )}
        {st.what === "mix" && <fieldset disabled={busy}>
          <legend>Range</legend>
          <label><input type="radio" name="md-range" checked={st.range === "whole"} onChange={() => p.onChoice({ range: "whole" })} /> Whole project</label>
          <label title={p.hasSelection ? "" : "Highlight an area on the Deck first"}><input type="radio" name="md-range" checked={st.range === "selection"} disabled={!p.hasSelection} onChange={() => p.onChoice({ range: "selection" })} /> Highlighted area</label>
        </fieldset>}
        {st.what === "mix" && <fieldset disabled={busy} data-guide="export-mixes">
          <legend>Mixes</legend>
          {MIXES.map((m) => (
            <label key={m.id} title={m.hint}>
              <input type="checkbox" data-testid={`export-mix-${m.id}`} checked={st.mixes.includes(m.id)} onChange={(e) => p.onChoice({ mixes: e.target.checked ? [...st.mixes, m.id] : st.mixes.filter((x) => x !== m.id) })} /> {m.name}
              {m.id === p.heard ? <span className="md-dim"> (heard now)</span> : null}
            </label>
          ))}
          <span className="md-hint">One file for each mix ticked. Each renders the whole chain in that format.</span>
        </fieldset>}
        {st.what === "mix" && <fieldset disabled={busy} data-guide="export-format">
          <legend>Format</legend>
          <label><input type="radio" name="md-format" checked={st.format === "wav"} onChange={() => p.onChoice({ format: "wav" })} /> WAV</label>
          <label><input type="radio" name="md-format" checked={st.format === "mp3"} onChange={() => p.onChoice({ format: "mp3" })} /> MP3</label>
          <label><input type="radio" name="md-format" checked={st.format === "opus"} onChange={() => p.onChoice({ format: "opus" })} /> Opus</label>
          {st.format === "mp3" && <span className="md-hint">320 kbps, the most MP3 allows. It plays everywhere. The readings are the render's, before encoding.{p.rate > 48_000 ? ` MP3 stops at 48 kHz, so the file is ${p.rate % 44_100 === 0 ? "44.1" : "48"} kHz.` : ""}</span>}
          {st.format === "opus" && <span className="md-hint">160 kbps in an Ogg file, encoded by the browser. The readings and the hash are the render's, before encoding.</span>}
        </fieldset>}
        {st.format === "wav" && <fieldset disabled={busy}>
          <legend>Bit depth</legend>
          {([16, 24, 32] as const).map((b) => (
            <label key={b}><input type="radio" name="md-bits" checked={st.bits === b} onChange={() => p.onChoice({ bits: b })} /> {b === 32 ? "32-bit float" : `${b}-bit`}</label>
          ))}
          {st.bits !== 32 && <span className="md-hint">Dithered, because the bit depth is lowered.</span>}
        </fieldset>}
        {st.job && (
          <div className="md-row">
            <span className="md-lbl">{st.what !== "mix" ? "Stems" : MIXES.find((x) => x.id === st.job!.mix)!.name}</span>
            <progress max={st.job.total} value={st.job.done} aria-label={st.what !== "mix" ? "Rendering the stems" : `Rendering the ${MIXES.find((x) => x.id === st.job!.mix)!.name} mix`} />
            <span className="md-val">{left === null ? "starting…" : `${Math.ceil(left)} s left`}{st.job.queue.length ? `, then ${st.job.queue.map((q) => MIXES.find((x) => x.id === q)!.name).join(" and ")}` : ""}</span>
            <button className="md-btn" onClick={p.onCancel}>Cancel</button>
          </div>
        )}
        {st.what === "mix" && MIXES.filter((m) => p.results[m.id]).map((m) => {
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
        {st.what !== "mix" && p.stems && (
          <div className="md-readings" data-testid="export-stem-readings">
            <table style={{ fontSize: "calc(12px * var(--md-type, 1))", borderCollapse: "collapse", width: "100%", whiteSpace: "nowrap" }}>
              <thead><tr><th style={{ textAlign: "left" }}>Stem</th><th>Channels</th><th>Loudness</th><th>True peak</th></tr></thead>
              <tbody>
                {p.stems.map((s) => (
                  <tr key={s.id} data-testid={`stem-reading-${s.id}`}><td>{s.name}</td><td style={{ textAlign: "center" }}>{s.channels === 1 ? "mono" : "stereo"}</td><td style={{ textAlign: "right" }}>{fmt(s.lufs, "LUFS")}</td><td style={{ textAlign: "right" }}>{fmt(s.truePeak, "dBTP")}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="md-hint">Each {p.stems[0] ? secs(p.stems[0].frames, p.rate) : ""} long, {st.what === "bundle" ? "from bar 1's sample" : "from the same sample"}. Export never changes loudness.</p>
            {st.what === "bundle" ? <button className="md-btn md-primary" data-testid="save-bundle" disabled={st.saving} onClick={p.onSaveBundle}>Save the bundle…</button> : <button className="md-btn md-primary" data-testid="save-stems" disabled={st.saving} onClick={p.onSaveStems}>Save {p.stems.length} stems…</button>}
          </div>
        )}
        {!st.job && <button className="md-btn md-primary" data-testid="export-render" disabled={st.what === "mix" ? st.mixes.length === 0 : st.what === "stems" && p.targets.every((t) => st.stemsOff.includes(t.id))} onClick={p.onRender}>{Object.keys(p.results).length || p.stems ? "Render again" : "Render"}</button>}
        {st.note && <p role="status" className="md-export-note">{st.note}</p>}
      </div>
    </div>
  );
}
