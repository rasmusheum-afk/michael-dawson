// The player AudioWorklet (docs/spec/systems/engine.md, "Live path never waits").
// Loaded from a blob URL as an ES module. It reads precomputed audio from a ring buffer in
// 128-frame blocks, never allocates or waits in process(), and counts underruns.
// Shared memory when the page is cross-origin isolated; message transfer otherwise.

const HEADER = 4; // [read, write, underruns, ended]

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
  /** Producer side. Writes as much of src as fits; returns how many samples were written. */
  write(src) {
    const n = Math.min(src.length, this.free());
    let w = this.#load(1);
    for (let i = 0; i < n; i++) {
      this.data[w] = src[i];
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

class PlayerProcessor extends Base {
  constructor(options) {
    super();
    const o = options.processorOptions;
    this.playing = false;
    this.toneLeft = 0;
    this.toneIndex = 0;
    // The engine module arrives through constructor options (game plan): instantiate it here,
    // synchronously, once.
    this.sine = new WebAssembly.Instance(o.module, {}).exports.md_sine;
    this.ring = new Ring(o.ringBuffer ?? new ArrayBuffer(Ring.bytes(o.capacity)), o.capacity);
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === "chunk") {
        this.ring.write(m.samples);
        if (m.last) this.ring.end();
      } else if (m.type === "play") this.playing = true;
      else if (m.type === "stop") this.playing = false;
      else if (m.type === "tone") {
        this.toneLeft = m.frames;
        this.toneIndex = 0;
      } else if (m.type === "stats") this.port.postMessage({ type: "stats", underruns: this.ring.underruns, ended: this.ring.ended, left: this.ring.available() });
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const ch0 = out[0];
    if (!ch0) return true;
    if (this.toneLeft > 0) {
      for (let i = 0; i < ch0.length; i++) ch0[i] = 0.1 * this.sine(this.toneIndex++, 440, sampleRate);
      this.toneLeft -= ch0.length;
    } else if (this.playing) {
      this.ring.readInto(ch0);
    } else {
      ch0.fill(0);
    }
    for (let c = 1; c < out.length; c++) out[c].set(ch0);
    return true;
  }
}

if (typeof registerProcessor === "function") registerProcessor("md-player", PlayerProcessor);
