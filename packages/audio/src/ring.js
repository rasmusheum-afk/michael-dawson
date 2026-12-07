// Single-producer, single-consumer ring buffer shared by the player and recorder worklets
// (docs/spec/systems/engine.md). Works over SharedArrayBuffer (Atomics) or a plain buffer.
// Worklet modules load from blob URLs, so the app concatenates this file in front of each
// worklet's text (apps/web/src/spike/engine-client.ts) and strips their import line.

const HEADER = 5; // [read, write, underruns, ended, dropped]

/** Single-producer, single-consumer ring of mono f32 samples over any ArrayBuffer. */
export class Ring {
  /** @param {ArrayBuffer | SharedArrayBuffer} buffer  @param {number} capacity */
  constructor(buffer, capacity) {
    this.capacity = capacity;
    this.head = new Int32Array(buffer, 0, HEADER);
    this.data = new Float32Array(buffer, HEADER * 4, capacity);
    this.shared = typeof SharedArrayBuffer !== "undefined" && buffer instanceof SharedArrayBuffer;
  }
  static bytes(capacity) {
    return HEADER * 4 + capacity * 4;
  }
  #load(i) {
    return this.shared ? Atomics.load(this.head, i) : this.head[i];
  }
  #store(i, v) {
    if (this.shared) Atomics.store(this.head, i, v);
    else this.head[i] = v;
  }
  available() {
    return (this.#load(1) - this.#load(0) + this.capacity) % this.capacity;
  }
  free() {
    return this.capacity - 1 - this.available();
  }
  /** Producer side. Writes as much of src[from..] as fits; returns how many were written. */
  write(src, from = 0) {
    const n = Math.min(src.length - from, this.free());
    let w = this.#load(1);
    for (let i = 0; i < n; i++) {
      this.data[w] = src[from + i];
      w = w + 1 === this.capacity ? 0 : w + 1;
    }
    this.#store(1, w);
    return n;
  }
  end() {
    this.#store(3, 1);
  }
  get ended() {
    return this.#load(3) === 1;
  }
  get underruns() {
    return this.#load(2);
  }
  get dropped() {
    return this.#load(4);
  }
  /** Count samples the producer could not fit (they would leave a gap). */
  addDropped(n) {
    if (n > 0) this.#store(4, this.#load(4) + n);
  }
  /** Producer side for interleaved input: write `frames` frames from per-channel arrays.
   *  Returns frames written (whole frames only). Allocates nothing. */
  writeFrames(channels, frames) {
    const ch = channels.length;
    const n = Math.min(frames, Math.floor(this.free() / ch));
    let w = this.#load(1);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < ch; c++) {
        this.data[w] = channels[c][i];
        w = w + 1 === this.capacity ? 0 : w + 1;
      }
    }
    this.#store(1, w);
    return n;
  }
  /** Consumer side: read up to out.length samples without counting an underrun. */
  readUpTo(out) {
    const n = Math.min(out.length, this.available());
    let r = this.#load(0);
    for (let i = 0; i < n; i++) {
      out[i] = this.data[r];
      r = r + 1 === this.capacity ? 0 : r + 1;
    }
    this.#store(0, r);
    return n;
  }
  /** Consumer side: discard anything unread and clear the end flag, ready for a new play. */
  reset() {
    this.#store(0, this.#load(1));
    this.#store(3, 0);
  }
  /** Consumer side: fill out completely, padding with silence. Counts an underrun when the
   *  ring runs dry before the producer said it ended. */
  readInto(out) {
    const have = Math.min(out.length, this.available());
    let r = this.#load(0);
    for (let i = 0; i < have; i++) {
      out[i] = this.data[r];
      r = r + 1 === this.capacity ? 0 : r + 1;
    }
    this.#store(0, r);
    for (let i = have; i < out.length; i++) out[i] = 0;
    if (have < out.length && !this.ended) this.#store(2, this.#load(2) + 1);
    return have;
  }
}

