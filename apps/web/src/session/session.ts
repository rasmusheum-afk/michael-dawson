// The session: the one store (docs/spec/systems/grammar.md; rules/ui.md). Project state lives in
// History and is what undo snapshots; view state (selection, zoom, heights, playhead) is kept
// beside it and never undone (p. 34). Every change notifies the interface once.
import { Player } from "@md/audio";
import { computePeaks } from "@md/audio";
import { Engine, compileEngine } from "@md/engine-wasm";
import { auxNode, LiveChains, ProjectGraph, renderMix, type AuxAudio, type RenderState, type SourceAudio } from "@md/graph";
import { addFaderLane, addSource, addTrack, createProject, dbToGain, faderLane, findStrip, History, keepRide, placeClip, projectLength, type Detail, type Edit, type LanePoint, type Project, type Track } from "@md/project";
import { EMPTY_VIEW, fitPps, type DeckView, type DeskWindow } from "@md/ui";
import { EngineClient } from "../spike/engine-client.ts";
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
    this.historyNote = r.note ? `${r.label}. ${r.note}` : `${r.label}. Later edits kept their effect.`;
    this.say(`${r.label}. ⌘Z undoes.`);
  }

  switchMany(ids: readonly string[], on: boolean): void {
    let last = "";
    for (const id of ids) {
      if (this.history.isOff(id) === !on) continue;
      const r = this.history.switchEntry(id, on, now());
      if (r.ok) last = r.label;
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
      this.#context = new AudioContext({ sampleRate: this.project.rate, latencyHint: "interactive" });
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
    const player = await this.#ensurePlayer();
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
    this.#changed();
  }
}
