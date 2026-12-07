// The player AudioWorklet (docs/spec/systems/engine.md, "Live path never waits").
// Loaded from a blob URL as an ES module. It reads precomputed audio from a ring buffer in
// 128-frame blocks, never allocates or waits in process(), and counts underruns.
// Shared memory when the page is cross-origin isolated; message transfer otherwise.
import { Ring } from "./ring.js";

const RAMP_MS = 5; // click-free starts, stops and tone edges (engine rule 6)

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
    // The ring holds interleaved frames: 1 channel (mono, copied to both sides) or 2.
    this.channels = o.channels ?? 1;
    this.scratch = new Float32Array(128 * this.channels);
    this.framesPlayed = 0;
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
        this.framesPlayed = 0;
        this.startFrame = -1; // the context frame of the first sample played, for punch-in
        this.port.postMessage({ type: "ready", gen: m.gen });
      } else if (m.type === "stop") this.target = 0;
      else if (m.type === "tone") {
        this.toneTotal = m.frames;
        this.toneIndex = 0;
      } else if (m.type === "stats") {
        this.port.postMessage({ type: "stats", underruns: this.ring.underruns, dropped: this.ring.dropped, ended: this.ring.ended, left: this.ring.available(), played: this.framesPlayed, startFrame: this.startFrame });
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
        if (this.ring.available() < ch0.length * this.channels && !this.ring.ended) {
          ch0.fill(0);
          for (let c = 1; c < out.length; c++) out[c].fill(0);
          return true;
        }
        this.primed = true;
      }
      const ch1 = out[1] ?? ch0;
      const k = this.channels;
      const frames = ch0.length;
      const want = this.scratch.subarray(0, frames * k);
      const got = this.ring.readInto(want);
      const have = Math.floor(got / k);
      const step = 1 / this.rampN;
      for (let i = 0; i < have; i++) {
        if (this.gain !== this.target) {
          this.gain = this.target > this.gain ? Math.min(this.target, this.gain + step) : Math.max(this.target, this.gain - step);
        }
        ch0[i] = want[i * k] * this.gain;
        if (k === 2) ch1[i] = want[i * k + 1] * this.gain;
      }
      for (let i = have; i < frames; i++) {
        ch0[i] = 0;
        if (k === 2) ch1[i] = 0;
      }
      if (have < frames) {
        // Ran short (underrun or the end): fade what there is, and ramp in again on resume.
        fadeTail(ch0, have, this.rampN);
        if (k === 2) fadeTail(ch1, have, this.rampN);
        this.gain = 0;
      }
      // eslint-disable-next-line no-undef
      if (this.startFrame < 0 && have > 0) this.startFrame = currentFrame;
      this.framesPlayed += have;
      if (k === 2) {
        for (let c = 2; c < out.length; c++) out[c].fill(0);
        if (this.target === 0 && this.gain === 0) this.playing = false;
        return true;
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
