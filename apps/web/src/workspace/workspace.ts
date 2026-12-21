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
/** Where the Library's Delete puts a file (owner's notes, 2026-12-10): out of the Library, never
 *  destroyed. Put back returns it; emptying the folder is left to the user's file browser. */
export const DELETED = "Deleted";

export interface LibraryFile {
  readonly name: string;
  readonly fingerprint: string;
  readonly bytes: number;
  /** When the file last changed on disk (ms since 1970); 0 when not known. */
  readonly modified?: number;
  /** A WAV file's length in seconds, from its header; absent for other files. Only for showing
   *  in the Library: the project's lengths come from decoding. */
  readonly seconds?: number;
}

type Known = { readonly key: string; readonly fingerprint: string; readonly seconds?: number };

/** A WAV file's length in seconds, read from its header (the fmt chunk's bytes per second and the
 *  data chunk's size); undefined for any other file or a header this cannot read. */
export function wavSeconds(bytes: ArrayBuffer): number | undefined {
  const v = new DataView(bytes);
  const n = bytes.byteLength;
  const tag = (at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
  if (n < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return undefined;
  let perSecond = 0;
  for (let at = 12; at + 8 <= n; ) {
    const id = tag(at);
    const size = v.getUint32(at + 4, true);
    if (id === "fmt " && at + 20 <= n) perSecond = v.getUint32(at + 16, true);
    if (id === "data") return perSecond > 0 ? Math.min(size, n - at - 8) / perSecond : undefined;
    at += 8 + size + (size & 1);
  }
  return undefined;
}

function entry(name: string, known: Known, file: File): LibraryFile {
  return { name, fingerprint: known.fingerprint, bytes: file.size, modified: file.lastModified, ...(known.seconds === undefined ? {} : { seconds: known.seconds }) };
}

/** Why a folder name cannot be used, or null. */
export function folderNameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return "Name the folder first.";
  if (/[\\/:*?"<>|]/.test(n)) return "A folder name cannot hold / \\ : * ? \" < > or |.";
  if (n === "." || n === ".." || n.startsWith(".")) return "A folder name cannot start with a dot.";
  if (n.length > 80) return "Keep the folder name under 80 characters.";
  return null;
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
  readonly #known = new Map<string, Known>();

  private constructor(root: FileSystemDirectoryHandle, kind: "folder" | "private") {
    this.root = root;
    this.kind = kind;
  }

  /** The fingerprint (and a WAV file's length) of the file at `path`, read again only when its
   *  size or date changed. */
  async #know(path: string, file: File): Promise<Known> {
    const key = `${file.size}:${file.lastModified}`;
    const was = this.#known.get(path);
    if (was && was.key === key) return was;
    const bytes = await file.arrayBuffer();
    const seconds = wavSeconds(bytes);
    const known: Known = { key, fingerprint: await fingerprintOf(bytes), ...(seconds === undefined ? {} : { seconds }) };
    this.#known.set(path, known);
    return known;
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

  /** Every audio file in AudioLibrary/ and its folders (the role folders aside), with its
   *  fingerprint. `name` is the path inside the library, such as "Drums/kick.wav". */
  async files(): Promise<LibraryFile[]> {
    return (await this.tree()).files;
  }

  /** The library as it is on disk: every folder (the role folders aside) and every audio file in
   *  them, with its fingerprint, size and date. Folders are paths such as "Drums/Live". */
  async tree(): Promise<{ folders: string[]; files: LibraryFile[] }> {
    const lib = await this.library();
    const folders: string[] = [];
    const out: LibraryFile[] = [];
    const walk = async (dir: FileSystemDirectoryHandle, at: string): Promise<void> => {
      for await (const [name, h] of dir as unknown as AsyncIterable<[string, FileSystemHandle]>) {
        const path = at ? `${at}/${name}` : name;
        if (h.kind === "directory") {
          if (!at && ((ROLES as readonly string[]).includes(name) || name === DELETED)) continue;
          folders.push(path);
          await walk(h as FileSystemDirectoryHandle, path);
          continue;
        }
        if (!AUDIO.test(name)) continue;
        const file = await (h as FileSystemFileHandle).getFile();
        out.push(entry(path, await this.#know(path, file), file));
      }
    };
    await walk(lib, "");
    return { folders: folders.sort((a, b) => a.localeCompare(b)), files: out.sort((a, b) => a.name.localeCompare(b.name)) };
  }

  /** The files the Library's Delete put aside, named from AudioLibrary/ ("Deleted/kick.wav"). */
  async deleted(): Promise<LibraryFile[]> {
    let dir: FileSystemDirectoryHandle;
    try {
      dir = await this.#folder(DELETED, false);
    } catch {
      return [];
    }
    const out: LibraryFile[] = [];
    for await (const [name, h] of dir as unknown as AsyncIterable<[string, FileSystemHandle]>) {
      if (h.kind !== "file" || !AUDIO.test(name)) continue;
      const path = `${DELETED}/${name}`;
      const file = await (h as FileSystemFileHandle).getFile();
      out.push(entry(path, await this.#know(path, file), file));
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Delete from the Library: the file moves into Deleted/, its bytes unchanged. */
  async trash(path: string): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
    if (path.startsWith(`${DELETED}/`)) return { ok: false, reason: `${path.slice(DELETED.length + 1)} is already in the Library's Deleted folder.` };
    await this.#folder(DELETED, true);
    return this.moveFile(path, DELETED);
  }

  /** The impulse responses in the Library's Impulses folder (Reverb's Space): every audio file
   *  in it and its folders, named from inside it ("Halls/Big.wav"), with its fingerprint. Read in
   *  `Impulses/` + the name. */
  async impulses(): Promise<LibraryFile[]> {
    return this.#role("Impulses");
  }

  /** The reference tracks in the Library's References folder (the Master EQ's tracks; build
   *  prompt §12): named from inside it, read in `References/` + the name. */
  async references(): Promise<LibraryFile[]> {
    return this.#role("References");
  }

  /** Every audio file in a role folder and its folders, named from inside it. */
  async #role(role: (typeof ROLES)[number]): Promise<LibraryFile[]> {
    const dir = await this.#folder(role, true);
    const out: LibraryFile[] = [];
    const walk = async (d: FileSystemDirectoryHandle, at: string): Promise<void> => {
      for await (const [name, h] of d as unknown as AsyncIterable<[string, FileSystemHandle]>) {
        const path = at ? `${at}/${name}` : name;
        if (h.kind === "directory") {
          await walk(h as FileSystemDirectoryHandle, path);
          continue;
        }
        if (!AUDIO.test(name)) continue;
        const file = await (h as FileSystemFileHandle).getFile();
        out.push(entry(path, await this.#know(`${role}/${path}`, file), file));
      }
    };
    await walk(dir, "");
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The folder at a library path, made when `create`. "" is AudioLibrary/ itself. */
  async #folder(path: string, create: boolean): Promise<FileSystemDirectoryHandle> {
    let d = await this.library();
    for (const part of path.split("/").filter(Boolean)) d = await d.getDirectoryHandle(part, { create });
    return d;
  }

  /** Make a folder in the library. An existing name is refused, never merged. */
  async makeFolder(parent: string, name: string): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
    const bad = folderNameProblem(name);
    if (bad) return { ok: false, reason: bad };
    if (!parent && (ROLES as readonly string[]).includes(name.trim())) return { ok: false, reason: `${name.trim()} is one of the Library's role folders.` };
    if (!parent && name.trim() === DELETED) return { ok: false, reason: "Deleted is where the Library puts deleted files: choose another name." };
    const dir = await this.#folder(parent, false);
    try {
      await dir.getDirectoryHandle(name.trim());
      return { ok: false, reason: `There is already a folder called ${name.trim()} there.` };
    } catch {
      /* free */
    }
    await dir.getDirectoryHandle(name.trim(), { create: true });
    return { ok: true, path: parent ? `${parent}/${name.trim()}` : name.trim() };
  }

  /** Move a library file into another folder of the library. Its bytes are not changed, so every
   *  project still finds it by fingerprint. A name already taken there gets a number. */
  async moveFile(path: string, folder: string): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
    const at = path.lastIndexOf("/");
    const from = at < 0 ? "" : path.slice(0, at);
    const base = path.slice(at + 1);
    if (from === folder) return { ok: true, path };
    let src: FileSystemFileHandle;
    try {
      src = await (await this.#folder(from, false)).getFileHandle(base);
    } catch {
      return { ok: false, reason: `${path} is no longer in the Audio Library.` };
    }
    const dest = await this.#folder(folder, false);
    const name = await this.#freeName(dest, base);
    const bytes = await (await src.getFile()).arrayBuffer();
    const h = await dest.getFileHandle(name, { create: true });
    const w = await h.createWritable();
    await w.write(bytes);
    await w.close();
    await (await this.#folder(from, false)).removeEntry(base);
    const to = folder ? `${folder}/${name}` : name;
    const known = this.#known.get(path);
    this.#known.delete(path);
    const f = await h.getFile();
    if (known) this.#known.set(to, { ...known, key: `${f.size}:${f.lastModified}` });
    return { ok: true, path: to };
  }

  /** Rename a folder: its files move with it (the File System Access API has no folder rename). */
  async renameFolder(path: string, name: string): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
    const at = path.lastIndexOf("/");
    const parent = at < 0 ? "" : path.slice(0, at);
    const made = await this.makeFolder(parent, name);
    if (!made.ok) return made;
    const { folders, files } = await this.tree();
    for (const f of folders.filter((x) => x.startsWith(`${path}/`))) await this.#folder(made.path + f.slice(path.length), true);
    for (const f of files.filter((x) => x.name.startsWith(`${path}/`))) {
      const rel = f.name.slice(path.length + 1);
      const sub = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
      const r = await this.moveFile(f.name, sub ? `${made.path}/${sub}` : made.path);
      if (!r.ok) return r;
    }
    await (await this.#folder(parent, false)).removeEntry(path.slice(at + 1), { recursive: true });
    return made;
  }

  /** Copy a file into AudioLibrary/ once. The same audio already there is reused, not copied. */
  async import(file: File, folder = ""): Promise<Imported> {
    if (!AUDIO.test(file.name)) return { ok: false, reason: `${file.name} is not an audio file this version reads.` };
    const bytes = await file.arrayBuffer();
    const fingerprint = await fingerprintOf(bytes);
    const same = (await this.files()).find((f) => f.fingerprint === fingerprint);
    if (same) return { ok: true, file: same, reused: true };
    const dir = await this.#folder(folder, true);
    const base = await this.#freeName(dir, file.name);
    const h = await dir.getFileHandle(base, { create: true });
    const w = await h.createWritable();
    await w.write(bytes);
    await w.close();
    const f = await h.getFile();
    const name = folder ? `${folder}/${base}` : base;
    const seconds = wavSeconds(bytes);
    const known: Known = { key: `${f.size}:${f.lastModified}`, fingerprint, ...(seconds === undefined ? {} : { seconds }) };
    this.#known.set(name, known);
    return { ok: true, file: entry(name, known, f), reused: false };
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

  /** Find a library file by fingerprint (it may have been renamed: relink). A file deleted from
   *  the Library while another project still plays it is found in Deleted/, so nothing goes
   *  missing. */
  async byFingerprint(fingerprint: string): Promise<LibraryFile | null> {
    return (await this.files()).find((f) => f.fingerprint === fingerprint) ?? (await this.deleted()).find((f) => f.fingerprint === fingerprint) ?? null;
  }

  /** A library file's bytes as a File, or null when it is not there (the handoff bundle). */
  async read(name: string): Promise<File | null> {
    try {
      const at = name.lastIndexOf("/");
      const dir = await this.#folder(at < 0 ? "" : name.slice(0, at), false);
      return await (await dir.getFileHandle(name.slice(at + 1))).getFile();
    } catch {
      return null;
    }
  }

  /** Read and decode a library file at the project rate. */
  async decode(name: string, rate: number): Promise<{ ok: true; audio: WavAudio } | { ok: false; reason: string }> {
    let bytes: ArrayBuffer;
    try {
      const at = name.lastIndexOf("/");
      const dir = await this.#folder(at < 0 ? "" : name.slice(0, at), false);
      bytes = await (await (await dir.getFileHandle(name.slice(at + 1))).getFile()).arrayBuffer();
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
