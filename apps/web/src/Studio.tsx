// The app frame for Phase 3 (docs/spec/systems/interface.md): a top bar with the transport, the
// time readout, Undo and Redo and the status pill, then the room. One keydown handler decides
// every key in a fixed order (p. 36): text fields first, then Space, ⌘ combinations, ⌥
// combinations, then plain keys.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { removeArea, deleteClip, type Edit, type Project } from "@md/project";
import { Deck, Desk, ExportPanel, HistoryWindow, MAX_PPS, ROW_H, timeLabel } from "@md/ui";
import type { Session } from "./session/session.ts";
import { Workspace } from "./workspace/workspace.ts";

const ZOOM_KEY = 1.4;
const HEIGHTS = [66, 132, 220];

function deleteSelection(s: Session): void {
  const v = s.view;
  if (v.area) {
    const a = v.area;
    s.edit("Cut area", (p) => removeArea(p, a.first, a.last, a.from, a.to));
    s.setView({ ...s.view, area: null });
    return;
  }
  if (v.selectedClips.length === 0) {
    s.say("Select a clip or highlight an area first.", true);
    return;
  }
  const ids = v.selectedClips;
  const names = ids.map((id) => s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id)?.name ?? "clip");
  s.edit(`Delete · ${names[0]}${ids.length > 1 ? ` and ${ids.length - 1} more` : ""}`, (p) => ids.reduce<Edit>((r, id) => (r.ok ? deleteClip(r.project, id) : r), { ok: true, project: p } as Edit));
}

export function Studio({ session: s, build, isolated }: { session: Session; build: string; isolated: boolean }) {
  useSyncExternalStore(s.subscribe, s.getVersion);
  const [toast, setToast] = useState<{ text: string; refusal: boolean; n: number } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const deckBox = useRef<HTMLDivElement>(null);
  /** The Guide's name of the element under the pointer, for the notes card. */
  const pointer = useRef("");
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.("[data-guide], [aria-label]");
      pointer.current = el ? (el.getAttribute("aria-label") ?? el.getAttribute("data-guide") ?? "") : "";
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  useEffect(() => {
    if (s.status.n === 0) return;
    setToast(s.status);
    const id = setTimeout(() => setToast(null), 4_000);
    return () => clearTimeout(id);
  }, [s.status]);

  useEffect(() => {
    const el = deckBox.current;
    if (!el) return;
    const ro = new ResizeObserver(() => (s.width = Math.max(200, el.clientWidth - 118)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [s]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        if (e.key === "Escape") target.blur();
        return;
      }
      const cmd = e.metaKey || e.ctrlKey;
      const v = s.view;
      if (e.code === "KeyN" && e.altKey && cmd) {
        // ⌥⌘N: the notes card (provisional chord; build prompt §13).
        e.preventDefault();
        s.toggleNotes(true);
        return;
      }
      if (s.pendingRide && (e.key === "Enter" || e.key === "Escape")) {
        e.preventDefault();
        if (e.key === "Enter") s.keepRide();
        else s.discardRide();
        return;
      }
      if (e.code === "KeyA" && !cmd && !e.altKey) {
        // A is a hold: with it down, clicking a control arms its lane (pp. 78–79).
        s.setAHeld(true);
        e.preventDefault();
        return;
      }
      if (e.code === "Space" && !cmd && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) void s.togglePlay();
        return;
      }
      if (cmd) {
        if (e.code === "KeyZ" && !e.shiftKey) s.undo();
        else if ((e.code === "KeyZ" && e.shiftKey) || e.code === "KeyY") s.redo();
        else if (e.code === "KeyX") deleteSelection(s);
        else if (e.code === "KeyA") {
          const end = s.project.tracks.flatMap((t) => t.clips).reduce((m, c) => Math.max(m, c.start + c.length), 0);
          s.setView({ ...v, area: s.project.tracks.length && end ? { from: 0, to: end, first: 0, last: s.project.tracks.length - 1 } : null, selectedClips: [] });
        } else return;
        e.preventDefault();
        return;
      }
      if (s.room === "desk" && (e.code === "KeyM" || e.code === "KeyS") && !e.altKey) {
        const t = [...s.project.tracks, ...s.project.auxes].find((x) => x.id === s.deskSelected);
        if (!t) s.say("Select a strip first: click it.", true);
        else s.setTrack(t.id, e.code === "KeyM" ? { mute: !t.mute } : { solo: !t.solo });
        e.preventDefault();
        return;
      }
      if (s.room === "desk" && (e.code === "Delete" || e.code === "Backspace")) return;
      switch (e.code) {
        case "Delete":
        case "Backspace":
          deleteSelection(s);
          break;
        case "KeyY":
          s.toggleHistory();
          break;
        case "Escape":
          if (s.playing) s.stop();
          else s.setView({ ...v, selectedClips: [], area: null });
          break;
        case "Equal":
        case "NumpadAdd":
          s.setView({ ...v, pps: Math.min(MAX_PPS, v.pps * ZOOM_KEY) });
          break;
        case "Minus":
        case "NumpadSubtract":
          s.setView({ ...v, pps: Math.max(1, v.pps / ZOOM_KEY) });
          break;
        case "Digit0":
        case "Numpad0":
          s.setView({ ...v, t0: 0, pps: -1 });
          break;
        case "KeyE": {
          if (e.shiftKey) s.setView({ ...v, heights: {} });
          else if (v.selectedTrack) {
            const h = v.heights[v.selectedTrack] ?? ROW_H;
            const next = HEIGHTS[(HEIGHTS.indexOf(h) + 1) % HEIGHTS.length] ?? ROW_H;
            s.setView({ ...v, heights: { ...v.heights, [v.selectedTrack]: next } });
          } else s.say("Select a channel first: click its name.", true);
          break;
        }
        default:
          return;
      }
      e.preventDefault();
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === "KeyA") s.setAHeld(false);
    };
    const onBlur = () => s.setAHeld(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [s]);

  const p: Project = s.project;
  return (
    <div style={{ display: "grid", gridTemplateRows: "auto 1fr", height: "100vh", padding: "10px 14px", boxSizing: "border-box", gap: 10 }}>
      <header style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }} aria-label="Top bar">
        <h1 style={{ fontSize: 15, margin: "0 6px 0 0" }} title={`Build ${build}`}>Michael Dawson</h1>
        <div className="md-room-tabs" role="tablist" aria-label="Rooms">
          {(["deck", "desk"] as const).map((r) => (
            <button key={r} role="tab" aria-selected={s.room === r} aria-controls="md-room" onClick={() => s.setRoom(r)}>{r === "deck" ? "Deck" : "Desk"}</button>
          ))}
        </div>
        <button className="md-btn md-primary" style={{ minWidth: 104 }} onClick={() => void s.togglePlay()} aria-keyshortcuts="Space">{s.playing ? "Stop" : "Play"}</button>
        <button className="md-btn" onClick={() => s.undo()} disabled={!s.history.canUndo} aria-label={`Undo ${s.history.undoLabel ?? ""}`} title={s.history.undoLabel ? `Undo ${s.history.undoLabel} (⌘Z)` : "Nothing to undo"}>Undo</button>
        <button className="md-btn" onClick={() => s.redo()} disabled={!s.history.canRedo} aria-label={`Redo ${s.history.redoLabel ?? ""}`} title={s.history.redoLabel ? `Redo ${s.history.redoLabel} (⇧⌘Z)` : "Nothing to redo"}>Redo</button>
        <span data-testid="time" style={{ fontFamily: "var(--md-mono)", fontVariantNumeric: "tabular-nums", minWidth: 120 }}>{timeLabel(p.rate, s.view.playhead)}</span>
        <button className="md-btn" onClick={() => s.toggleHistory()} aria-pressed={s.historyOpen} aria-keyshortcuts="Y">History</button>
        <button className="md-btn" onClick={() => file.current?.click()}>Import audio</button>
        <button className="md-btn" onClick={() => s.toggleExport()} aria-pressed={s.exportOpen}>Export</button>
        <input ref={file} type="file" accept="audio/*,.wav,.aif,.aiff,.flac,.mp3" multiple hidden data-testid="import-input" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void s.importFiles(f); }} />
        <button className="md-btn" onClick={() => void Workspace.pick().then((w) => s.useWorkspace(w)).catch(() => s.say("No folder was chosen. Imports stay in the browser's private storage until you choose one."))} title="Choose the workspace folder where the Audio Library and projects live">{s.workspace ? `Folder: ${s.workspace.name}` : "Choose workspace folder"}</button>
        <span data-testid="isolation" style={{ color: "var(--md-text-3)", fontSize: 11.5 }}>{isolated ? "Shared memory is on." : "Shared memory is off; using message transfer."}</span>
        <span data-testid="build" style={{ color: "var(--md-text-3)", fontSize: 11.5 }}>Build {build}</span>
        <output data-testid="status" role="status" aria-live="polite" style={{ marginLeft: "auto", maxWidth: 520, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontFamily: "var(--md-mono)", fontSize: 12, padding: "4px 10px", borderRadius: 999, border: `1px solid ${s.status.refusal ? "var(--md-red)" : "var(--md-line)"}`, background: "var(--md-surface-1)" }}>{s.status.text}</output>
      </header>
      <main
        ref={deckBox}
        style={{ position: "relative", minHeight: 0 }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); void s.importFiles([...e.dataTransfer.files]); }}
        id="md-room"
        role="tabpanel"
        aria-label={s.room === "deck" ? "The Deck" : "The Desk"}
      >
        {s.room === "desk" ? (
          <Desk
            project={p}
            selected={s.deskSelected}
            windows={s.windows}
            meters={s.meters}
            compGain={s.compGain}
            renderState={s.renderState}
            aHeld={s.aHeld}
            armed={s.armed}
            playing={s.playing}
            playhead={s.view.playhead}
            onArm={(id) => s.armFader(id)}
            onRide={(id, db) => s.ride(id, db)}
            onSelect={(id) => s.selectStrip(id)}
            onEdit={(label, edit) => s.edit(label, edit)}
            onPreview={(q) => s.preview(q)}
            onWindows={(w) => s.setWindows(w)}
            onTrack={(id, patch) => s.setTrack(id, patch)}
          />
        ) : (
        <Deck
          project={p}
          view={s.view}
          peaks={s.peaks}
          peaksVersion={s.peaksVersion}
          onView={(v) => s.setView(v)}
          onEdit={(label, edit, select) => s.edit(label, edit, select)}
          onSay={(t, r) => s.say(t, r)}
          onTrack={(id, patch) => s.setTrack(id, patch)}
        />
        )}
        {s.historyOpen && (
          <HistoryWindow
            entries={s.history.entries}
            isOff={(id) => s.history.isOff(id)}
            channelName={(id) => s.project.tracks.find((t) => t.id === id)?.name ?? "Removed channel"}
            note={s.historyNote}
            now={Date.now()}
            onSwitch={(id, on) => s.switchEntry(id, on)}
            onSwitchMany={(ids, on) => s.switchMany(ids, on)}
            onBackTo={(id) => s.backTo(id)}
            onClose={() => s.toggleHistory()}
          />
        )}
        {s.notesOpen && (
          <form
            className="md-notes md-glass"
            role="dialog"
            aria-label="Usability note"
            onSubmit={(e) => {
              e.preventDefault();
              const input = e.currentTarget.elements.namedItem("note") as HTMLInputElement;
              void s.writeNote(input.value, pointer.current, build);
            }}
          >
            <input name="note" autoFocus aria-label="Note" placeholder="A one-line note. Return saves it, Esc closes." onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); s.toggleNotes(false); } }} />
          </form>
        )}
        {s.exportOpen && (
          <ExportPanel
            state={s.exportState}
            rate={p.rate}
            hasSelection={s.view.area !== null}
            now={performance.now()}
            onChoice={(c) => s.setExport(c)}
            onRender={() => s.renderExport()}
            onCancel={() => s.cancelExport()}
            onSave={() => void s.saveExport()}
            onClose={() => s.toggleExport()}
          />
        )}
        {s.pendingRide && (
          <div className="md-context md-glass" role="toolbar" aria-label="Ride" data-testid="ride-strip">
            <span>Ride on Fader · {[...p.tracks, ...p.auxes].find((t) => t.id === s.pendingRide!.strip)?.name}</span>
            <span className="md-lbl">Detail</span>
            {(["low", "medium", "high"] as const).map((d) => (
              <button key={d} className="md-wb" aria-pressed={s.detail === d} onClick={() => s.setDetail(d)}>{d[0]!.toUpperCase() + d.slice(1)}</button>
            ))}
            <button className="md-btn md-primary" onClick={() => s.keepRide()} aria-keyshortcuts="Enter">Keep</button>
            <button className="md-btn" onClick={() => s.discardRide()} aria-keyshortcuts="Escape">Discard</button>
          </div>
        )}
        {toast && (
          <div key={toast.n} role="presentation" data-testid="toast" className="md-glass" style={{ position: "absolute", left: "50%", bottom: 40, transform: "translateX(-50%)", padding: "6px 14px", borderRadius: 999, border: `1px solid ${toast.refusal ? "var(--md-red)" : "var(--md-line)"}`, maxWidth: "70%", pointerEvents: "none" }}>{toast.text}</div>
        )}
      </main>
    </div>
  );
}
