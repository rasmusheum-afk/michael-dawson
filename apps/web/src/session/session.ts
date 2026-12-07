// The session: the one store (docs/spec/systems/grammar.md; rules/ui.md). Project state lives in
// History and is what undo snapshots; view state (selection, zoom, heights, playhead) is kept
// beside it and never undone (p. 34). Every change notifies the interface once.
import { Player } from "@md/audio";
import { computePeaks } from "@md/audio";
import { Engine, compileEngine } from "@md/engine-wasm";
import { renderMix, type SourceAudio } from "@md/graph";
import { addSource, addTrack, createProject, History, placeClip, projectLength, type Edit, type Project, type Track } from "@md/project";
import { EMPTY_VIEW, fitPps, type DeckView } from "@md/ui";
import { EngineClient } from "../spike/engine-client.ts";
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
  }

  static async start(): Promise<Session> {
    const module = await compileEngine();
    return new Session(Engine.fromModule(module), module, createProject(PROJECT_RATE));
  }

  get project(): Project {
    return this.history.project;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  #changed(): void {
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
    const t = this.project.tracks.find((x) => x.id === trackId);
    if (!t) return;
    const label = patch.mute !== undefined ? `${patch.mute ? "Mute" : "Unmute"} · ${t.name}` : `${patch.solo ? "Solo" : "Unsolo"} · ${t.name}`;
    this.edit(label, (p) => ({ ok: true, project: { ...p, version: p.version + 1, tracks: p.tracks.map((x) => (x.id === trackId ? { ...x, ...patch } : x)) } }));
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
    const end = projectLength(this.project);
    const from = this.view.playhead;
    if (from >= end) {
      this.say(end === 0 ? "There is nothing to play yet. Import audio first." : "The playhead is past the end. Click the ruler to move it.", true);
      return;
    }
    const player = await this.#ensurePlayer();
    this.playing = true;
    this.#playFrom = from;
    this.#playAt = this.#context!.currentTime;
    const source = (at: number, n: number): Float32Array => {
      const m = renderMix(this.engine, this.project, this.audio, from + at, n);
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
    this.#changed();
  }
}
