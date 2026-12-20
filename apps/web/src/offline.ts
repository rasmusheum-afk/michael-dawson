// Offline install (docs/decisions.md, "Offline installed app"): when the app is served by the
// local script, register the script's service worker, which keeps a copy of the app and
// re-serves it with the isolation headers offline. Opened as a plain file, nothing registers.
export function registerOffline(): void {
  // Only an isolated page registers: the worker exists to keep the isolation headers offline.
  if (!("serviceWorker" in navigator) || !location.protocol.startsWith("http") || !self.crossOriginIsolated) return;
  navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}

/** Whether this page is the copy the service worker kept because the local script is not
 *  running: the worker marks such a page with Server-Timing "md-offline". No request is made. */
export function servedOffline(): boolean {
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  return !!nav?.serverTiming?.some((x) => x.name === "md-offline");
}
