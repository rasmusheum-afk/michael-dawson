// The notes card (docs/spec/systems/recording-clips-notes.md; build prompt §13): a one-line
// usability note with the context it was written in, appended as a dated entry to
// Notes/usability.md in the workspace. No screenshot.

export interface NoteContext {
  readonly room: string;
  readonly selection: string;
  /** Open module windows, each with its settings. */
  readonly modules: readonly string[];
  /** The Guide's name for the element under the pointer. */
  readonly pointer: string;
  /** The last few history steps, newest last. */
  readonly history: readonly string[];
  readonly build: string;
  readonly engine: number;
}

function two(n: number): string {
  return String(n).padStart(2, "0");
}

/** One dated Markdown entry. `date` comes from the caller. */
export function noteEntry(text: string, c: NoteContext, date: Date): string {
  const when = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
  const lines = [
    `## ${when}`,
    "",
    text.trim(),
    "",
    `- Room: ${c.room}`,
    `- Selection: ${c.selection || "nothing"}`,
    `- Open modules: ${c.modules.length ? c.modules.join("; ") : "none"}`,
    `- Under the pointer: ${c.pointer || "nothing named"}`,
    `- Last steps: ${c.history.length ? c.history.join(" → ") : "none"}`,
    `- Build ${c.build}, engine ${c.engine}`,
    "",
  ];
  return lines.join("\n") + "\n";
}

export const NOTES_DIR = "Notes";
export const NOTES_FILE = "usability.md";
export const NOTES_HEADER = "# Usability notes\n\nWritten with ⌥⌘N in Michael Dawson. Newest last.\n\n";

/** Append an entry to Notes/usability.md under `root`, creating both if needed. */
export async function appendNote(root: FileSystemDirectoryHandle, entry: string): Promise<string> {
  const dir = await root.getDirectoryHandle(NOTES_DIR, { create: true });
  const fh = await dir.getFileHandle(NOTES_FILE, { create: true });
  const size = (await fh.getFile()).size;
  const w = await fh.createWritable({ keepExistingData: true });
  try {
    await w.seek(size);
    await w.write(size === 0 ? NOTES_HEADER + entry : entry);
    await w.close();
  } catch (err) {
    await w.abort().catch(() => undefined);
    throw err;
  }
  return `${NOTES_DIR}/${NOTES_FILE}`;
}
