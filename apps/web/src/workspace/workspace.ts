// The workspace folder (docs/spec/systems/project.md; draft pp. 2, 9–12; build prompt §6).
// The user picks one folder; it holds AudioLibrary/ (originals, once each), Projects/ and
// Renders/. The app never changes an original. Imports copy a file into AudioLibrary/ once;
// the same audio dropped again is recognised by its fingerprint and reused.
//
// For tests and for the first run before a folder is chosen, the same layout can live in the
// browser's private storage (`Workspace.private`). That copy is never the only copy of a
// recording the user cares about: the panel says where files are.
import { readWav, type WavAudio } from "@md/audio";

export const LIBRARY = "AudioLibrary";
export const PROJECTS = "Projects";
/** The Library's role folders: they replace every per-module file picker (build prompt §6, §12). */
export const ROLES = ["References", "Impulses", "Presets"] as const;

export interface LibraryFile {
  readonly name: string;
  readonly fingerprint: string;
  readonly bytes: number;
}

export type Imported =
  | { readonly ok: true; readonly file: LibraryFile; readonly reused: boolean }
  | { readonly ok: false; readonly reason: string };

/** SHA-256 of the file's bytes, as hex: the source's fingerprint (proposed; docs/spec/gaps.md). */
export async function fingerprintOf(bytes: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const AUDIO = /\.(wav|wave|aif|aiff|flac|mp3|m4a|ogg|opus)$/i;

export class Workspace {
  readonly root: FileSystemDirectoryHandle;
  readonly kind: "folder" | "private";
  /** name → fingerprint, filled as files are read; keyed with size and date so a changed file is read again. */
  readonly #known = new Map<string, { key: string; fingerprint: string }>();

  private constructor(root: FileSystemDirectoryHandle, kind: "folder" | "private") {
    this.root = root;
    this.kind = kind;
  }

  /** Ask the user for the workspace folder (Chrome and Edge). */
  static async pick(): Promise<Workspace> {
    const w = window as unknown as { showDirectoryPicker(o: { mode: "readwrite"; id?: string }): Promise<FileSystemDirectoryHandle> };
    return new Workspace(await w.showDirectoryPicker({ mode: "readwrite", id: "michael-dawson-workspace" }), "folder");
  }

  static fromHandle(root: FileSystemDirectoryHandle): Workspace {
    return new Workspace(root, "folder");
  }

  /** The same layout inside the browser's private storage. */
  static async private(): Promise<Workspace> {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace", { create: true });
    return new Workspace(root, "private");
  }

  get name(): string {
    return this.kind === "private" ? "Private storage in this browser" : this.root.name;
  }

  #rolesMade = false;

  /** AudioLibrary/, with its role folders made the first time. */
  async library(): Promise<FileSystemDirectoryHandle> {
    const lib = await this.root.getDirectoryHandle(LIBRARY, { create: true });
    if (!this.#rolesMade) {
      for (const r of ROLES) await lib.getDirectoryHandle(r, { create: true });
      this.#rolesMade = true;
    }
    return lib;
  }

  async #presetDir(folder: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
    const presets = await (await this.library()).getDirectoryHandle("Presets", { create: true });
    try {
      return await presets.getDirectoryHandle(folder, { create });
    } catch {
      return null;
    }
  }

  /** The presets saved for one module (its folder under Presets/), by name. */
  async presetNames(folder: string): Promise<string[]> {
    const dir = await this.#presetDir(folder, false);
    if (!dir) return [];
    const out: string[] = [];
    for await (const [name, h] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
      if (h.kind === "file" && name.toLowerCase().endsWith(".json")) out.push(name.slice(0, -5));
    }
    return out.sort((a, b) => a.localeCompare(b));
  }

  async readPreset(folder: string, name: string): Promise<string> {
    const dir = await this.#presetDir(folder, false);
    if (!dir) throw new Error(`there is no Presets/${folder} folder`);
    return (await (await dir.getFileHandle(`${name}.json`)).getFile()).text();
  }

  /** Write a new preset. An existing one is never overwritten: "exists" says so. */
  async writePreset(folder: string, name: string, text: string): Promise<"written" | "exists"> {
    const dir = (await this.#presetDir(folder, true))!;
    try {
      await dir.getFileHandle(`${name}.json`);
      return "exists";
    } catch {
      /* not there yet */
    }
    const w = await (await dir.getFileHandle(`${name}.json`, { create: true })).createWritable();
    await w.write(text);
    await w.close();
    return "written";
  }

  async projects(): Promise<FileSystemDirectoryHandle> {
    return this.root.getDirectoryHandle(PROJECTS, { create: true });
  }

  /** Every audio file directly in AudioLibrary/, with its fingerprint. */
  async files(): Promise<LibraryFile[]> {
    const lib = await this.library();
    const out: LibraryFile[] = [];
    for await (const [name, h] of lib as unknown as AsyncIterable<[string, FileSystemHandle]>) {
      if (h.kind !== "file" || !AUDIO.test(name)) continue;
      const file = await (h as FileSystemFileHandle).getFile();
      const key = `${file.size}:${file.lastModified}`;
      let known = this.#known.get(name);
      if (!known || known.key !== key) {
        known = { key, fingerprint: await fingerprintOf(await file.arrayBuffer()) };
        this.#known.set(name, known);
      }
      out.push({ name, fingerprint: known.fingerprint, bytes: file.size });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Copy a file into AudioLibrary/ once. The same audio already there is reused, not copied. */
  async import(file: File): Promise<Imported> {
    if (!AUDIO.test(file.name)) return { ok: false, reason: `${file.name} is not an audio file this version reads.` };
    const bytes = await file.arrayBuffer();
    const fingerprint = await fingerprintOf(bytes);
    const same = (await this.files()).find((f) => f.fingerprint === fingerprint);
    if (same) return { ok: true, file: same, reused: true };
    const lib = await this.library();
    const name = await this.#freeName(lib, file.name);
    const h = await lib.getFileHandle(name, { create: true });
    const w = await h.createWritable();
    await w.write(bytes);
    await w.close();
    const f = await h.getFile();
    this.#known.set(name, { key: `${f.size}:${f.lastModified}`, fingerprint });
    return { ok: true, file: { name, fingerprint, bytes: bytes.byteLength }, reused: false };
  }

  /** "kick.wav", then "kick 2.wav", "kick 3.wav": never overwrite a file in the library. */
  async #freeName(dir: FileSystemDirectoryHandle, name: string): Promise<string> {
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? name : `${stem} ${n}${ext}`;
      try {
        await dir.getFileHandle(candidate);
      } catch {
        return candidate;
      }
    }
  }

  /** Find a library file by fingerprint (it may have been renamed: relink). */
  async byFingerprint(fingerprint: string): Promise<LibraryFile | null> {
    return (await this.files()).find((f) => f.fingerprint === fingerprint) ?? null;
  }

  /** Read and decode a library file at the project rate. */
  async decode(name: string, rate: number): Promise<{ ok: true; audio: WavAudio } | { ok: false; reason: string }> {
    let bytes: ArrayBuffer;
    try {
      bytes = await (await (await (await this.library()).getFileHandle(name)).getFile()).arrayBuffer();
    } catch {
      return { ok: false, reason: `${name} is missing from the Audio Library.` };
    }
    return decodeAt(bytes, name, rate);
  }
}

/** Decode audio bytes and bring them to the project rate. WAV is read exactly; other formats and
 *  rate conversion go through the browser (docs/spec/gaps.md, "Import conversion"). */
export async function decodeAt(bytes: ArrayBuffer, name: string, rate: number): Promise<{ ok: true; audio: WavAudio } | { ok: false; reason: string }> {
  const wav = readWav(bytes, name);
  let audio: WavAudio;
  if (wav.ok) audio = wav.audio;
  else {
    try {
      const ctx = new OfflineAudioContext(1, 1, rate);
      const b = await ctx.decodeAudioData(bytes.slice(0));
      audio = { rate: b.sampleRate, frames: b.length, channels: Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c).slice()) };
    } catch {
      return { ok: false, reason: wav.reason.replace("is not a WAV file", "could not be read as audio") };
    }
  }
  if (audio.frames === 0) return { ok: false, reason: `${name} has no audio.` };
  const channels = audio.channels.slice(0, 2); // the first two channels (build prompt §13)
  if (audio.rate === rate) return { ok: true, audio: { ...audio, channels } };
  const frames = Math.round((audio.frames * rate) / audio.rate);
  const ctx = new OfflineAudioContext(channels.length, frames, rate);
  const src = ctx.createBufferSource();
  const buf = ctx.createBuffer(channels.length, audio.frames, audio.rate);
  channels.forEach((c, i) => buf.copyToChannel(c, i));
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
  const out = await ctx.startRendering();
  return { ok: true, audio: { rate, frames, channels: Array.from({ length: out.numberOfChannels }, (_, c) => out.getChannelData(c).slice()) } };
}
