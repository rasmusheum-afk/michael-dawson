// The open session and everything done with it: importing, analysing, rendering, exporting, saving.
// The page reads it through `useStore`; every change bumps `version`.
import {
  addMidi, flagsOf, partStart, saidOf, setPlaces, setSong, startOf, History, keyOf, newSession, pansOf, PER_NOTE, READING, readMidi, readSession, sortFiles, stemsOf, type Analysis, type AudioRef, type Category, type Edit, type FirstReport, type Groove, type Part, type SecondReport, type Session, type Sorted, type Stem, namesakes,
} from "@md/ledley";
import { db, type Handles } from "./db.ts";
import { PEAK, type Join, type Load, type Piece, type Source } from "./jobs.ts";
import { grooveFor, itemsOf, looseName, notesKey, partKey, piecesOf, planCategory, type CategoryPlan, type FilePlan } from "./plan.ts";
import { Pool } from "./pool.ts";
import { AUDIO, PLAIN, rateOf } from "./readAudio.ts";
import { drop, kept } from "./renders.ts";

export interface Task {
  readonly name: string;
  readonly done: number;
  readonly total: number;
  readonly started: number;
  readonly stopping: boolean;
}
export interface Report {
  readonly first: FirstReport | null;
  readonly second: SecondReport | null;
}
export interface Made {
  readonly name: string;
  readonly files: number;
  readonly lufs: number;
  readonly peak: number;
  readonly limited: number;
}
/** A stem to listen to before it is written. */
export interface Heard {
  readonly key: string;
  readonly name: string;
  /** What it was made from: another recipe, and it is out of date. */
  readonly recipe: string;
  /** What could not be rendered and is not in it. */
  readonly without: readonly string[];
  readonly files: number;
  readonly lufs: number;
  readonly peak: number;
  readonly limited: number;
  readonly buffer: AudioBuffer;
  readonly peaks: Float32Array<ArrayBuffer>;
}
export interface BackingTrack {
  readonly buffer: AudioBuffer;
  readonly peaks: Float32Array<ArrayBuffer>;
}
export type Room = "songs" | "sort" | "chain" | "export";
export const ROOMS: readonly Room[] = ["songs", "sort", "chain", "export"];

/** What is shown, never saved and never undone. */
export interface View {
  readonly room: Room;
  readonly song: string | null;
  readonly part: string | null;
  readonly category: string | null;
  readonly show: "categories" | "check" | "loose" | "out";
  readonly picked: ReadonlySet<string>;
  readonly lead: string | null;
  /** What the Guide shows by the pointer, its FAQ, or the list of keys. */
  readonly guide: "" | "cards" | "faq" | "keys";
  /** Which strips Chain shows. */
  readonly strips: "sum" | "lead";
  /** What rulers count. */
  readonly clock: "bars" | "time";
  /** Lines of the grid to a quarter, for the magnet in Notes and for Quantize; 0: off. */
  readonly grid: number;
}

type Picker = { showDirectoryPicker(o?: object): Promise<FileSystemDirectoryHandle>; showOpenFilePicker(o?: object): Promise<FileSystemFileHandle[]>; showSaveFilePicker(o?: object): Promise<FileSystemFileHandle> };
type Asking = { queryPermission(o: object): Promise<PermissionState>; requestPermission(o: object): Promise<PermissionState> };
const pickers = window as unknown as Picker;
const cancelled = (e: unknown) => e instanceof DOMException && e.name === "AbortError";
export const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
/** 24-bit mono. */
const BYTES = 3;

export class Store {
  version = 0;
  history: History;
  view: View = { room: "songs", song: null, part: null, category: null, show: "categories", picked: new Set(), lead: null, guide: "", strips: "sum", clock: "bars", grid: 4 };
  analyses = new Map<string, Analysis>();
  /** Raised when any analysis changed. */
  heard = 0;
  /** Recordings that could not be read, and why. */
  bad = new Map<string, string>();
  reports = new Map<string, Report>();
  /** Renders kept, with their sizes. */
  renders = new Map<string, number>();
  made: readonly Made[] = [];
  task: Task | null = null;
  toast: { readonly text: string; readonly refusal: boolean; readonly at: number } | null = null;
  readonly pool = new Pool();
  #handles: Handles = { folders: [], files: [] };
  #open = new Map<string, FileSystemFileHandle>();
  #listeners = new Set<() => void>();
  #sorted: { key: readonly unknown[]; value: Sorted } | null = null;
  #saving: ReturnType<typeof setTimeout> | undefined;
  #toasting: ReturnType<typeof setTimeout> | undefined;
  #stop = false;

  constructor() {
    this.history = new History(newSession("New session", 48_000, crypto.randomUUID()));
    // One press of the pointer is one drag: its edits are one step, however long it rests.
    addEventListener("pointerdown", () => {
      this.#press++;
      this.#held = true;
    }, true);
    for (const e of ["pointerup", "pointercancel"]) addEventListener(e, () => (this.#held = false), true);
  }
  #press = 0;
  #held = false;
  /** Finishes what a gesture has under way, before anything is undone. */
  settle: (() => void) | null = null;

  get s(): Session {
    return this.history.now;
  }
  subscribe = (f: () => void): (() => void) => {
    this.#listeners.add(f);
    return () => this.#listeners.delete(f);
  };
  snapshot = (): number => this.version;
  changed(): void {
    this.version++;
    for (const f of this.#listeners) f();
  }
  show(v: Partial<View>): void {
    this.view = { ...this.view, ...v };
    this.changed();
  }
  say(text: string, refusal = false): void {
    this.toast = { text, refusal, at: Date.now() };
    clearTimeout(this.#toasting);
    this.#toasting = setTimeout(() => {
      this.toast = null;
      this.changed();
    }, Math.max(4000, text.length * 70));
    this.changed();
  }

  // ---- Edits ----

  /** Apply an edit as one undo step, or say why not. `same` joins the edits of one drag. */
  edit(e: Edit, same = ""): boolean {
    if (!e.ok) {
      this.say(e.reason, true);
      return false;
    }
    if (e.session === this.s) return true;
    this.history.push(e.session, e.name, same && `${same} ${this.#press}`, this.#held);
    this.#tidy();
    this.save();
    return true;
  }
  undo(redo = false): void {
    this.settle?.();
    const name = redo ? this.history.redo() : this.history.undo();
    if (name === null) return this.say(`Nothing to ${redo ? "redo" : "undo"}.`, true);
    this.#tidy();
    this.save();
    this.say(`${redo ? "Redone" : "Undone"}: ${name}`);
  }
  /** Nothing is shown that is no longer there. */
  #tidy(): void {
    // A recording no longer sent to a part or place goes back to what the matching had found,
    // and one sent somewhere before is as it was read there.
    for (const [id, a] of this.analyses) {
      const said = saidOf(this.s.rulings[id]);
      if ((a.said ?? "") === said) continue;
      const had = said ? this.#read.get(`${id} ${said}`) : a.own;
      if (!had) continue;
      this.analyses.set(id, had);
      void db.putAnalysis(this.s.id, had).catch(() => {});
      this.heard++;
    }
    this.#recall();
    const v = this.view;
    const song = this.s.songs.some((x) => x.id === v.song) ? v.song : (this.s.songs[this.s.songs.length - 1]?.id ?? null);
    const part = this.s.parts.some((p) => p.id === v.part && p.song === song) ? v.part : null;
    const here = this.sorted.categories;
    const category = here.some((c) => c.id === v.category) ? v.category : (here[0]?.id ?? null);
    this.view = { ...v, song, part, category, lead: here.some((c) => c.id === v.lead) ? v.lead : null };
    this.changed();
  }

  /** Readings that newer ones took the place of, with the notes that were tried: when an undo brings
   *  those notes back, nothing need be read again. */
  #past = new Map<string, { readonly a: Analysis; readonly tried: string | undefined }[]>();
  #seen: readonly Part[] | null = null;
  #recall(): void {
    if (this.s.parts === this.#seen) return;
    this.#seen = this.s.parts;
    const parts = new Map(this.s.parts.map((p) => [p.id, p]));
    const now = this.partsKey();
    for (const [id, list] of this.#past) {
      const a = this.analyses.get(id);
      const said = saidOf(this.s.rulings[id]);
      const good = (x: Analysis, tried: string | undefined) => (x.said ?? "") === said && (x.part ? !this.#old(x, parts) : !said && tried === now);
      if (!a || good(a, this.#tried.get(id))) continue;
      const i = list.findIndex((x) => good(x.a, x.tried));
      if (i < 0) continue;
      const [had] = list.splice(i, 1, { a, tried: this.#tried.get(id) });
      this.analyses.set(id, had!.a);
      if (had!.tried) this.#tried.set(id, had!.tried);
      void db.putAnalysis(this.s.id, had!.a).catch(() => {});
      this.heard++;
    }
  }

  // ---- What follows from the session ----

  keyOfPart = partKey;
  get sorted(): Sorted {
    const s = this.s;
    // Marks and takes sort nothing, and change at every press of an arrow.
    const said = JSON.stringify(Object.entries(s.categories).map(([k, c]) => [k, c.name, c.weights]));
    const key = [s.songs, s.parts, s.files, s.rulings, said, s.strict, this.heard];
    if (!this.#sorted || key.some((k, i) => k !== this.#sorted!.key[i])) this.#sorted = { key, value: sortFiles(s, this.analyses) };
    return this.#sorted.value;
  }
  category(id: string | null): Category | null {
    return this.sorted.categories.find((c) => c.id === id) ?? null;
  }
  /** Recordings with nothing heard yet, or read on notes or a part that have changed since. */
  waiting(): AudioRef[] {
    const parts = new Map(this.s.parts.map((p) => [p.id, p]));
    return this.s.files.filter((f) => {
      if (this.s.rulings[f.id]?.out || this.bad.has(f.id)) return false;
      const a = this.analyses.get(f.id);
      if (!a) return true;
      const said = saidOf(this.s.rulings[f.id]);
      if ((a.said ?? "") !== said) return true;
      if (said) return !a.part || this.#old(a, parts);
      return a.part !== null ? this.#old(a, parts) : a.by !== READING || this.#tried.get(f.id) !== this.partsKey();
    });
  }
  /** What was read at the user's word, by recording and word, so that undo and redo need no reading. */
  #read = new Map<string, Analysis>();
  #tried = new Map<string, string>();
  #old(a: Analysis, parts: ReadonlyMap<string, Part>): boolean {
    const p = parts.get(a.part!);
    return !p || a.by !== READING || a.of !== this.keyOfPart(p) || a.reads.length !== p.notes.length * PER_NOTE;
  }
  /** Notes changed since this recording was read, or the way of measuring: what is shown of it is out
   *  of date. */
  isOld(id: string): boolean {
    const a = this.analyses.get(id);
    return !!a && (a.part ? this.#old(a, new Map(this.s.parts.map((p) => [p.id, p]))) : a.by !== READING);
  }
  /** Song sample a recording starts on now. */
  startOf(a: Analysis): number {
    const p = this.s.parts.find((x) => x.id === a.part);
    return p ? startOf(a, p) : a.offset;
  }
  /** How long into a recording its first note comes, in samples. */
  quiet(a: Analysis): number | null {
    const p = this.s.parts.find((x) => x.id === a.part);
    const i = p ? p.notes.findIndex((_, k) => a.reads[k * PER_NOTE + 1] === 1) : -1;
    return i < 0 ? null : p!.notes[i]!.start - this.startOf(a);
  }
  partsKey(): string {
    return keyOf(this.s.parts.map((p) => [p.id, this.keyOfPart(p)]));
  }
  toCheck(): string[] {
    return this.s.files.filter((f) => {
      const [a, r] = [this.analyses.get(f.id), this.s.rulings[f.id]];
      return a && !r?.checked && !r?.out && flagsOf(this.s, a).length > 0;
    }).map((f) => f.id);
  }
  /** How the lead tracks play a song: where its grid and its MIDI lie. */
  groove(song: string): Groove {
    return grooveFor(this.s, this.sorted, this.analyses, this.heard, song).groove;
  }
  /** Its leads' notes changed since they were read: nothing is rendered until they are read again. */
  grooveOld(song: string): boolean {
    return grooveFor(this.s, this.sorted, this.analyses, this.heard, song).old;
  }
  #stale(cats: readonly Category[], files: readonly string[]): boolean {
    const want = new Set(files);
    if (!cats.some((c) => this.grooveOld(c.song)) && !this.waiting().some((f) => this.analyses.has(f.id) && want.has(f.id))) return false;
    this.say("Some recordings are out of date: their notes changed, or King Ledley listens in a new way. Press Analyse in Sort first.", true);
    return true;
  }
  plan(c: Category): CategoryPlan {
    return planCategory(this.s, this.sorted, this.analyses, this.heard, c);
  }
  /** What the ticked boxes make, of one song or (null) of all. */
  stems(song: string | null): Stem[] {
    return stemsOf(this.s, this.sorted, song);
  }

  // ---- Files ----

  async #pick<T>(f: () => Promise<T>): Promise<T | null> {
    try {
      return await f();
    } catch (e) {
      if (!cancelled(e)) this.say(reasonOf(e), true);
      return null;
    }
  }
  async addFolder(): Promise<void> {
    const d = await this.#pick(() => pickers.showDirectoryPicker({ id: "kl-audio" }));
    if (d) await this.addHandles([d]);
  }
  async addFiles(): Promise<void> {
    const f = await this.#pick(() => pickers.showOpenFilePicker({ multiple: true, id: "kl-audio" }));
    if (f) await this.addHandles(f);
  }
  /** Folders and files, picked or dropped: MIDI goes to the song shown, sound to the session. */
  async addHandles(given: readonly (FileSystemDirectoryHandle | FileSystemFileHandle)[]): Promise<void> {
    if (this.task) return this.say("Wait until this run is done, or stop it first.", true);
    const found: { path: string; handle: FileSystemFileHandle }[] = [];
    const walk = async (d: FileSystemDirectoryHandle, at: string): Promise<void> => {
      for await (const [name, h] of d.entries()) {
        if (name.startsWith(".")) continue;
        if (h.kind === "directory") await walk(h as FileSystemDirectoryHandle, `${at}${name}/`);
        else found.push({ path: at + name, handle: h as FileSystemFileHandle });
      }
    };
    const midi: FileSystemFileHandle[] = [];
    try {
      for (const h of given) {
        if (h.kind === "directory") {
          const f = this.#handles.folders;
          const same = await Promise.all(f.map((x) => x.isSameEntry(h)));
          if (!same.includes(true)) this.#handles = { ...this.#handles, folders: [...f, h] };
          await walk(h, `${h.name}/`);
        } else if (/\.midi?$/i.test(h.name)) midi.push(h);
        else if (AUDIO.test(h.name)) {
          this.#handles = { ...this.#handles, files: [...this.#handles.files.filter((x) => x.path !== h.name), { path: h.name, handle: h }] };
          found.push({ path: h.name, handle: h });
        }
      }
      for (const m of midi) await this.addMidiFile(await m.getFile());
      const sound = found.filter((f) => AUDIO.test(f.path));
      if (sound.length) await this.#addSound(sound);
      else if (!midi.length) this.say("There are no recordings in there that can be read: WAV, AIFF, FLAC, MP3, M4A, OGG or Opus.", true);
      await db.putHandles(this.s.id, this.#handles);
    } catch (e) {
      this.say(reasonOf(e), true);
    }
  }
  async #addSound(found: readonly { path: string; handle: FileSystemFileHandle }[]): Promise<void> {
    const had = new Map(this.s.files.map((f) => [f.path, f]));
    const files = [...this.s.files];
    let next = this.s.next;
    let [added, back, newer] = [0, 0, 0];
    for (const { path, handle } of [...found].sort((a, b) => (a.path < b.path ? -1 : 1))) {
      const f = await handle.getFile();
      const old = had.get(path);
      if (old) {
        this.#open.set(old.id, handle);
        if (old.size === f.size && old.modified === f.lastModified) {
          back++;
          continue;
        }
        newer++;
        files[files.findIndex((x) => x.id === old.id)] = { ...old, size: f.size, modified: f.lastModified };
        this.analyses.delete(old.id);
        this.#past.delete(old.id);
        this.bad.delete(old.id);
        void db.dropAnalysis(this.s.id, old.id);
        continue;
      }
      const ref: AudioRef = { id: `f${next++}`, path, name: handle.name, size: f.size, modified: f.lastModified };
      files.push(ref);
      this.#open.set(ref.id, handle);
      added++;
    }
    this.heard++;
    if (added || newer) this.edit({ ok: true, session: { ...this.s, next, files }, name: `Add ${count(added + newer, "recording")}` });
    else this.changed();
    this.say([added && `${count(added, "recording")} added.`, newer && `${newer} had changed and will be read again.`, back && !added && !newer && `${count(back, "recording")} found again.`].filter(Boolean).join(" "));
  }
  async addMidiFile(f: File): Promise<void> {
    const m = readMidi(new Uint8Array(await f.arrayBuffer()));
    if (typeof m === "string") return this.say(`${f.name}: ${m}`, true);
    if (!m.tracks.length) return this.say(`${f.name} has no notes.`, true);
    let song = this.view.song;
    if (!song) {
      const id = `s${this.s.next}`;
      const name = f.name.replace(/\.midi?$/i, "");
      this.edit({ ok: true, name: `Add ${name}`, session: { ...this.s, next: this.s.next + 1, songs: [...this.s.songs, { id, name, beats: [0], perBar: 4 }] } });
      song = id;
    }
    this.edit(addMidi(this.s, song, m, f.name));
  }

  /** Whether the recordings can be read, asking for the folders again after a restart. */
  async reach(ids: Iterable<string>): Promise<boolean> {
    const missing = () => [...ids].filter((i) => !this.#open.has(i));
    if (!missing().length) return true;
    const may = async (h: FileSystemHandle) => {
      const a = h as unknown as Asking;
      return !a.queryPermission || (await a.queryPermission({ mode: "read" })) === "granted" || (await a.requestPermission({ mode: "read" })) === "granted";
    };
    const at = new Map(this.s.files.map((f) => [f.path, f.id]));
    try {
      for (const d of this.#handles.folders) {
        if (!(await may(d))) continue;
        const walk = async (x: FileSystemDirectoryHandle, p: string): Promise<void> => {
          for await (const [name, h] of x.entries()) {
            if (h.kind === "directory") await walk(h as FileSystemDirectoryHandle, `${p}${name}/`);
            else if (at.has(p + name)) this.#open.set(at.get(p + name)!, h as FileSystemFileHandle);
          }
        };
        await walk(d, `${d.name}/`);
      }
      for (const f of this.#handles.files) if (at.has(f.path) && !this.#open.has(at.get(f.path)!) && (await may(f.handle))) this.#open.set(at.get(f.path)!, f.handle);
    } catch {}
    const n = missing().length;
    if (n) this.say(`${count(n, "recording")} cannot be reached. Add the folder again and they are found by their names.`, true);
    return n === 0;
  }
  async source(id: string): Promise<Source> {
    if (!this.#open.has(id)) await this.reach([id]);
    const h = this.#open.get(id);
    if (!h) throw new Error("It cannot be reached. Add its folder again.");
    const file = await h.getFile().catch(() => {
      throw new Error("It is no longer where it was.");
    });
    if (PLAIN.test(file.name)) return { file };
    try {
      // At its own rate: flat tops are seen only before that is changed, which the engine does as finely.
      const bytes = await file.arrayBuffer();
      const b = await new OfflineAudioContext(1, 1, rateOf(bytes) ?? this.s.rate).decodeAudioData(bytes);
      return { audio: { rate: b.sampleRate, channels: Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c).slice()) } };
    } catch {
      throw new Error("The browser cannot read this file.");
    }
  }

  // ---- Runs ----

  stop(): void {
    this.#stop = true;
    if (this.task) this.task = { ...this.task, stopping: true };
    this.changed();
  }
  /** Do `f` for each, a few at a time; a failure is told and the rest go on. */
  async #each<T>(list: readonly T[], f: (x: T) => Promise<void>, failed: (x: T, why: string) => void): Promise<void> {
    let i = 0;
    let shown = 0;
    const one = async () => {
      while (i < list.length && !this.#stop) {
        const x = list[i++]!;
        await f(x).catch((e) => failed(x, reasonOf(e)));
        if (this.task) this.task = { ...this.task, done: this.task.done + 1 };
        // Hundreds of files a minute need not redraw the page each.
        if (performance.now() - shown > 300) {
          shown = performance.now();
          this.changed();
        }
      }
    };
    // One more than there are workers, so that none waits for the page to read.
    await Promise.all(Array.from({ length: this.pool.size + 1 }, one));
  }
  async #task(name: string, total: number, f: () => Promise<void>): Promise<void> {
    this.#stop = false;
    this.task = { name, done: 0, total, started: Date.now(), stopping: false };
    this.changed();
    const wake = await (navigator as { wakeLock?: { request(k: string): Promise<{ release(): Promise<void> }> } }).wakeLock?.request("screen").catch(() => null);
    try {
      await f();
    } catch (e) {
      this.say(reasonOf(e), true);
    } finally {
      this.task = null;
      void wake?.release().catch(() => {});
      this.#tidy();
    }
  }

  /** Lay recordings at the places given (samples from the part's first note), read there at once. */
  async place(at: ReadonlyMap<string, readonly number[]>, name: string): Promise<void> {
    if (this.task) return this.say("Wait until this run is done, or stop it first.", true);
    const on = new Map([...at.keys()].flatMap((id) => {
      const p = this.analyses.get(id)?.part;
      return p ? [[id, p] as const] : [];
    }));
    if (this.edit(setPlaces(this.s, at, name, on))) await this.analyse(false, new Set(at.keys()));
  }

  async analyse(again = false, only: ReadonlySet<string> | null = null): Promise<void> {
    if (this.task) return;
    const s = this.s;
    const parts = s.parts.filter((p) => p.notes.length > 0);
    if (!parts.length) return this.say("Add the MIDI of at least one track first: recordings are recognised by it.", true);
    if (again) this.bad.clear();
    const list = again ? s.files.filter((f) => !s.rulings[f.id]?.out) : this.waiting().filter((f) => !only || only.has(f.id));
    if (!list.length) return only ? undefined : this.say(s.files.length ? "Every recording is up to date." : "Add recordings first.", true);
    if (!(await this.reach(list.map((f) => f.id)))) return;
    const keys = parts.map((p) => this.keyOfPart(p));
    const all = this.partsKey();
    this.pool.parts(parts, keys, s.rate);
    await this.#task("Analysing", list.length, async () => {
      await this.#each(list, async (f) => {
        const had = this.analyses.get(f.id);
        const ruling = s.rulings[f.id];
        const said = saidOf(ruling);
        // Known already, only its part's notes were edited: read again on that part.
        const on = ruling?.part ?? (ruling?.places && had?.part ? had.part : null) ?? (!again && had?.part && had.fit >= s.strict && parts.some((p) => p.id === had.part) ? had.part : null);
        const r = await this.pool.run({ do: "analyse", id: f.id, source: await this.source(f.id), on, places: ruling?.places ?? null, named: namesakes(f.path, parts), path: f.path });
        const own = had?.said || had?.asked ? had.own : had;
        const a = said ? { ...r, asked: true, said, ...(own ? { own } : {}) } : r;
        if (said) this.#read.set(`${f.id} ${said}`, a);
        if (had) this.#past.set(f.id, [{ a: had, tried: this.#tried.get(f.id) }, ...(this.#past.get(f.id) ?? [])].slice(0, 4));
        this.analyses.set(f.id, a);
        if (!said) this.#tried.set(f.id, all);
        this.bad.delete(f.id);
        await db.putAnalysis(s.id, a);
      }, (f, why) => this.bad.set(f.id, why));
      this.heard++;
    });
    const r = this.sorted;
    if (only && !this.bad.size) return;
    this.say(`${this.#stop ? "Stopped. " : ""}${count(r.categories.length, "part")}, ${r.loose.length} without a part, ${this.toCheck().length} to check${this.bad.size ? `, ${this.bad.size} could not be read` : ""}.`);
  }

  /** What has to be rendered for these stems, and how much room it takes. */
  needs(stems: readonly Stem[]): { leads: CategoryPlan[]; files: FilePlan[]; loose: readonly string[]; categories: readonly Category[]; count: number; bytes: number } {
    const sums = new Map<string, Set<string>>();
    const leads = new Map<string, CategoryPlan>();
    const cats = new Map(this.sorted.categories.map((c) => [c.id, c]));
    const need = (c: Category) => leads.set(c.id, this.plan(c));
    let loose: readonly string[] = [];
    for (const st of stems) {
      if (st.loose) loose = st.from[0]!.files;
      else for (const f of st.from) sums.set(f.category, new Set([...(sums.get(f.category) ?? []), ...f.files]));
      for (const m of st.masters) if (cats.has(m)) need(cats.get(m)!);
    }
    const files: FilePlan[] = [];
    for (const [id, want] of sums) {
      const p = this.plan(cats.get(id)!);
      if (p.feed) need(p.feed);
      files.push(...p.files.filter((f) => want.has(f.id)));
    }
    let [n, bytes] = [0, 0];
    const add = (id: string, longest: number) => ([n, bytes] = [n + 1, bytes + Math.min(longest, (this.analyses.get(id)?.seconds ?? 0) * this.s.rate) * BYTES]);
    for (const p of leads.values()) {
      if (this.renders.has(p.lead)) continue;
      for (const l of p.leads) if (!this.renders.has(l.out)) add(l.id, p.length);
      if (p.comp) bytes += p.length * BYTES;
    }
    for (const f of files) if (!this.renders.has(f.out)) add(f.id, f.job.length);
    for (const id of loose) if (!this.renders.has(looseName(this.s, id))) add(id, Infinity);
    const seen = new Set([...leads.keys(), ...sums.keys()]);
    return { leads: [...leads.values()], files, loose, categories: this.sorted.categories.filter((c) => seen.has(c.id)), count: n, bytes };
  }

  /** Make room for `bytes`, dropping only renders nothing in the session asks for now. */
  async #room(bytes: number): Promise<void> {
    const free = async () => {
      const e = await navigator.storage.estimate();
      return (e.quota ?? 0) - (e.usage ?? 0);
    };
    const need = bytes * 1.05 + 50e6;
    if ((await free()) > need) return;
    const used = new Set<string>(this.sorted.loose.map((a) => looseName(this.s, a.id)));
    for (const c of this.sorted.categories) {
      const p = this.plan(c);
      for (const x of [...p.leads, ...p.files]) used.add(x.out);
      // What the splicer plays.
      if (this.s.categories[c.id]?.lead) for (const x of p.takes) used.add(x.out);
      used.add(p.lead);
    }
    await this.free([...this.renders.keys()].filter((k) => !used.has(k)));
    const left = await free();
    if (left < need) throw new Error(`This needs ${size(bytes)} for rendered files, and the browser can hold ${size(Math.max(0, left))} more. Export some boxes at a time, freeing up space in between, or make room on the disk.`);
  }
  async free(names: readonly string[] = [...this.renders.keys()]): Promise<void> {
    await drop(names);
    for (const n of names) {
      this.renders.delete(n);
      this.reports.delete(n);
    }
    this.changed();
  }

  async #render(need: ReturnType<Store["needs"]>): Promise<string[]> {
    const failed: string[] = [];
    const s = this.s;
    const name = new Map(s.files.map((f) => [f.id, f.name]));
    const fail = (id: string, why: string) => failed.push(`${name.get(id)}: ${why}`);
    // Leads first, in all parts: everything else is matched to them.
    const make = (f: FilePlan) => this.#make(f);
    const leads = need.leads.filter((p) => !this.renders.has(p.lead));
    await this.#each(leads.flatMap((p) => p.leads.filter((l) => !this.renders.has(l.out))), make, (f, why) => fail(f.id, why));
    if (this.#stop) return failed;
    for (const p of leads) if (p.comp && p.leads.every((l) => this.renders.has(l.out))) {
      const r = await this.pool.run({ do: "comp", pieces: p.comp.pieces, length: p.length, out: p.comp.out });
      this.renders.set(p.comp.out, r.bytes);
      if (r.plain.length) failed.push(`${p.category.name}: a Magic crossfade became a plain one at ${r.plain[0]}`);
    }
    await this.#each(need.files.filter((f) => !this.renders.has(f.out) && (!f.job.lead || this.renders.has(f.job.lead))), make, (f, why) => fail(f.id, why));
    await this.#each(need.loose.filter((id) => !this.renders.has(looseName(s, id))), async (id) => {
      const out = looseName(s, id);
      const r = await this.pool.run({ do: "loose", source: await this.source(id), out });
      this.renders.set(out, r.bytes);
    }, fail);
    return failed;
  }
  async #make(f: FilePlan): Promise<void> {
    const r = await this.pool.run({ ...f.job, source: await this.source(f.id) });
    this.renders.set(f.out, r.bytes);
    this.reports.set(f.out, { first: r.first, second: r.second });
  }

  /** Render what the splicer plays through the lead's chain: the takes in use and the best ones. */
  async renderLead(c: Category): Promise<void> {
    if (this.task) return this.say("Wait until this run is done, or stop it first.", true);
    if (this.#stale([c], c.files.map((f) => f.id))) return;
    const p = this.plan(c);
    const want = new Set([...c.files.filter((f) => f.tier === 1), ...p.leads].map((f) => f.id));
    const list = p.takes.filter((f) => want.has(f.id) && !this.renders.has(f.out));
    if (!list.length || !(await this.reach(list.map((f) => f.id)))) return;
    await this.#task("Rendering the lead", list.length, async () => {
      await this.#room(list.length * p.length * BYTES);
      await this.#each(list, (f) => this.#make(f), (f, why) => this.bad.set(f.id, why));
    });
  }
  /** The Magic crossfades between these stretches, or why not, by the line each lies on. */
  joins(pieces: readonly Piece[], length: number): Promise<ReadonlyMap<number, Join>> {
    return this.pool.run({ do: "joins", pieces, length }, true);
  }

  /** What every stem is summed from, now. */
  #pans(): Map<string, number> {
    return new Map(this.s.songs.flatMap((x) => [...pansOf(this.sorted.categories.filter((c) => c.song === x.id), this.s.out)]));
  }
  #items(st: Stem, pans = this.#pans()) {
    return itemsOf(this.s, this.sorted, this.analyses, this.heard, st, pans);
  }
  #recipe(sum: ReturnType<typeof itemsOf>): string {
    const { stereo, power, highPass, target, ceiling } = this.s.out;
    return keyOf(sum, stereo, stereo && power, highPass, target, ceiling);
  }
  /** Render what these stems need, or say why that cannot be. */
  async #ready(stems: readonly Stem[]): Promise<ReturnType<Store["needs"]> | null> {
    const need = this.needs(stems);
    const ids = [...need.files, ...need.leads.flatMap((p) => p.leads)].filter((f) => !this.renders.has(f.out)).map((f) => f.id);
    if (this.#stale(need.categories, [...need.files, ...need.leads.flatMap((p) => p.leads)].map((f) => f.id))) return null;
    return (await this.reach([...ids, ...need.loose.filter((id) => !this.renders.has(looseName(this.s, id)))])) ? need : null;
  }
  /** One stem summed: written, or handed back to be heard. */
  async #sum(st: Stem, to: { folder: FileSystemDirectoryHandle; name: string } | null, pans = this.#pans()) {
    const sum = this.#items(st, pans);
    if (!sum.items.length) throw new Error("the lead uses all of it. Untick “Cut what the lead uses”, or tick more tiers.");
    const there = sum.items.filter((x) => this.renders.has(x.name));
    // Its phrases were cut out of the part for it: without it they would be nowhere.
    for (const id of st.masters) if (!this.renders.has(this.plan(this.category(id)!).lead)) throw new Error(`the lead of ${this.category(id)!.name} could not be rendered.`);
    if (!there.length) throw new Error("none of its recordings could be rendered.");
    const r = await this.pool.run({ do: "sum", items: there, length: sum.length, set: this.s.out, to });
    if (r.lufs < -100) throw new Error("it is silent.");
    return { ...r, files: there.length, recipe: this.#recipe(sum), without: sum.items.filter((x) => !this.renders.has(x.name)).map((x) => x.name) };
  }

  /** Stems summed to be heard, the last ones asked for: whole songs in stereo are large. */
  previews: readonly Heard[] = [];
  isOldPreview(p: Heard, st: Stem): boolean {
    return p.recipe !== this.#recipe(this.#items(st)) || p.without.some((n) => this.renders.has(n));
  }
  /** Make a stem exactly as it would be written, and keep it to listen to. */
  async preview(st: Stem): Promise<void> {
    if (this.task) return this.say("Wait until this run is done, or stop it first.", true);
    const need = await this.#ready([st]);
    if (!need) return;
    await this.#task("Making the preview", need.count + 1, async () => {
      await this.#room(need.bytes);
      const failed = await this.#render(need);
      if (this.#stop) return;
      const r = await this.#sum(st, null).catch((e) => {
        throw new Error(`${st.name}: ${reasonOf(e)}`);
      });
      const [l, right] = r.sound!;
      const buffer = new AudioBuffer({ length: l!.length, numberOfChannels: right ? 2 : 1, sampleRate: this.s.rate });
      buffer.copyToChannel(l!, 0);
      if (right) buffer.copyToChannel(right, 1);
      const heard: Heard = { key: st.key, name: st.name, recipe: r.recipe, without: r.without, files: r.files, lufs: r.lufs, peak: r.peak, limited: r.limited, buffer, peaks: peaksOf(buffer) };
      let room = 400e6;
      const bytes = (h: Heard) => h.buffer.length * h.buffer.numberOfChannels * 4;
      this.previews = [heard, ...this.previews.filter((h) => h.key !== st.key)].filter((h, i) => i === 0 || (room -= bytes(h)) > 0);
      if (failed.length) this.say(`${count(failed.length, "problem")}: ${failed.slice(0, 3).join(" ")}`, true);
    });
  }

  async export(song: string | null): Promise<void> {
    if (this.task) return this.say("Wait until this run is done, or stop it first.", true);
    const stems = this.stems(song);
    if (!stems.length) return this.say("Tick at least one box first.", true);
    const folder = await this.#pick(() => pickers.showDirectoryPicker({ mode: "readwrite", id: "kl-export" }));
    if (!folder) return;
    const need = await this.#ready(stems);
    if (!need) return;
    const ext = this.s.out.format === "mp3" ? "mp3" : "wav";
    const made: Made[] = [];
    // Nothing in the folder is written over: a later export of the same boxes is numbered.
    const there = new Set<string>();
    for await (const n of folder.keys()) there.add(n.toLowerCase());
    let nth = 1;
    const called = (st: Stem) => `${st.name}${nth > 1 ? ` ${nth}` : ""}.${ext}`;
    while (stems.some((x) => there.has(called(x).toLowerCase()))) nth++;
    let failed: string[] = [];
    await this.#task("Rendering", need.count + stems.length, async () => {
      await this.#room(need.bytes);
      failed = await this.#render(need);
      if (this.#stop) return;
      const pans = this.#pans();
      this.task = this.task && { ...this.task, name: "Summing stems" };
      // Stems are held whole, on both sides: two at a time is what memory allows for long songs.
      let i = 0;
      const one = async () => {
        while (i < stems.length && !this.#stop) {
          const st = stems[i++]!;
          try {
            const r = await this.#sum(st, { folder, name: called(st) }, pans);
            made.push({ name: called(st), files: r.files, lufs: r.lufs, peak: r.peak, limited: r.limited });
          } catch (e) {
            failed.push(`${st.name}: ${reasonOf(e)}`);
          }
          if (this.task) this.task = { ...this.task, done: this.task.done + 1 };
          this.changed();
        }
      };
      await Promise.all([one(), one()]);
      this.made = made;
    });
    if (this.#stop) return this.say("Stopped. What was rendered is kept, so the next run goes on from there.");
    if (made.length || failed.length) this.say(`${count(made.length, "stem")} written to ${folder.name}.${failed.length ? ` ${count(failed.length, "problem")}: ${failed.slice(0, 3).join(" ")}` : ""}`, failed.length > 0);
  }

  // ---- Listening ----

  /** Sound for a file of a category: its render if there is one, else the recording as it is. */
  async listen(c: Category | null, id: string): Promise<{ from: number; x: Float32Array<ArrayBuffer>; peaks: Float32Array<ArrayBuffer>; powers: Float64Array<ArrayBuffer>; rendered: boolean }> {
    const a = this.analyses.get(id);
    const name = (c && this.plan(c).takes.find((f) => f.id === id)?.out) ?? null;
    const rendered = name !== null && this.renders.has(name);
    const at = { at: a ? this.startOf(a) : 0, length: c ? this.plan(c).length : 0 };
    const job: Load = rendered ? { do: "load", ...at, from: name, gain: 1, copies: [] } : { do: "load", ...at, from: await this.source(id), copies: a?.copies ?? [], gain: Math.min(8, 10 ** ((-23 - (a && Number.isFinite(a.lufs) ? a.lufs : -23)) / 20)) };
    const r = await this.pool.run(job, true);
    return { ...r, from: rendered ? r.from : at.at, rendered };
  }

  /** Choose a backing track for a song: heard in the splicer, never part of a stem. */
  async addBacking(song: string): Promise<void> {
    const h = (await this.#pick(() => pickers.showOpenFilePicker({ id: "kl-backing", types: [{ description: "Sound", accept: { "audio/*": [".wav", ".aif", ".aiff", ".flac", ".mp3", ".m4a", ".ogg", ".opus"] } }] })))?.[0];
    if (!h) return;
    this.#handles = { ...this.#handles, backing: { ...this.#handles.backing, [`${song}|${h.name}`]: h } };
    await db.putHandles(this.s.id, this.#handles);
    this.#backing.delete(`${song}|${h.name}`);
    this.tracks++;
    const had = this.s.songs.find((x) => x.id === song)?.backing;
    // The same file again keeps its place: it was only out of reach.
    if (had?.name === h.name) this.changed();
    this.edit(setSong(this.s, song, { backing: { name: h.name, at: had?.name === h.name ? had.at : 0 } }, `Add ${h.name}`));
  }
  /** Raised when a backing track was chosen, so that one out of reach is read again. */
  tracks = 0;
  #backing = new Map<string, Promise<BackingTrack>>();
  /** A song's backing track, read once: its sound and what is drawn of it. */
  backing(song: string, name: string): Promise<BackingTrack> {
    const key = `${song}|${name}`;
    let b = this.#backing.get(key);
    if (!b) {
      const read = async (): Promise<BackingTrack> => {
        const h = this.#handles.backing?.[key] as (FileSystemFileHandle & Partial<Asking>) | undefined;
        if (!h) throw new Error("It is not known on this computer. Choose it again.");
        if (h.queryPermission && (await h.queryPermission({ mode: "read" })) !== "granted" && (await h.requestPermission!({ mode: "read" })) !== "granted") throw new Error("It may not be read. Choose it again.");
        const buffer = await new OfflineAudioContext(2, 1, this.s.rate).decodeAudioData(await (await h.getFile()).arrayBuffer()).catch(() => {
          throw new Error("It cannot be read as sound. Choose a WAV, FLAC, MP3 or M4A file.");
        });
        return { buffer, peaks: peaksOf(buffer) };
      };
      this.#backing.set(key, (b = read()));
      // Asked for again, it is tried again.
      b.catch(() => this.#backing.delete(key));
    }
    return b;
  }

  // ---- Sessions ----

  async start(): Promise<void> {
    await this.pool.start();
    this.renders = await kept().catch(() => new Map());
    const last = (await db.sessions().catch(() => []))[0];
    if (last) await this.openKept(last.id);
  }
  save(): void {
    // Kept at once, so that closing the page loses nothing; the user's file follows a moment later.
    this.#dirty = true;
    if (!this.#keeping) void this.#keep();
    clearTimeout(this.#saving);
    this.#saving = setTimeout(() => void this.#write(), 400);
  }
  #dirty = false;
  #keeping = false;
  async #keep(): Promise<void> {
    this.#keeping = true;
    while (this.#dirty) {
      this.#dirty = false;
      const s = this.s;
      await db.putSession(s.id, { text: JSON.stringify(s), name: s.name, at: Date.now() }).catch((e) => this.say(`The session could not be kept: ${reasonOf(e)}`, true));
    }
    this.#keeping = false;
  }
  async #write(): Promise<void> {
    const s = this.s;
    const text = JSON.stringify(s);
    await db.putSession(s.id, { text, name: s.name, at: Date.now() }).catch((e) => this.say(`The session could not be kept: ${reasonOf(e)}`, true));
    const h = this.#handles.saved as (FileSystemFileHandle & Partial<Asking>) | null | undefined;
    if (h && (!h.queryPermission || (await h.queryPermission({ mode: "readwrite" })) === "granted")) {
      try {
        const w = await h.createWritable();
        await w.write(text);
        await w.close();
      } catch {}
    }
  }
  async #become(s: Session): Promise<void> {
    clearTimeout(this.#saving);
    this.history = new History(s);
    this.#handles = (await db.handles(s.id)) ?? { folders: [], files: [] };
    this.#open.clear();
    this.#tried.clear();
    this.#read.clear();
    this.#past.clear();
    this.#seen = null;
    this.bad.clear();
    this.#backing.clear();
    this.reports.clear();
    this.made = [];
    this.previews = [];
    const files = new Set(s.files.map((f) => f.id));
    this.analyses = new Map((await db.analyses(s.id)).filter((a) => files.has(a.id)).map((a) => [a.id, a]));
    // Read before parts could be moved: the same notes, known by where they lay.
    const parts = new Map(s.parts.map((p) => [p.id, p]));
    const old = new Map(s.parts.map((p) => [p.id, notesKey(p, 0)]));
    const now = (a: Analysis): Analysis => {
      const p = a.part === null ? undefined : parts.get(a.part);
      const own = a.own && { own: now(a.own) };
      const said = a.asked && !a.said && { said: JSON.stringify([a.part, null]) };
      return p && a.origin === undefined && a.of === old.get(p.id) ? { ...a, ...own, ...said, of: this.keyOfPart(p), origin: partStart(p) } : { ...a, ...own, ...said };
    };
    for (const [id, a] of this.analyses) this.analyses.set(id, now(a));
    const key = this.partsKey();
    for (const id of this.analyses.keys()) this.#tried.set(id, key);
    this.heard++;
    this.view = { ...this.view, song: null, part: null, category: null, lead: null, picked: new Set(), show: "categories" };
    this.#tidy();
    this.save();
    const past = [...this.analyses.values()].filter((a) => a.by !== READING).length;
    if (past) this.say(`King Ledley listens for other faults now. Press Analyse in Sort to score ${past === 1 ? "1 recording" : `${past.toLocaleString("en")} recordings`} anew.`);
  }
  async openKept(id: string): Promise<void> {
    if (this.task) return this.say("Wait until this run is done, or stop it first.", true);
    const k = await db.session(id);
    const s = k ? readSession(k.text) : "That session is no longer here.";
    if (typeof s === "string") return this.say(s, true);
    await this.#write();
    await this.#become(s);
  }
  async create(): Promise<void> {
    if (this.task) return this.say("Wait until this run is done, or stop it first.", true);
    await this.#write();
    await this.#become(newSession("New session", 48_000, crypto.randomUUID()));
  }
  async openFile(): Promise<void> {
    if (this.task) return this.say("Wait until this run is done, or stop it first.", true);
    const h = (await this.#pick(() => pickers.showOpenFilePicker({ id: "kl-session", types: [{ description: "King Ledley session", accept: { "application/json": [".ledley"] } }] })))?.[0];
    if (!h) return;
    const s = readSession(await (await h.getFile()).text());
    if (typeof s === "string") return this.say(s, true);
    await this.#write();
    await this.#become(s);
    this.#handles = { ...this.#handles, saved: h };
    await db.putHandles(s.id, this.#handles);
    this.say(`${s.name} opened. Add its recordings' folder again if this computer has not seen it.`);
  }
  async saveFile(): Promise<void> {
    const h = await this.#pick(() => pickers.showSaveFilePicker({ id: "kl-session", suggestedName: `${this.s.name}.ledley`, types: [{ description: "King Ledley session", accept: { "application/json": [".ledley"] } }] }));
    if (!h) return;
    this.#handles = { ...this.#handles, saved: h };
    await db.putHandles(this.s.id, this.#handles);
    await this.#write();
    this.say(`Saved as ${h.name}, and kept up to date there while this page may write to it.`);
  }
}

export function size(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.ceil(bytes / 1e6)} MB`;
}

/** What is drawn of a sound: the highest sample in each `PEAK` of them. */
function peaksOf(b: AudioBuffer): Float32Array<ArrayBuffer> {
  const peaks = new Float32Array(Math.ceil(b.length / PEAK));
  for (let c = 0; c < b.numberOfChannels; c++) {
    const x = b.getChannelData(c);
    for (let i = 0; i < x.length; i++) {
      const [v, k] = [Math.abs(x[i]!), (i / PEAK) | 0];
      if (v > peaks[k]!) peaks[k] = v;
    }
  }
  return peaks;
}
