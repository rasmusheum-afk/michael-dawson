/// <reference lib="webworker" />
// The disk worker (docs/spec/systems/architecture.md): writes a take to a Library file in
// small pieces as it arrives, so a whole take is never held in memory (build prompt §13).
// Phase 2 spike: the Library is a folder in the origin-private file system ("md-library");
// the workspace folder picker arrives with the Audio Library in Phase 3.
import { ChunkedWavWriter } from "@md/audio";
import { Ring } from "@md/audio/ring.js";

export type DiskRequest =
  | { readonly type: "start"; readonly name: string; readonly rate: number; readonly channels: number; readonly ringBuffer?: SharedArrayBuffer; readonly capacity?: number; readonly port?: MessagePort }
  | { readonly type: "stop" }
  | { readonly type: "read"; readonly name: string };

export type DiskReply =
  | { readonly type: "stopped"; readonly name: string; readonly frames: number; readonly bytes: number }
  | { readonly type: "file"; readonly name: string; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly type: "failed"; readonly message: string };

/** What the recorder worklet sends on the transfer-mode port. Each batch goes back once written. */
type Piece = { readonly type: "piece"; readonly samples: Float32Array<ArrayBuffer>; readonly frames: number } | { readonly type: "end" };

declare const self: DedicatedWorkerGlobalScope;
const LIBRARY = "md-library";
const POLL_MS = 20;

let handle: FileSystemSyncAccessHandle | null = null;
let writer: ChunkedWavWriter | null = null;
let ring: Ring | null = null;
let poll: ReturnType<typeof setInterval> | null = null;
let current = "";
let channelCount = 1;
let scratch = new Float32Array(0);
/** A start opens the file asynchronously; a stop that arrives meanwhile waits for it. */
let opening: Promise<void> = Promise.resolve();

async function library(): Promise<FileSystemDirectoryHandle> {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(LIBRARY, { create: true });
}

function fail(err: unknown): void {
  self.postMessage({ type: "failed", message: err instanceof Error ? err.message : String(err) } satisfies DiskReply);
}

function drainRing(): void {
  if (!ring || !writer) return;
  const ready = ring.available();
  const n = ready - (ready % channelCount);
  if (n === 0) return;
  if (scratch.length < n) scratch = new Float32Array(n);
  const got = ring.readUpTo(scratch.subarray(0, n));
  writer.append(scratch.subarray(0, got));
}

/** Close the take: write what is left, then report. Whatever was written is a valid file.
 *  Always replies, so the page never waits forever. */
function finish(): void {
  if (poll) clearInterval(poll);
  poll = null;
  if (!handle) {
    fail("Nothing was being recorded.");
    return;
  }
  try {
    drainRing();
  } catch (err) {
    fail(err);
  }
  const frames = writer?.frames ?? 0;
  handle.flush();
  const bytes = handle.getSize();
  handle.close();
  handle = null;
  writer = null;
  ring = null;
  self.postMessage({ type: "stopped", name: current, frames, bytes } satisfies DiskReply);
}

async function start(m: Extract<DiskRequest, { type: "start" }>): Promise<void> {
  const fh = await (await library()).getFileHandle(m.name, { create: true });
  handle = await fh.createSyncAccessHandle();
  handle.truncate(0);
  writer = new ChunkedWavWriter(handle, m.rate, m.channels);
  current = m.name;
  channelCount = m.channels;
  if (m.ringBuffer && m.capacity) {
    ring = new Ring(m.ringBuffer, m.capacity);
    poll = setInterval(() => {
      try {
        drainRing();
      } catch (err) {
        fail(err);
      }
    }, POLL_MS);
  } else if (m.port) {
    // Pieces and the end arrive in order on this port, so the take is finished here.
    const port = m.port;
    port.onmessage = (p: MessageEvent<Piece>) => {
      if (p.data.type === "end") {
        finish();
        return;
      }
      const { samples, frames } = p.data;
      try {
        writer?.append(samples.subarray(0, frames * channelCount));
      } catch (err) {
        fail(err);
      }
      port.postMessage({ type: "return", samples }, [samples.buffer]);
    };
  }
}

self.onmessage = async (e: MessageEvent<DiskRequest>) => {
  const m = e.data;
  try {
    if (m.type === "start") {
      opening = start(m);
      await opening;
    } else if (m.type === "stop") {
      await opening.catch(() => undefined);
      finish();
    } else if (m.type === "read") {
      const file = await (await (await library()).getFileHandle(m.name)).getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());
      self.postMessage({ type: "file", name: m.name, bytes } satisfies DiskReply, [bytes.buffer]);
    }
  } catch (err) {
    fail(err);
  }
};
