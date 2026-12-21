// Errors that say what happened and what to do (owner's list for version 8, after Pro Tools'
// AAE codes): every engine and device failure is named in words, says what MD kept, and gives the
// one thing to try. A browser's own message, when there is one, comes after, never alone.

export type FailureKind =
  | "interface-unplugged"
  | "input-lost"
  | "sample-rate"
  | "storage-full"
  | "storage-refused"
  | "worker-died"
  | "audio-engine"
  | "audio-blocked";

export interface FailureDetail {
  /** The browser's own words, if any (shown after ours, in brackets). */
  readonly raw?: string;
  /** The interface or file involved, by name. */
  readonly what?: string;
  /** Sample rates, for a rate change. */
  readonly was?: number;
  readonly now?: number;
}

const tail = (d: FailureDetail) => (d.raw ? ` (The browser said: ${d.raw})` : "");

/** What happened, what MD kept, and the one thing to try. */
export function failureText(kind: FailureKind, d: FailureDetail = {}): string {
  switch (kind) {
    case "interface-unplugged":
      return `The audio output${d.what ? ` ${d.what}` : ""} went away, so playback stopped. Your project and everything recorded so far are kept. Plug the interface back in, or choose another output in your computer's sound settings, then press Space.${tail(d)}`;
    case "input-lost":
      return `The recording input${d.what ? ` ${d.what}` : ""} went away, so recording stopped. What was recorded up to that moment is kept as a take in the Library. Plug the interface back in and arm the channel again with R.${tail(d)}`;
    case "sample-rate":
      return `The audio device changed from ${d.was ?? "its rate"} Hz to ${d.now ?? "another rate"} Hz, so playback stopped. The project stays at ${d.was ?? "its own rate"} Hz and nothing in it changed. Set the device back to ${d.was ?? "the project's rate"} Hz in your computer's sound settings, then press Space.${tail(d)}`;
    case "storage-full":
      return `The disk is full, so ${d.what ?? "the file"} could not be written. Everything already saved is kept, and the project in front of you is unchanged. Free some space (empty the Library's Deleted folder or Clear cache in Settings), then save again with ⌘S.${tail(d)}`;
    case "storage-refused":
      return `The browser would not let MD write ${d.what ?? "the file"}. Everything already saved is kept, and the project in front of you is unchanged. Choose the workspace folder again from Folder on the top bar, then save with ⌘S.${tail(d)}`;
    case "worker-died":
      return `The background renderer stopped working, so renders in progress were lost. The project and its recipes are kept, and every render is made again on its own. If it keeps happening, reload the page: autosave has the latest state.${tail(d)}`;
    case "audio-engine":
      return `The audio engine stopped while playing, so playback stopped. The project is kept and nothing in it changed. Press Space to start playback again; if it stops again, reload the page.${tail(d)}`;
    case "audio-blocked":
      return `The browser has not let MD play sound yet: it waits for a click on the page before any sound may start. Nothing changed. Click anywhere in MD, then press Space.${tail(d)}`;
  }
}

/** Every failure MD names, for the test that walks them all. */
export const FAILURE_KINDS: readonly FailureKind[] = ["interface-unplugged", "input-lost", "sample-rate", "storage-full", "storage-refused", "worker-died", "audio-engine", "audio-blocked"];

/** Which failure a storage error is: a full disk or a refusal. */
export function storageFailure(err: unknown): FailureKind {
  const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : "";
  return name === "QuotaExceededError" ? "storage-full" : "storage-refused";
}

export function rawOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
