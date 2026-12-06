// Chrome or Edge only, because direct folder access is the File System Access API (draft p. 2).
// Other browsers get a short, plain message.
export function unsupportedReason(w: { showDirectoryPicker?: unknown }): string | null {
  return typeof w.showDirectoryPicker === "function"
    ? null
    : "Michael Dawson runs in Chrome or Edge, because it saves your work straight into a folder you choose. Open this file in Chrome or Edge to continue.";
}
