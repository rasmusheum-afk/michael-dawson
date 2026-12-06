// Offline install (docs/decisions.md, "Offline installed app"): when the app is served by the
// local script, register the script's service worker, which keeps a copy of the app and
// re-serves it with the isolation headers offline. Opened as a plain file, nothing registers.
export function registerOffline(): void {
  // Only an isolated page registers: the worker exists to keep the isolation headers offline.
  if (!("serviceWorker" in navigator) || !location.protocol.startsWith("http") || !self.crossOriginIsolated) return;
  navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}
