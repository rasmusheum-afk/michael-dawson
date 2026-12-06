// The player AudioWorklet (docs/spec/systems/engine.md, "Live path never waits").
// Loaded from a blob URL as an ES module. It reads precomputed audio from a ring buffer in
// 128-frame blocks, never allocates or waits in process(), and counts underruns.
// Shared memory when the page is cross-origin isolated; message transfer otherwise.

const HEADER = 5; // [read, write, underruns, ended, dropped]
const RAMP_MS = 5; // click-free starts, stops and tone edges (engine rule 6)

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

const Base = globalThis.AudioWorkletProcessor ?? class {};

/** Fade the last `n` samples of out[0..have) to silence, so a short block never clicks. */
export function fadeTail(out, have, n) {
  const len = Math.min(have, n);
  for (let i = 0; i < len; i++) out[have - len + i] *= (len - 1 - i) / len;
}

class PlayerProcessor extends Base {
  constructor(options) {
    super();
    const o = options.processorOptions;
    this.rampN = Math.max(1, Math.round((RAMP_MS / 1000) * sampleRate));
    this.playing = false;
    this.primed = false;
    this.gain = 0;
    this.target = 0;
    this.toneTotal = 0;
    this.toneIndex = 0;
    // The engine module arrives through constructor options (game plan): instantiate it here,
    // synchronously, once.
    this.sine = new WebAssembly.Instance(o.module, {}).exports.md_sine;
    this.ring = new Ring(o.ringBuffer ?? new ArrayBuffer(Ring.bytes(o.capacity)), o.capacity);
    // Message-transfer mode: chunks that arrive while the ring is full wait here (in the
    // message handler, never in process()), and process() tops the ring up from them.
    this.pending = [];
    this.pendingOffset = 0;
    this.pendingLimit = o.capacity * 2;
    this.pendingSamples = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === "chunk") {
        if (this.pendingSamples + m.samples.length > this.pendingLimit) this.ring.addDropped(m.samples.length);
        else {
          this.pending.push(m);
          this.pendingSamples += m.samples.length;
          this.drain();
        }
      } else if (m.type === "play") {
        // The consumer resets the ring, then tells the producer to start feeding.
        this.ring.reset();
        this.pending.length = 0;
        this.pendingOffset = 0;
        this.pendingSamples = 0;
        this.playing = true;
        // Wait for the producer's first block before playing, so the start is not an underrun.
        this.primed = false;
        this.gain = 0;
        this.target = 1;
        this.port.postMessage({ type: "ready", gen: m.gen });
      } else if (m.type === "stop") this.target = 0;
      else if (m.type === "tone") {
        this.toneTotal = m.frames;
        this.toneIndex = 0;
      } else if (m.type === "stats") {
        this.port.postMessage({ type: "stats", underruns: this.ring.underruns, dropped: this.ring.dropped, ended: this.ring.ended, left: this.ring.available() });
      }
    };
  }

  /** Move waiting chunks into the ring, as far as they fit. Allocates nothing. */
  drain() {
    while (this.pending.length > 0) {
      const m = this.pending[0];
      const want = m.samples.length - this.pendingOffset;
      const n = this.ring.write(m.samples, this.pendingOffset);
      this.pendingSamples -= n;
      if (n < want) {
        this.pendingOffset += n;
        return;
      }
      this.pendingOffset = 0;
      this.pending.shift();
      if (m.last) this.ring.end();
    }
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const ch0 = out[0];
    if (!ch0) return true;
    if (this.toneIndex < this.toneTotal) {
      const r = this.rampN;
      for (let i = 0; i < ch0.length; i++) {
        const k = this.toneIndex;
        if (k >= this.toneTotal) {
          ch0[i] = 0;
          continue;
        }
        const env = Math.min(1, k / r, (this.toneTotal - 1 - k) / r);
        ch0[i] = 0.1 * env * this.sine(k, 440, sampleRate);
        this.toneIndex++;
      }
    } else if (this.playing) {
      if (this.pending.length > 0) this.drain();
      if (!this.primed) {
        if (this.ring.available() < ch0.length && !this.ring.ended) {
          ch0.fill(0);
          for (let c = 1; c < out.length; c++) out[c].fill(0);
          return true;
        }
        this.primed = true;
      }
      const have = this.ring.readInto(ch0);
      const step = 1 / this.rampN;
      for (let i = 0; i < have; i++) {
        if (this.gain !== this.target) {
          this.gain = this.target > this.gain ? Math.min(this.target, this.gain + step) : Math.max(this.target, this.gain - step);
        }
        ch0[i] *= this.gain;
      }
      if (have < ch0.length) {
        // Ran short (underrun or the end): fade what there is, and ramp in again on resume.
        fadeTail(ch0, have, this.rampN);
        this.gain = 0;
      }
      if (this.target === 0 && this.gain === 0) this.playing = false;
    } else {
      ch0.fill(0);
    }
    for (let c = 1; c < out.length; c++) out[c].set(ch0);
    return true;
  }
}

if (typeof registerProcessor === "function") registerProcessor("md-player", PlayerProcessor);
