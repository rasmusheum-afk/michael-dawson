// The session: the one store (docs/spec/systems/grammar.md; rules/ui.md). Project state lives in
// History and is what undo snapshots; view state (selection, zoom, heights, playhead) is kept
// beside it and never undone (p. 34). Every change notifies the interface once.
import { Player } from "@md/audio";
import { computePeaks } from "@md/audio";
import { Engine, compileEngine } from "@md/engine-wasm";
import { auxNode, LiveChains, ProjectGraph, renderMix, type AuxAudio, type RenderState, type SourceAudio } from "@md/graph";
import { addFaderLane, addSource, addTrack, createProject, removeArea, setFade, takeName, TAKE_FADE_MS, dbToGain, faderLane, findStrip, History, keepRide, placeClip, projectLength, type Detail, type Edit, type LanePoint, type Project, type Track } from "@md/project";
import { BEATS_PER_BAR, beatSamples, EMPTY_VIEW, fitPps, type DeckView, type DeskWindow } from "@md/ui";
import { EngineClient } from "../spike/engine-client.ts";
import { RecorderClient, type InputChoice } from "../spike/recorder-client.ts";
import MixWorker from "../workers/mix.worker.ts?worker&inline";
import type { ExportResult, MixReply, MixRequest } from "../workers/mix.worker.ts";
import { appendNote, noteEntry } from "../notes/notes.ts";

/** The Export dialog's state (docs/spec/panels/export.md). View state, never undone. */
export interface ExportState {
  readonly range: "whole" | "selection";
  readonly bits: 16 | 24 | 32;
  /** Rendering: how far, and when it started (for time left). */
  readonly job: { readonly id: number; readonly done: number; readonly total: number; readonly started: number } | null;
  readonly result: (ExportResult & { readonly range: string }) | null;
  readonly note: string;
  readonly saving: boolean;
}
import { decodeAt, Workspace } from "../workspace/workspace.ts";

export interface Status {
  readonly text: string;
  readonly refusal: boolean;
  /** Counts messages, so the same text twice still shows a new toast. */
  readonly n: number;
}

export const PROJECT_RATE = 48_000;

function now(): number {
  return Date.now();
}

export class Session {
  readonly engine: Engine;
  readonly module: WebAssembly.Module;
  readonly history: History;
  workspace: Workspace | null = null;
  view: DeckView = EMPTY_VIEW;
  status: Status = { text: "Import audio to begin: drop files on the timeline or press Import.", refusal: false, n: 0 };
  readonly peaks = new Map<string, Float32Array>();
  peaksVersion = 0;
  readonly audio = new Map<string, SourceAudio>();
  /** Library file name per source id, so a source can be found again. */
  readonly files = new Map<string, string>();
  playing = false;
  /** Which room is showing (view state, never undone). */
  room: "deck" | "desk" = "deck";
  deskSelected: string | null = null;
  windows: readonly DeskWindow[] = [];
  /** Post-fader peaks per strip at the playhead. */
  meters: ReadonlyMap<string, readonly [number, number]> = new Map();
  #meterQueue: { at: number; peaks: Map<string, [number, number]> }[] = [];
  /** A drag in progress on the Desk: playback follows it until it is committed or let go. */
  #preview: Project | null = null;
  #chains: LiveChains | null = null;
  /** The render graph: which sends and auxes are out of date (rendered path). */
  readonly graph: ProjectGraph;
  /** The latest finished render of each aux. Playback keeps using it until a new one lands. */
  readonly auxAudio = new Map<string, AuxAudio>();
  #worker: Worker;
  #renderTimer = 0;
  #job = 0;
  readonly #pendingAux = new Map<string, AuxAudio>();
  /** A is held: clicking a control arms its lane (pp. 78–79). View state. */
  aHeld = false;
  /** Strips whose fader lane is armed. View state. */
  armed: ReadonlySet<string> = new Set();
  /** The ride in progress: spans of points per strip, recorded while the hand is on the fader. */
  #ride = new Map<string, LanePoint[][]>();
  #hand: string | null = null;
  /** A finished ride waiting for Return (keep) or Esc (discard). */
  pendingRide: { readonly strip: string; readonly spans: readonly (readonly LanePoint[])[] } | null = null;
  detail: Detail = "medium";
  historyOpen = false;
  historyNote = "";
  #player: Player | null = null;
  #context: AudioContext | null = null;
  #playFrom = 0;
  #playAt = 0;
  #raf = 0;
  #listeners = new Set<() => void>();
  version = 0;
  width = 900;

  private constructor(engine: Engine, module: WebAssembly.Module, project: Project) {
    this.engine = engine;
    this.module = module;
    this.history = new History(project);
    this.graph = new ProjectGraph(engine.version);
    this.graph.sync(project);
    this.#worker = new MixWorker();
    this.#worker.postMessage({ type: "init", module } satisfies MixRequest);
    this.#worker.onmessage = (e: MessageEvent<MixReply>) => this.#onRendered(e.data);
  }

  notesOpen = false;

  toggleNotes(open = !this.notesOpen): void {
    this.notesOpen = open;
    this.#changed();
  }

  /** Append a usability note with where it was written (build prompt §13). */
  async writeNote(text: string, pointer: string, build: string): Promise<void> {
    if (text.trim() === "") return this.say("Type a note first, then press Return.", true);
    const p = this.project;
    const strips = [...p.tracks, ...p.auxes];
    const clipNames = this.view.selectedClips.map((id) => p.tracks.flatMap((t) => t.clips).find((c) => c.id === id)?.name ?? id);
    const a = this.view.area;
    const sec = (n: number) => (n / p.rate).toFixed(2);
    const selection = this.room === "desk"
      ? (strips.find((t) => t.id === this.deskSelected)?.name ? `strip ${strips.find((t) => t.id === this.deskSelected)!.name}` : "")
      : a ? `area ${sec(a.from)}–${sec(a.to)} s on channels ${a.first + 1}–${a.last + 1}` : clipNames.length ? `clips ${clipNames.join(", ")}` : "";
    const modules = this.windows.map((w) => {
      const t = strips.find((x) => x.id === w.strip);
      if (!t) return "";
      if (w.key === "utility") return `Utility on ${t.name}: ${JSON.stringify(t.utility)}`;
      if (w.key === "pan") return `Pan+ on ${t.name}: ${JSON.stringify({ pan: t.pan })}`;
      if (w.key === "send") return `Send on ${t.name}: ${JSON.stringify(t.sends)}`;
      const m = t.modules.find((x) => x.id === w.key);
      if (!m) return "";
      const { id: _id, ...settings } = m;
      return `${m.kind} on ${t.name}: ${JSON.stringify(settings)}`;
    }).filter(Boolean);
    const history = this.history.entries.slice(-5).map((e) => e.label);
    const entry = noteEntry(text, { room: this.room === "desk" ? "Desk" : "Deck", selection, modules, pointer, history, build, engine: this.engine.version }, new Date());
    try {
      const w = this.workspace ?? (this.workspace = await Workspace.private());
      const where = await appendNote(w.root, entry);
      this.notesOpen = false;
      this.say(`Note saved to ${where} in ${w.name}.`);
    } catch (err) {
      this.say(`The note could not be written (${err instanceof Error ? err.message : String(err)}). It is still in the card.`, true);
    }
  }

  exportOpen = false;
  exportState: ExportState = { range: "whole", bits: 24, job: null, result: null, note: "", saving: false };

  toggleExport(): void {
    this.exportOpen = !this.exportOpen;
    if (!this.exportOpen) this.cancelExport();
    this.#changed();
  }

  setExport(patch: Partial<Pick<ExportState, "range" | "bits">>): void {
    // A new choice needs a new render: the old readings no longer apply.
    this.exportState = { ...this.exportState, ...patch, result: null, note: "" };
    this.#changed();
  }

  /** Render the Mix offline in the worker, with progress; nothing is written yet. */
  renderExport(): void {
    const st = this.exportState;
    const a = this.view.area;
    if (st.range === "selection" && !a) {
      this.exportState = { ...st, note: "Highlight an area on the Deck first, or export the whole project." };
      return this.#changed();
    }
    if (projectLength(this.project) === 0) {
      this.exportState = { ...st, note: "There is nothing to export yet. Import audio first." };
      return this.#changed();
    }
    const id = ++this.#job;
    this.exportState = { ...st, job: { id, done: 0, total: 1, started: performance.now() }, result: null, note: "" };
    const from = st.range === "selection" && a ? a.from : 0;
    const to = st.range === "selection" && a ? a.to : null;
    this.#worker.postMessage({ type: "export", id, project: this.project, from, to, bits: st.bits, seed: 1 } satisfies MixRequest);
    this.#changed();
  }

  cancelExport(): void {
    const job = this.exportState.job;
    if (!job) return;
    this.#worker.postMessage({ type: "cancel", id: job.id } satisfies MixRequest);
    this.exportState = { ...this.exportState, job: null, note: "Export cancelled. Nothing was written." };
    this.#changed();
  }

  #onExport(m: Extract<MixReply, { type: "progress" | "exported" }>): void {
    const st = this.exportState;
    if (!st.job || st.job.id !== m.id) return;
    if (m.type === "progress") {
      this.exportState = { ...st, job: { ...st.job, done: m.done, total: m.total } };
    } else if (!m.result) {
      this.exportState = { ...st, job: null, note: m.message ? `The export could not be rendered: ${m.message}` : "Export cancelled. Nothing was written." };
    } else {
      const range = st.range === "selection" ? "the highlighted area" : "the whole project";
      this.exportState = { ...st, job: null, result: { ...m.result, range } };
    }
    this.#changed();
  }

  /** Ask where the file goes, then write it. Nothing is written without asking (p. 3). */
  async saveExport(): Promise<void> {
    const res = this.exportState.result;
    if (!res) return;
    const name = `Mix ${this.exportState.bits === 32 ? "32f" : `${this.exportState.bits}-bit`}.wav`;
    const blob = new Blob([res.file], { type: "audio/wav" });
    const picker = (window as unknown as { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
    this.exportState = { ...this.exportState, saving: true };
    this.#changed();
    try {
      if (!picker) {
        // Without a save dialog the browser's own download asks where, or uses its folder.
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        this.exportState = { ...this.exportState, saving: false, note: `Saved ${name} through the browser's downloads.` };
        return this.#changed();
      }
      let startIn: FileSystemDirectoryHandle | "music" = "music";
      if (this.workspace?.kind === "folder") startIn = await this.workspace.root.getDirectoryHandle("Renders", { create: true }).catch(() => "music" as const);
      const handle = await picker({ suggestedName: name, startIn, types: [{ description: "WAV audio", accept: { "audio/wav": [".wav"] } }] });
      const w = await handle.createWritable();
      try {
        await w.write(blob);
        await w.close();
      } catch (err) {
        await w.abort().catch(() => undefined);
        throw err;
      }
      const path = this.workspace?.kind === "folder" ? await this.workspace.root.resolve(handle) : null;
      const folder = path ? (path.length > 1 ? path.slice(0, -1).join("/") : this.workspace!.name) : "the folder you chose";
      this.exportState = { ...this.exportState, saving: false, note: `Saved ${handle.name} in ${folder}.` };
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      this.exportState = { ...this.exportState, saving: false, note: aborted ? "Not saved: no place was chosen." : `The browser refused to write the file (${err instanceof Error ? err.message : String(err)}). Press Save to choose another place.` };
    }
    this.#changed();
  }

  setAHeld(on: boolean): void {
    if (this.aHeld === on) return;
    this.aHeld = on;
    this.#changed();
  }

  /** Hold A and click a fader: create its lane if needed and arm it. */
  armFader(stripId: string): void {
    const f = findStrip(this.project, stripId);
    if (!f) return;
    if (!faderLane(f.strip)) this.edit(`Lane · Fader · ${f.strip.name}`, (p) => addFaderLane(p, stripId));
    const next = new Set(this.armed);
    if (next.has(stripId)) next.delete(stripId);
    else next.add(stripId);
    this.armed = next;
    this.say(next.has(stripId) ? `Fader lane armed on ${f.strip.name}. Play and move the fader to ride it.` : `Fader lane disarmed on ${f.strip.name}.`);
  }

  /** The playhead as heard: where the sound coming out now was in the song, shifted by the
   *  output latency so a move lands where it was heard (p. 78). */
  #heardAt(): number {
    const ctx = this.#context!;
    const lat = (ctx.outputLatency || ctx.baseLatency || 0) * this.project.rate;
    return Math.max(0, this.#playFrom + Math.round((ctx.currentTime - this.#playAt) * this.project.rate) - Math.round(lat));
  }

  /** The armed fader moved during playback (db), or the hand let go (null). */
  ride(stripId: string, db: number | null): void {
    if (!this.playing) return;
    if (db === null) {
      this.#hand = null;
      this.#preview = null;
      return;
    }
    const spans = this.#ride.get(stripId) ?? [];
    if (this.#hand !== stripId) {
      spans.push([]);
      this.#hand = stripId;
    }
    this.#ride.set(stripId, spans);
    const span = spans[spans.length - 1]!;
    const at = this.#heardAt();
    if (span.length && at <= span[span.length - 1]!.at) span[span.length - 1] = { at: span[span.length - 1]!.at, db } as LanePoint;
    else span.push({ at, db } as LanePoint);
    // While the hand is on it, the fader is heard live and the lane steps aside.
    const set = (list: readonly Track[]) => list.map((t) => (t.id === stripId ? { ...t, gain: dbToGain(db), lanes: t.lanes.map((l) => ({ ...l, active: -1 })) } : t));
    this.#preview = { ...this.project, tracks: set(this.project.tracks), auxes: set(this.project.auxes) };
  }

  setDetail(d: Detail): void {
    this.detail = d;
    this.#changed();
  }

  /** Return keeps the ride as a take on the lane: one step on that channel only. */
  keepRide(): void {
    const r = this.pendingRide;
    if (!r) return;
    this.pendingRide = null;
    const name = findStrip(this.project, r.strip)?.strip.name ?? "";
    this.edit(`Ride · Fader · ${name}`, (p) => keepRide(p, r.strip, r.spans.map((points) => ({ points })), this.detail));
  }

  discardRide(): void {
    if (!this.pendingRide) return;
    this.pendingRide = null;
    this.say("Ride discarded. The lane is as it was.");
  }

  /** A rendered-path node's state, for hatched, progress and solid tiles. */
  renderState = (node: string): RenderState => this.graph.state(node);

  /** Render out-of-date auxes 250 ms after the last change (p. 67), in the worker. */
  #scheduleRenders(): void {
    window.clearTimeout(this.#renderTimer);
    this.#renderTimer = window.setTimeout(() => {
      for (const aux of this.graph.staleAuxes()) {
        const key = this.graph.key(auxNode(aux));
        this.graph.rendering(aux, key);
        this.#worker.postMessage({ type: "render", id: ++this.#job, aux, key, project: this.project } satisfies MixRequest);
      }
      this.#changed();
    }, 250);
  }

  #onRendered(m: MixReply): void {
    if (m.type === "progress" || m.type === "exported") return this.#onExport(m);
    if (m.type === "failed") {
      this.say(`The aux could not be rendered: ${m.message}`, true);
      return;
    }
    if (this.graph.rendered(m.aux, m.key)) {
      // Swapping buffers mid-playback would click, so a new render waits for the next start
      // (the 40 ms crossfade, p. 67, is logged in docs/spec/gaps.md).
      if (this.playing) this.#pendingAux.set(m.aux, { l: m.l, r: m.r });
      else this.auxAudio.set(m.aux, { l: m.l, r: m.r });
      this.#changed();
    }
  }

  static async start(): Promise<Session> {
    const module = await compileEngine();
    return new Session(Engine.fromModule(module), module, createProject(PROJECT_RATE));
  }

  get project(): Project {
    return this.history.project;
  }

  /** What playback renders: the project, or the drag in progress. */
  get heard(): Project {
    return this.#preview ?? this.history.project;
  }

  preview(p: Project | null): void {
    this.#preview = p;
  }

  setRoom(room: "deck" | "desk"): void {
    this.room = room;
    this.#changed();
  }

  selectStrip(id: string | null): void {
    this.deskSelected = id;
    this.#changed();
  }

  setWindows(next: readonly DeskWindow[]): void {
    this.windows = next;
    this.#changed();
  }

  /** The compressor's gain change at a module position on a strip, from the live chain. */
  compGain = (trackId: string, index: number): number => this.#chains?.compGain(trackId, index) ?? 0;

  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  #changed(): void {
    if (this.graph.sync(this.project).length) this.#scheduleRenders();
    this.version++;
    for (const fn of this.#listeners) fn();
  }

  say(text: string, refusal = false): void {
    this.status = { text, refusal, n: this.status.n + 1 };
    this.#changed();
  }

  setView(next: DeckView): void {
    this.view = next.pps === -1 ? { ...next, pps: fitPps(this.project.rate, projectLength(this.project), this.width) } : next;
    this.#changed();
  }

  /** One named step. A refusal changes nothing and says why. */
  edit(label: string, edit: (p: Project) => Edit, select?: readonly string[]): string | null {
    this.#preview = null;
    const r = this.history.apply(label, edit, now());
    if (!r.ok) {
      this.say(r.reason, true);
      return null; // already said
    }
    if (select) this.view = { ...this.view, selectedClips: select };
    this.#prune();
    this.say(`${label}. ⌘Z undoes.`);
    return null;
  }

  /** Drop selections that no longer exist (after undo, a delete or a switch). */
  #prune(): void {
    const ids = new Set(this.project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
    const sel = this.view.selectedClips.filter((id) => ids.has(id));
    const area = this.view.area && this.view.area.last < this.project.tracks.length ? this.view.area : null;
    if (sel.length !== this.view.selectedClips.length || area !== this.view.area) this.view = { ...this.view, selectedClips: sel, area };
    const all = [...this.project.tracks, ...this.project.auxes];
    const strips = new Set(all.map((t) => t.id));
    const wins = this.windows.filter((w) => strips.has(w.strip) && (w.key === "utility" || w.key === "pan" || w.key === "send" || all.some((t) => t.id === w.strip && t.modules.some((m) => m.id === w.key))));
    if (wins.length !== this.windows.length) this.windows = wins;
    if (this.deskSelected && !strips.has(this.deskSelected)) this.deskSelected = null;
  }

  undo(): void {
    const r = this.history.undo();
    this.#prune();
    if (r.ok) this.say(`Undid ${r.label}.`);
    else this.say(r.reason, true);
  }

  redo(): void {
    const r = this.history.redo();
    this.#prune();
    if (r.ok) this.say(`Redid ${r.label}.`);
    else this.say(r.reason, true);
  }

  toggleHistory(): void {
    this.historyOpen = !this.historyOpen;
    this.#changed();
  }

  /** Switch one edit off or on without undoing the ones after it (p. 35). */
  switchEntry(id: string, on: boolean): void {
    const r = this.history.switchEntry(id, on, now());
    this.#prune();
    if (!r.ok) return this.say(r.reason, true);
    if (!on) this.#markTour(14);
    this.historyNote = r.note ? `${r.label}. ${r.note}` : `${r.label}. Later edits kept their effect.`;
    this.say(`${r.label}. ⌘Z undoes.`);
  }

  switchMany(ids: readonly string[], on: boolean): void {
    let last = "";
    for (const id of ids) {
      if (this.history.isOff(id) === !on) continue;
      const r = this.history.switchEntry(id, on, now());
      if (r.ok) last = r.label;
      if (r.ok && !on) this.#markTour(14);
    }
    this.#prune();
    this.historyNote = last ? `Switched ${on ? "on" : "off"} ${ids.length} edits.` : "Nothing to switch.";
    this.say(this.historyNote);
  }

  backTo(id: string): void {
    const r = this.history.backTo(id);
    this.#prune();
    if (r.ok) this.say(`Went back to before ${r.label}. ⇧⌘Z steps forward again.`);
    else this.say(r.reason, true);
  }

  setTrack(trackId: string, patch: Partial<Pick<Track, "mute" | "solo">>): void {
    const t = [...this.project.tracks, ...this.project.auxes].find((x) => x.id === trackId);
    if (!t) return;
    const label = patch.mute !== undefined ? `${patch.mute ? "Mute" : "Unmute"} · ${t.name}` : `${patch.solo ? "Solo" : "Unsolo"} · ${t.name}`;
    const set = (list: readonly Track[]) => list.map((x) => (x.id === trackId ? { ...x, ...patch } : x));
    this.edit(label, (p) => ({ ok: true, project: { ...p, version: p.version + 1, tracks: set(p.tracks), auxes: set(p.auxes) } }));
  }

  async useWorkspace(w: Workspace): Promise<void> {
    this.workspace = w;
    this.say(`Workspace: ${w.name}. Imports are copied into its AudioLibrary folder once.`);
  }

  /** Import files: each is copied into the Audio Library once and placed on a new channel. */
  async importFiles(list: readonly File[]): Promise<void> {
    const w = this.workspace ?? (this.workspace = await Workspace.private());
    for (const file of list) {
      this.say(`Reading ${file.name}…`);
      const imp = await w.import(file);
      if (!imp.ok) {
        this.say(imp.reason, true);
        continue;
      }
      const dec = await w.decode(imp.file.name, this.project.rate);
      if (!dec.ok) {
        this.say(dec.reason, true);
        continue;
      }
      const a = dec.audio;
      const stem = imp.file.name.replace(/\.[^.]+$/, "");
      let sourceId = "";
      const r = this.history.apply(`Import · ${imp.file.name}`, (p) => {
        const s = addSource(p, { name: stem, fingerprint: imp.file.fingerprint, length: a.frames as never, channels: a.channels.length });
        if (!s.ok) return s;
        sourceId = s.id!;
        const t = addTrack(s.project, stem);
        if (!t.ok) return t;
        return placeClip(t.project, t.id!, s.id!, 0);
      }, now());
      if (!r.ok) {
        this.say(r.reason, true);
        continue;
      }
      if (!this.audio.has(sourceId)) {
        this.audio.set(sourceId, { channels: a.channels.map((c) => this.engine.load(c)) });
        this.#worker.postMessage({ type: "source", id: sourceId, channels: a.channels } satisfies MixRequest);
        this.peaks.set(sourceId, computePeaks(a.channels));
        this.files.set(sourceId, imp.file.name);
        this.peaksVersion++;
      }
      const converted = a.rate !== this.project.rate;
      this.say(`${imp.reused ? "Already in the Audio Library" : "Copied into the Audio Library"}: ${imp.file.name}${converted ? `, converted to ${this.project.rate / 1000} kHz` : ""}. ⌘Z undoes.`);
    }
    if (this.view.pps === EMPTY_VIEW.pps) this.setView({ ...this.view, pps: -1 });
    this.#changed();
  }

  async #ensurePlayer(): Promise<Player> {
    if (!this.#player) {
      // With an input armed, play on the recorder's context, so both count the same frames.
      this.#context = this.recorder?.context ?? new AudioContext({ sampleRate: this.project.rate, latencyHint: "interactive" });
      this.#player = await Player.create({ context: this.#context, workletUrl: EngineClient.workletUrl(), module: this.module, shared: self.crossOriginIsolated, channels: 2 });
    }
    await this.#context!.resume();
    return this.#player;
  }

  async togglePlay(): Promise<void> {
    if (this.playing) return this.stop();
    let end = projectLength(this.project);
    for (const a of this.project.auxes) end = Math.max(end, this.auxAudio.get(a.id)?.l.length ?? 0);
    const from = this.view.playhead;
    if (from >= end) {
      this.say(end === 0 ? "There is nothing to play yet. Import audio first." : "The playhead is past the end. Click the ruler to move it.", true);
      return;
    }
    await this.#play(from, end);
  }

  /** Play from `from` to `end` (samples); playback stops by itself at the end. */
  async #play(from: number, end: number, before?: () => void): Promise<void> {
    const player = await this.#ensurePlayer();
    before?.();
    this.playing = true;
    this.#playFrom = from;
    this.#playAt = this.#context!.currentTime;
    this.#chains?.dispose();
    const chains = (this.#chains = new LiveChains(this.engine, this.project.rate));
    this.#meterQueue = [];
    const source = (at: number, n: number): Float32Array => {
      const peaks = new Map<string, [number, number]>();
      const m = renderMix(this.engine, this.heard, this.audio, from + at, n, { chains, peaks, auxes: this.auxAudio });
      this.#meterQueue.push({ at: from + at, peaks });
      const out = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        out[i * 2] = m.l[i]!;
        out[i * 2 + 1] = m.r[i]!;
      }
      return out;
    };
    void player.stream(source, end - from);
    const tick = () => {
      if (!this.playing) return;
      const t = this.#playFrom + Math.round((this.#context!.currentTime - this.#playAt) * this.project.rate);
      if (t >= end) {
        this.stop();
        this.view = { ...this.view, playhead: end };
        return;
      }
      this.view = { ...this.view, playhead: t };
      const q = this.#meterQueue;
      while (q.length > 1 && q[1]!.at <= t) q.shift();
      if (q[0] && q[0].at <= t) this.meters = q[0].peaks;
      this.#changed();
      this.#raf = requestAnimationFrame(tick);
    };
    this.#raf = requestAnimationFrame(tick);
    this.#changed();
  }

  stop(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.#raf);
    this.#player?.stop();
    this.#hand = null;
    this.#preview = null;
    const ridden = [...this.#ride].find(([, spans]) => spans.some((x) => x.length));
    this.#ride = new Map();
    if (ridden) {
      this.pendingRide = { strip: ridden[0], spans: ridden[1].filter((x) => x.length) };
      this.say("Ride recorded. Return keeps it as a take on the lane, Esc discards it.");
    }
    for (const [k, v] of this.#pendingAux) this.auxAudio.set(k, v);
    this.#pendingAux.clear();
    this.meters = new Map();
    this.#meterQueue = [];
    if (this.#punch) void this.#finishPunch();
    this.#changed();
  }

  // ---- The Guide (H), the shortcut sheet (?) and the tour (draft p. 37) ----

  guideOn = false;
  sheetOpen = false;
  tourOpen = false;
  tourStep = 13;
  /** Tour steps marked done by using their feature. Kept between visits. */
  tourDone: ReadonlySet<number> = Session.#loadTour();

  static #loadTour(): Set<number> {
    try {
      const v = JSON.parse(localStorage.getItem("md-tour-done") ?? "[]") as unknown;
      return new Set(Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : []);
    } catch {
      return new Set();
    }
  }

  toggleGuide(on = !this.guideOn): void {
    this.guideOn = on;
    if (!on) this.tourOpen = false;
    this.#changed();
  }

  toggleSheet(open = !this.sheetOpen): void {
    this.sheetOpen = open;
    this.#changed();
  }

  toggleTour(open = !this.tourOpen): void {
    this.tourOpen = open;
    this.#changed();
  }

  setTourStep(n: number): void {
    this.tourStep = n;
    this.#changed();
  }

  /** The feature itself marks its step done, never a button. */
  #markTour(n: number): void {
    if (this.tourDone.has(n)) return;
    const next = new Set(this.tourDone).add(n);
    this.tourDone = next;
    try {
      localStorage.setItem("md-tour-done", JSON.stringify([...next].sort((a, b) => a - b)));
    } catch {
      // Private storage refused: the mark lasts for this visit.
    }
  }

  /** "Set it up" for a tour step: selects what the step needs. */
  async tourSetUp(n: number): Promise<void> {
    this.tourStep = n;
    if (n === 14) {
      this.historyOpen = true;
      this.room = "deck";
      this.say(this.history.entries.length ? "History is open. Switch one step off with its switch; the steps after it keep their effect." : "History is open. Make an edit or two first, then switch one off.");
      return;
    }
    if (n === 13) {
      this.room = "deck";
      const p = this.project;
      const ti = Math.max(0, p.tracks.findIndex((t) => t.id === this.view.selectedTrack));
      const t = p.tracks[ti];
      if (!t) return this.say("Import audio first: the punch-in step needs a channel.", true);
      const bar = beatSamples(p.rate) * BEATS_PER_BAR;
      this.view = { ...this.view, selectedTrack: t.id, selectedClips: [], area: { from: 2 * bar, to: 4 * bar, first: ti, last: ti } };
      if (this.recArmed !== t.id) await this.armRecord(t.id);
      if (this.recArmed === t.id) this.say(`${t.name} is armed and bars 3–4 are highlighted. Press ⇧R to punch in.`);
      return;
    }
    this.say("That step arrives with its feature.", true);
  }

  // ---- Recording: arm a channel and punch in over the Deck area (draft pp. 31–32) ----

  /** The channel armed for recording. View state, never undone. */
  recArmed: string | null = null;
  recorder: RecorderClient | null = null;
  inputChoice: InputChoice = "1";
  /** The measured round trip in samples, stored per interface and rate. */
  roundTrip = 0;
  calibration = "not calibrated";
  inputOpen = false;
  inputLevels: readonly [number, number] = [0, 0];
  /** True while a punch is running or being placed. */
  punching = false;
  #punch: { readonly name: string; readonly from: number; readonly areaFrom: number; readonly areaTo: number; readonly track: string; readonly bar: number; readonly beat: number } | null = null;

  static readonly #rtKey = (label: string, rate: number) => `md-round-trip:${label}:${rate}`;

  toggleInput(open = !this.inputOpen): void {
    this.inputOpen = open;
    this.#changed();
  }

  setInputChoice(c: InputChoice): void {
    this.inputChoice = c;
    this.#changed();
  }

  setRoundTrip(n: number): void {
    this.roundTrip = Math.max(0, Math.round(n) || 0);
    if (this.recorder) localStorage.setItem(Session.#rtKey(this.recorder.input.label, this.project.rate), String(this.roundTrip));
    this.calibration = `${this.roundTrip} samples, typed in`;
    this.#changed();
  }

  /** Arm a channel (or disarm it). The first arm opens the input with speech processing off. */
  async armRecord(trackId: string): Promise<void> {
    if (this.punching) return this.say("A take is being recorded. Press ⇧R to stop it first.", true);
    if (this.recArmed === trackId) {
      this.recArmed = null;
      this.say("Recording disarmed.");
      return;
    }
    const t = this.project.tracks.find((x) => x.id === trackId);
    if (!t) return;
    if (!this.recorder) {
      if (this.playing) this.stop();
      try {
        this.recorder = await RecorderClient.arm(null, {
          meter: (peaks) => {
            this.inputLevels = peaks;
            if (this.inputOpen) this.#changed();
          },
          lost: () => {
            this.say("The input disappeared. What was recorded is kept in the Library.", true);
            this.recorder = null;
            this.recArmed = null;
          },
        }, this.project.rate);
      } catch (err) {
        return this.say(`The input could not be opened (${err instanceof Error ? err.message : String(err)}). Nothing was armed.`, true);
      }
      // Playback moves to the recorder's context.
      const old = this.#context;
      this.#player = null;
      this.#context = null;
      if (old && old !== this.recorder.context) void old.close();
      const stored = Number(localStorage.getItem(Session.#rtKey(this.recorder.input.label, this.project.rate)) ?? NaN);
      this.roundTrip = Number.isFinite(stored) ? stored : 0;
      this.calibration = Number.isFinite(stored) ? `${stored} samples, stored from an earlier calibration` : "not calibrated";
      if (this.recorder.inputCount < 2 && this.inputChoice !== "1") this.inputChoice = "1";
    }
    this.recArmed = trackId;
    this.say(`${t.name} is armed. Select an area on it and press ⇧R to punch in.${this.calibration === "not calibrated" ? " Calibrate the round trip in Audio input first." : ""}`);
  }

  /** Send a click through the interface and measure how late it comes back. */
  async calibrate(): Promise<void> {
    const r = this.recorder;
    if (!r) return this.say("Arm a channel first: the input opens when a channel is armed.", true);
    if (this.playing) return this.say("Stop playback first: the click needs silence.", true);
    this.say("Calibrating: connect the interface's output to input 1 with a cable.");
    const c = await r.calibrate(this.inputChoice);
    if (!c.ok) return this.say(c.reason, true);
    this.roundTrip = c.roundTrip;
    localStorage.setItem(Session.#rtKey(r.input.label, this.project.rate), String(c.roundTrip));
    this.calibration = `${c.roundTrip} samples, measured on input ${this.inputChoice === "2" ? 2 : 1}`;
    this.say(`Round trip measured: ${c.roundTrip} samples (${((c.roundTrip / this.project.rate) * 1000).toFixed(1)} ms). Stored for this interface and rate.`);
  }

  /** ⇧R: start a punch over the area on the armed channel, or stop the one running. */
  async punch(): Promise<void> {
    if (this.#punch) {
      if (this.playing) this.stop();
      return;
    }
    const p = this.project;
    const ti = p.tracks.findIndex((t) => t.id === this.recArmed);
    if (ti < 0 || !this.recorder) return this.say("Arm a channel first: press R on it.", true);
    const a = this.view.area;
    if (!a || a.first > ti || a.last < ti) return this.say(`Select an area on ${p.tracks[ti]!.name} first: the punch records over it.`, true);
    if (this.playing) this.stop();
    const rate = p.rate;
    const from = Math.max(0, a.from - 2 * rate); // 2 s pre-roll
    const end = a.to + rate; // 1 s post-roll
    const beat = beatSamples(rate);
    const beats = Math.floor(a.from / beat);
    const bar = Math.floor(beats / BEATS_PER_BAR) + 1;
    const beatInBar = (beats % BEATS_PER_BAR) + 1;
    const n = p.pool.filter((s) => /^Take \d+ \(punch /.test(s.name)).length + 1;
    const name = `${takeName(n, bar, beatInBar)}.wav`;
    let started: string;
    try {
      started = this.recorder.record(this.inputChoice, name);
    } catch (err) {
      return this.say(err instanceof Error ? err.message : String(err), true);
    }
    this.#punch = { name: started, from, areaFrom: a.from, areaTo: a.to, track: p.tracks[ti]!.id, bar, beat: beatInBar };
    this.punching = true;
    this.say(`Recording ${takeName(n, bar, beatInBar)}. ⇧R or Esc stops early.`);
    await this.#play(from, end);
  }

  async #finishPunch(): Promise<void> {
    const job = this.#punch!;
    this.#punch = null;
    const r = this.recorder!;
    const rate = this.project.rate;
    try {
      const playStart = await this.#player!.startFrame();
      const take = await r.stop(this.roundTrip);
      const bytes = await r.read(take.name);
      const dec = await decodeAt(bytes.slice().buffer, take.name, rate);
      if (!dec.ok) return this.say(dec.reason, true);
      const ch = dec.audio.channels;
      if (take.startFrame < 0 || playStart < 0) return this.say("The take could not be lined up with playback: no audio was heard or recorded. Nothing was placed; the recording is kept in the Library.", true);
      if (take.lost > 0) return this.say(`${take.lost} frames were lost while recording, so the take would be out of time. Nothing was placed; the recording is kept in the Library.`, true);
      // Recorded sample k was played at project time base − round trip + k.
      const base = job.from + (take.startFrame - playStart);
      const zero = base - this.roundTrip;
      const preEnd = Math.max(0, job.areaFrom - zero);
      // The trigger reads the take's mono sum, in the engine.
      const bl = this.engine.load(ch[0]!);
      const br = ch[1] ? this.engine.load(ch[1]) : null;
      const w = this.engine.punchWindow(bl, br, rate, preEnd);
      this.engine.free(bl);
      if (br) this.engine.free(br);
      if (!w) return this.say("Nothing came in louder than the pre-roll, so no take was placed. The recording is kept in the Library.", true);
      let s = w.start;
      if (zero + s < 0) s = -zero;
      const start = zero + s;
      const length = w.end - s;
      if (length <= 0) return this.say("The take was too short to place. The recording is kept in the Library.", true);
      const ws = this.workspace ?? (this.workspace = await Workspace.private());
      const imp = await ws.import(new File([bytes], take.name, { type: "audio/wav" }));
      if (!imp.ok) return this.say(imp.reason, true);
      const t = this.project.tracks.find((x) => x.id === job.track);
      if (!t) return this.say("The armed channel is no longer in the project. The recording is kept in the Library.", true);
      const stem = take.name.replace(/\.wav$/, "");
      let sourceId = "";
      let clipId = "";
      const fade = Math.min(Math.round((TAKE_FADE_MS / 1000) * rate), Math.floor(length / 2));
      const res = this.history.apply("Record take", (p) => {
        const src = addSource(p, { name: stem, fingerprint: imp.file.fingerprint, length: dec.audio.frames as never, channels: ch.length });
        if (!src.ok) return src;
        sourceId = src.id!;
        const ti = src.project.tracks.findIndex((x) => x.id === job.track);
        // The take covers what was under it for exactly the captured stretch.
        const cut = removeArea(src.project, ti, ti, start, start + length);
        const q = cut.ok ? cut.project : src.project;
        const placed = placeClip(q, job.track, sourceId, start, s, length);
        if (!placed.ok) return placed;
        clipId = placed.id!;
        const fi = setFade(placed.project, clipId, "in", fade);
        if (!fi.ok) return fi;
        const fo = setFade(fi.project, clipId, "out", fade);
        return fo.ok ? { ...fo, id: clipId } : fo;
      }, now());
      if (!res.ok) return this.say(`${res.reason} The recording is kept in the Library.`, true);
      if (!this.audio.has(sourceId)) {
        this.audio.set(sourceId, { channels: ch.map((c) => this.engine.load(c)) });
        this.#worker.postMessage({ type: "source", id: sourceId, channels: ch } satisfies MixRequest);
        this.peaks.set(sourceId, computePeaks(ch));
        this.files.set(sourceId, imp.file.name);
        this.peaksVersion++;
      }
      this.view = { ...this.view, selectedClips: [clipId], area: null };
      this.#markTour(13);
      this.say(`${stem} placed on ${t.name} at ${(start / rate).toFixed(3)} s, ${(length / rate).toFixed(2)} s long, ${this.roundTrip} samples earlier for the round trip. ⌘Z undoes.`);
    } catch (err) {
      this.say(`The take could not be placed (${err instanceof Error ? err.message : String(err)}).`, true);
    } finally {
      this.punching = false;
      this.#prune();
      this.#changed();
    }
  }
}
