// Page side of recording (build prompt §13; docs/panels/audio-input.md). Phase 2 spike.
import { measureRoundTrip, Ring } from "@md/audio";
import { placeTake, takeName, type TakePlacement } from "@md/project";
import DiskWorker from "../workers/disk.worker.ts?worker&inline";
import type { DiskReply, DiskRequest } from "../workers/disk.worker.ts";
import { EngineClient } from "./engine-client.ts";

export interface OpenedInput {
  readonly label: string;
  readonly channelCount: number | null;
  readonly sampleRate: number | null;
  readonly echoCancellation: boolean | null;
  readonly noiseSuppression: boolean | null;
  readonly autoGainControl: boolean | null;
}

export interface Take {
  readonly name: string;
  readonly frames: number;
  readonly bytes: number;
  readonly placement: TakePlacement;
  readonly interrupted: boolean;
  /** Frames the recorder had no room for. Non-zero means the take has a gap. */
  readonly lost: number;
  /** 1 for a mono take from one input, 2 for a stereo take from inputs 1 and 2. */
  readonly channels: number;
  /** The context frame of the take's first sample, for placing a punch-in. */
  readonly startFrame: number;
}

export { inputChoices, MAX_INPUTS, sourcesOf, type InputChoice } from "./inputs.ts";
import { MAX_INPUTS, sourcesOf, type InputChoice } from "./inputs.ts";

export interface RecorderEvents {
  /** Peak of each opened input since the last call. */
  meter(peaks: readonly number[]): void;
  lost(take: Take | null): void;
}

const RING_SECONDS = 2;
const METER_POLL_MS = 50;
/** Phase 2 spike: takes are punched in at bar 2, beat 1 = 2.0 s. The Deck supplies this from Phase 3. */
export const SPIKE_PUNCH_SECONDS = 2;

export class RecorderClient {
  readonly context: AudioContext;
  readonly input: OpenedInput;
  readonly rateWarning: string | null;
  readonly #track: MediaStreamTrack;
  readonly #node: AudioWorkletNode;
  /** How many inputs the browser opened from the interface. */
  readonly inputCount: number;
  readonly #ringBuffer: SharedArrayBuffer | undefined;
  readonly #capacity: number;
  readonly #disk = new DiskWorker();
  #recording: string | null = null;
  #takeCount = 0;
  #takeChannels = 1;
  #meterPoll: ReturnType<typeof setInterval> | null = null;

  private constructor(context: AudioContext, track: MediaStreamTrack, node: AudioWorkletNode, channels: number, ringBuffer: SharedArrayBuffer | undefined, capacity: number, meterBuffer: SharedArrayBuffer | undefined, events: RecorderEvents) {
    this.context = context;
    this.#track = track;
    this.#node = node;
    this.inputCount = channels;
    this.#ringBuffer = ringBuffer;
    this.#capacity = capacity;
    const s = track.getSettings();
    this.input = {
      label: track.label,
      channelCount: s.channelCount ?? null,
      sampleRate: s.sampleRate ?? null,
      echoCancellation: typeof s.echoCancellation === "boolean" ? s.echoCancellation : null,
      noiseSuppression: s.noiseSuppression ?? null,
      autoGainControl: s.autoGainControl ?? null,
    };
    this.rateWarning =
      s.sampleRate && s.sampleRate !== context.sampleRate
        ? `The interface runs at ${s.sampleRate / 1000} kHz and the project at ${context.sampleRate / 1000} kHz. Takes are converted once to the project rate.`
        : null;
    node.port.addEventListener("message", (e: MessageEvent<{ type: string; peaks?: readonly number[] }>) => {
      if (e.data.type === "meter" && e.data.peaks) events.meter([...e.data.peaks]);
    });
    node.port.start();
    // In shared mode the worklet leaves the peak in a shared slot instead of posting it.
    if (meterBuffer) {
      const slot = new Float32Array(meterBuffer);
      this.#meterPoll = setInterval(() => events.meter(Array.from(slot)), METER_POLL_MS);
    }
    // An unplugged device or lost permission ends the track: stop and keep what is written (step 8).
    track.addEventListener("ended", () => {
      void (async () => events.lost(this.#recording ? await this.stop(0, true) : null))();
    });
  }

  /** Step 1–2: ask for input with the speech processing switched off, and read back what opened. */
  static async arm(deviceId: string | null, events: RecorderEvents, rate = 48_000): Promise<RecorderClient> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        // Ask for every input the interface has; the browser opens what it can.
        channelCount: { ideal: MAX_INPUTS },
      },
    });
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error("The browser gave no audio input. Check that the interface is connected.");
    const context = new AudioContext({ sampleRate: rate });
    // The calibration click must leave through the same interface the input comes from, not the
    // computer's default output: pick the output in the input's device group when there is one.
    const output = await RecorderClient.#matchOutput(context, track);
    await context.resume();
    await context.audioWorklet.addModule(EngineClient.workletUrl("recorder"));
    const opened = track.getSettings().channelCount ?? 1;
    // Every opened input (owner's request, 2026-12-07; the build prompt said the first two).
    const channels = Math.max(1, Math.min(opened, MAX_INPUTS));
    const capacity = RING_SECONDS * rate * 2; // room for a stereo take; a mono take uses it too
    const ringBuffer = self.crossOriginIsolated ? new SharedArrayBuffer(Ring.bytes(capacity)) : undefined;
    const meterBuffer = self.crossOriginIsolated ? new SharedArrayBuffer(4 * channels) : undefined;
    const node = new AudioWorkletNode(context, "md-recorder", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: channels,
      channelCountMode: "explicit",
      processorOptions: { ringBuffer, capacity, meterBuffer, inputs: channels },
    });
    context.createMediaStreamSource(stream).connect(node);
    node.connect(context.destination);
    const client = new RecorderClient(context, track, node, channels, ringBuffer, capacity, meterBuffer, events);
    client.output = output;
    return client;
  }

  /** The output the app plays and clicks through: the interface's own, or the system default. */
  output = "the system default output";

  static async #matchOutput(context: AudioContext, track: MediaStreamTrack): Promise<string> {
    const group = track.getSettings().groupId;
    const setSinkId = (context as AudioContext & { setSinkId?: (id: string) => Promise<void> }).setSinkId;
    if (!group || !setSinkId) return "the system default output";
    const match = (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === "audiooutput" && d.groupId === group && d.deviceId !== "default");
    if (!match) return "the system default output";
    try {
      await setSinkId.call(context, match.deviceId);
      return match.label || "the interface's output";
    } catch {
      return "the system default output";
    }
  }

  static async inputs(): Promise<{ id: string; label: string }[]> {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === "audioinput").map((d) => ({ id: d.deviceId, label: d.label || "Unnamed input" }));
  }

  #await<T extends { type: string }>(target: { addEventListener: MessagePort["addEventListener"]; removeEventListener: MessagePort["removeEventListener"] } | Worker, type: string): Promise<T> {
    return new Promise((resolve) => {
      const on = (e: Event) => {
        const d = (e as MessageEvent<T>).data;
        if (d.type !== type && d.type !== "failed") return;
        target.removeEventListener("message", on);
        resolve(d);
      };
      target.addEventListener("message", on);
    });
  }

  /** Step 5: send a click through the interface and measure how late it comes back. */
  async calibrate(choice: InputChoice = "1"): Promise<{ ok: true; roundTrip: number } | { ok: false; reason: string }> {
    const frames = this.context.sampleRate; // listen for one second
    const sentAt = Math.round(this.context.sampleRate / 10);
    const reply = this.#await<{ type: string; recorded: Float32Array; sentAt: number }>(this.#node.port, "calibrated");
    const buffer = new Float32Array(frames); // made here, so the audio thread makes nothing
    // Listen on the input the take records from (the first of a pair): the cable goes there.
    const input = sourcesOf(choice)?.[0] ?? 0;
    this.#node.port.postMessage({ type: "calibrate", buffer, sentAt, input }, [buffer.buffer]);
    const r = await reply;
    return measureRoundTrip(r.sentAt, r.recorded);
  }

  get recording(): boolean {
    return this.#recording !== null;
  }

  /** Step 7: write the input to a Library file in small pieces. */
  record(choice: InputChoice = "1", name = `${takeName(this.#takeCount + 1, 2, 1)}.wav`): string {
    const source = sourcesOf(choice);
    if (!source) throw new Error(`"${choice}" is not an input or a pair of inputs.`);
    if (source.some((i) => i >= this.inputCount)) throw new Error(`Input ${source[source.length - 1]! + 1} is not open: the browser opened ${this.inputCount} input${this.inputCount === 1 ? "" : "s"} from this interface.`);
    this.#takeCount++;
    this.#takeChannels = source.length;
    const msg: DiskRequest = { type: "start", name, rate: this.context.sampleRate, channels: source.length };
    if (this.#ringBuffer) {
      this.#disk.postMessage({ ...msg, ringBuffer: this.#ringBuffer, capacity: this.#capacity } satisfies DiskRequest);
    } else {
      const mc = new MessageChannel();
      this.#node.port.postMessage({ type: "disk-port", port: mc.port1 }, [mc.port1]);
      this.#disk.postMessage({ ...msg, port: mc.port2 } satisfies DiskRequest, [mc.port2]);
    }
    this.#node.port.postMessage({ type: "record", source });
    this.#recording = name;
    return name;
  }

  async stop(roundTrip: number, interrupted = false): Promise<Take> {
    const name = this.#recording;
    if (!name) throw new Error("Nothing is recording.");
    const done = this.#await<DiskReply>(this.#disk, "stopped");
    const stopped = this.#await<{ type: string; lost?: number; startFrame?: number }>(this.#node.port, "stopped");
    this.#node.port.postMessage({ type: "stop" });
    const st = await stopped;
    const lost = st.lost ?? 0;
    if (this.#ringBuffer) this.#disk.postMessage({ type: "stop" } satisfies DiskRequest);
    const r = await done;
    this.#recording = null;
    if (r.type !== "stopped") throw new Error(r.type === "failed" ? r.message : "The disk worker gave an unexpected reply.");
    const punch = SPIKE_PUNCH_SECONDS * this.context.sampleRate;
    return { name, frames: r.frames, bytes: r.bytes, placement: placeTake(punch, r.frames, roundTrip, this.context.sampleRate), interrupted, lost, channels: this.#takeChannels, startFrame: st.startFrame ?? -1 };
  }

  /** Read a take back from the Library, as written. */
  async read(name: string): Promise<Uint8Array<ArrayBuffer>> {
    const reply = this.#await<DiskReply>(this.#disk, "file");
    this.#disk.postMessage({ type: "read", name } satisfies DiskRequest);
    const r = await reply;
    if (r.type !== "file") throw new Error(r.type === "failed" ? r.message : "The disk worker gave an unexpected reply.");
    return r.bytes;
  }

  /** Play a take once from the start, so it can be heard (spike only; the Deck plays clips later). */
  async play(name: string): Promise<void> {
    const audio = await this.context.decodeAudioData((await this.read(name)).buffer);
    const src = this.context.createBufferSource();
    src.buffer = audio;
    src.connect(this.context.destination);
    await new Promise<void>((resolve) => {
      src.onended = () => resolve();
      src.start();
    });
  }

  /** Close the input: its track, its worklet and its context (a project at another rate opens
   *  it again at that rate). Nothing may be recording. */
  close(): void {
    if (this.#meterPoll) clearInterval(this.#meterPoll);
    this.#meterPoll = null;
    this.#track.stop();
    this.#node.disconnect();
    this.#disk.terminate();
    void this.context.close().catch(() => undefined);
  }

  /** For the spike's lost-device test: behave as if the interface was unplugged. */
  simulateLostDevice(): void {
    this.#track.dispatchEvent(new Event("ended"));
  }
}
