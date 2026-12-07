// Projects/ in the workspace (docs/spec/systems/project.md; draft pp. 2–3, 11; build prompt §6):
// Projects/<name>/<name> — vN.json, .autosave.json and .history.json. A saved version is never
// overwritten except by ⌘S on the version that is open; a new version always gets a new file.
// A project not yet named autosaves to Projects/.untitled.autosave.json.
import { versionOf } from "@md/project";
import type { Workspace } from "./workspace.ts";

export const AUTOSAVE = ".autosave.json";
export const HISTORY = ".history.json";
export const UNTITLED_AUTOSAVE = ".untitled.autosave.json";

export interface VersionInfo {
  readonly number: number;
  readonly file: string;
  readonly modified: number;
}

export interface ProjectInfo {
  readonly name: string;
  readonly versions: readonly VersionInfo[];
  readonly edited: number;
  readonly autosave: number | null;
}

async function entries(dir: FileSystemDirectoryHandle): Promise<[string, FileSystemHandle][]> {
  const out: [string, FileSystemHandle][] = [];
  for await (const e of dir as unknown as AsyncIterable<[string, FileSystemHandle]>) out.push(e);
  return out;
}

async function readText(dir: FileSystemDirectoryHandle, name: string): Promise<{ text: string; modified: number } | null> {
  try {
    const f = await (await dir.getFileHandle(name)).getFile();
    return { text: await f.text(), modified: f.lastModified };
  } catch {
    return null;
  }
}

async function writeText(dir: FileSystemDirectoryHandle, name: string, text: string): Promise<void> {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(text);
  await w.close();
}

async function exists(dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch {
    return false;
  }
}

export class ProjectStore {
  readonly workspace: Workspace;

  constructor(w: Workspace) {
    this.workspace = w;
  }

  async #folder(name: string, create = true): Promise<FileSystemDirectoryHandle | null> {
    try {
      return await (await this.workspace.projects()).getDirectoryHandle(name, { create });
    } catch {
      return null;
    }
  }

  async list(): Promise<ProjectInfo[]> {
    const out: ProjectInfo[] = [];
    for (const [name, h] of await entries(await this.workspace.projects())) {
      if (h.kind !== "directory" || name.startsWith(".")) continue;
      const info = await this.info(name);
      if (info && info.versions.length + (info.autosave ? 1 : 0) > 0) out.push(info);
    }
    return out.sort((a, b) => b.edited - a.edited);
  }

  async info(name: string): Promise<ProjectInfo | null> {
    const dir = await this.#folder(name, false);
    if (!dir) return null;
    const versions: VersionInfo[] = [];
    let autosave: number | null = null;
    for (const [file, h] of await entries(dir)) {
      if (h.kind !== "file") continue;
      const modified = (await (h as FileSystemFileHandle).getFile()).lastModified;
      if (file === AUTOSAVE) autosave = modified;
      const n = versionOf(name, file);
      if (n !== null) versions.push({ number: n, file, modified });
    }
    versions.sort((a, b) => a.number - b.number);
    const edited = Math.max(autosave ?? 0, ...versions.map((v) => v.modified));
    return { name, versions, edited, autosave };
  }

  async read(name: string, file: string): Promise<string | null> {
    const dir = await this.#folder(name, false);
    return dir ? ((await readText(dir, file))?.text ?? null) : null;
  }

  /** Write a new version file. Refuses, and writes nothing, if that file already exists. */
  async writeNewVersion(name: string, file: string, text: string): Promise<string | null> {
    const dir = (await this.#folder(name))!;
    if (await exists(dir, file)) return `${file} already exists, and a saved version is never overwritten.`;
    await writeText(dir, file, text);
    return null;
  }

  /** ⌘S: update the version that is open. */
  async updateVersion(name: string, file: string, text: string): Promise<void> {
    await writeText((await this.#folder(name))!, file, text);
  }

  async writeHistory(name: string, text: string): Promise<void> {
    await writeText((await this.#folder(name))!, HISTORY, text);
  }

  async readHistory(name: string): Promise<string | null> {
    return this.read(name, HISTORY);
  }

  async writeAutosave(name: string | null, text: string): Promise<void> {
    if (name === null) return writeText(await this.workspace.projects(), UNTITLED_AUTOSAVE, text);
    await writeText((await this.#folder(name))!, AUTOSAVE, text);
  }

  async readAutosave(name: string | null): Promise<{ text: string; modified: number } | null> {
    if (name === null) return readText(await this.workspace.projects(), UNTITLED_AUTOSAVE);
    const dir = await this.#folder(name, false);
    return dir ? readText(dir, AUTOSAVE) : null;
  }

  async deleteAutosave(name: string | null): Promise<void> {
    try {
      if (name === null) await (await this.workspace.projects()).removeEntry(UNTITLED_AUTOSAVE);
      else await (await this.#folder(name, false))?.removeEntry(AUTOSAVE);
    } catch {
      // Already gone.
    }
  }
}
