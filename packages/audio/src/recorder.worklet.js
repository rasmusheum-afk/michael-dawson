// The recorder AudioWorklet (build prompt §13; docs/spec/systems/recording-clips-notes.md).
// It meters the raw input, passes input frames to the disk worker, and runs the loopback
// click for calibration. Every buffer is made before the first block; process() allocates
// nothing in shared-memory mode. In message-transfer mode each full batch is handed over in
// a message (the message object itself is the one allocation, logged in docs/spec/gaps.md).
import { Ring } from "./ring.js";

const BATCH_FRAMES = 4096;
const POOL = 8; // batches in flight to the disk worker before frames count as lost
const METER_FRAMES = 2048;
const NO_INPUT = [];

const Base = globalThis.AudioWorkletProcessor ?? class {};

class RecorderProcessor extends Base {
  constructor(options) {
    super();
    const o = options.processorOptions;
    // A take records one input (a mono take) or the first two as a stereo pair; the page picks
    // which with each record message. Buffers are sized for two, so nothing is made later.
    this.source = [0];
    this.channels = 1;
    this.recording = false;
    this.ring = o.ringBuffer ? new Ring(o.ringBuffer, o.capacity) : null;
    // In shared mode the meter is a shared slot the page reads; otherwise it is posted.
    this.meter = o.meterBuffer ? new Float32Array(o.meterBuffer) : null;
    this.lists = [null, [null], [null, null]]; // channel lists by take width, made once
    this.pool = [];
    if (!this.ring) for (let i = 0; i < POOL; i++) this.pool.push(new Float32Array(BATCH_FRAMES * 2));
    this.batch = null;
    this.batchFrames = 0;
    this.disk = null; // a MessagePort to the disk worker, in message-transfer mode
    this.lost = 0; // frames there was no room for
    this.inputs = Math.max(1, o.inputs ?? 2);
    this.peaks = new Float32Array(this.inputs); // per input, made once
    this.meterCount = 0;
    this.cal = null;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === "disk-port") {
        this.disk = m.port;
        // The disk worker hands each batch back once written, so the pool never grows.
        this.disk.onmessage = (r) => {
          if (r.data.type === "return") this.pool.push(r.data.samples);
        };
      } else if (m.type === "record") {
        this.source = m.source;
        this.channels = m.source.length;
        this.recording = true;
        this.lost = 0;
        this.startFrame = -1; // the context frame of the first recorded sample, for punch-in
      } else if (m.type === "stop") {
        this.recording = false;
        this.flushBatch();
        if (this.disk) this.disk.postMessage({ type: "end" });
        this.port.postMessage({ type: "stopped", lost: this.lost, startFrame: this.startFrame });
      } else if (m.type === "calibrate") {
        // The page sends the capture buffer, so nothing is made on the audio thread.
        this.cal = { buf: m.buffer, sentAt: m.sentAt, i: 0, input: m.input ?? 0 };
      }
    };
  }

  flushBatch() {
    if (!this.disk || !this.batch || this.batchFrames === 0) return;
    const samples = this.batch;
    this.disk.postMessage({ type: "piece", samples, frames: this.batchFrames }, [samples.buffer]);
    this.batch = null;
    this.batchFrames = 0;
  }

  process(inputs, outputs) {
    const input = inputs[0] ?? NO_INPUT;
    const frames = input[0]?.length ?? 0;
    const out = outputs[0]?.[0];
    if (out) out.fill(0);

    // Meter each raw input, before any module (step 4).
    const peaks = this.peaks;
    for (let c = 0; c < input.length && c < this.inputs; c++) {
      const x = input[c];
      for (let i = 0; i < frames; i++) {
        const a = x[i] < 0 ? -x[i] : x[i];
        if (a > peaks[c]) peaks[c] = a;
      }
    }
    this.meterCount += frames || 128;
    if (this.meterCount >= METER_FRAMES) {
      if (this.meter) this.meter.set(peaks.subarray(0, this.meter.length));
      else this.port.postMessage({ type: "meter", peaks: Array.from(peaks) });
      peaks.fill(0);
      this.meterCount = 0;
    }

    // Loopback calibration (step 5): send one click and capture what comes back.
    const cal = this.cal;
    if (cal) {
      const n = out ? out.length : 128;
      for (let i = 0; i < n; i++) {
        const k = cal.i + i;
        if (out && k === cal.sentAt) out[i] = 1;
        if (k < cal.buf.length) cal.buf[k] = frames ? (input[cal.input] ?? input[0])[i] : 0;
      }
      cal.i += n;
      if (cal.i >= cal.buf.length) {
        this.port.postMessage({ type: "calibrated", recorded: cal.buf, sentAt: cal.sentAt }, [cal.buf.buffer]);
        this.cal = null;
      }
    }

    if (this.recording && frames) {
      // eslint-disable-next-line no-undef
      if (this.startFrame < 0) this.startFrame = currentFrame;
      const chans = this.lists[this.channels];
      for (let c = 0; c < this.channels; c++) chans[c] = input[this.source[c]] ?? input[0];
      if (this.ring) {
        this.lost += frames - this.ring.writeFrames(chans, frames);
      } else {
        if (!this.batch) this.batch = this.pool.pop() ?? null;
        if (!this.batch) {
          this.lost += frames; // the disk worker is behind and every batch is in flight
        } else {
          for (let i = 0; i < frames; i++) {
            for (let c = 0; c < this.channels; c++) this.batch[(this.batchFrames + i) * this.channels + c] = chans[c][i];
          }
          this.batchFrames += frames;
          if (this.batchFrames + 128 > BATCH_FRAMES) this.flushBatch();
        }
      }
    }
    return true;
  }
}

if (typeof registerProcessor === "function") registerProcessor("md-recorder", RecorderProcessor);
