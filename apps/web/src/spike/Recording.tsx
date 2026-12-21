// The Phase 2 recording spike panel (game plan, P2). Temporary: Phase 3 moves these controls
// into the Audio input panel and punch-in on the Deck (docs/spec/panels/audio-input.md).
import { useRef, useState } from "react";
import { BUILD } from "../build.ts";
import { RecorderClient, SPIKE_PUNCH_SECONDS, type InputChoice, type OpenedInput, type Take } from "./recorder-client.ts";

const ROUND_TRIP_KEY = (label: string, rate: number) => `md-round-trip:${label}:${rate}`;

function toDb(peak: number): number {
  return peak > 0 ? Math.round(20 * Math.log10(peak) * 10) / 10 : -Infinity;
}

function showDb(db: number | undefined): string {
  return db === undefined ? "–" : db === -Infinity ? "silent" : `${db} dBFS`;
}

export function Recording() {
  const rec = useRef<RecorderClient | null>(null);
  const [inputs, setInputs] = useState<{ id: string; label: string }[]>([]);
  const [chosen, setChosen] = useState<string>("");
  const [opened, setOpened] = useState<OpenedInput | null>(null);
  const [peaksDb, setPeaksDb] = useState<readonly [number, number] | null>(null);
  const [choice, setChoice] = useState<InputChoice>("1");
  const [inputCount, setInputCount] = useState(0);
  const [calibration, setCalibration] = useState<string>("not calibrated");
  const [output, setOutput] = useState<string>("");
  const [roundTrip, setRoundTrip] = useState<number>(0);
  const [recording, setRecording] = useState(false);
  const [take, setTake] = useState<Take | null>(null);
  const [message, setMessage] = useState("Arm the channel to choose an input. The browser asks for permission the first time.");

  async function arm() {
    try {
      rec.current = await RecorderClient.arm(chosen || null, {
        meter: (p) => setPeaksDb([toDb(p[0] ?? 0), toDb(p[1] ?? 0)]),
        lost: (t) => {
          setRecording(false);
          if (t) setTake(t);
          setMessage(t ? `The input was disconnected. The take so far is kept as ${t.name}.` : "The input was disconnected. Connect it again and arm the channel.");
        },
      });
      const r = rec.current;
      setOpened(r.input);
      setInputCount(r.inputCount);
      setOutput(r.output);
      if (r.inputCount < 2) setChoice("1");
      setInputs(await RecorderClient.inputs());
      const stored = localStorage.getItem(ROUND_TRIP_KEY(r.input.label, r.context.sampleRate));
      setRoundTrip(stored ? Number(stored) : 0);
      setCalibration(stored ? `${stored} samples, stored from an earlier calibration` : "not calibrated");
      setMessage(`Armed: ${r.input.label}. ${r.rateWarning ?? "Calibrate once for this interface and rate, or enter the round trip by hand."}`);
    } catch (e) {
      setMessage(`Could not open the input: ${e instanceof Error ? e.message : String(e)}. Check the browser's microphone permission and try again.`);
    }
  }

  function keepRoundTrip(v: number) {
    setRoundTrip(v);
    const r = rec.current;
    if (r) localStorage.setItem(ROUND_TRIP_KEY(r.input.label, r.context.sampleRate), String(v));
  }

  async function calibrate() {
    const r = rec.current;
    if (!r) return;
    setMessage("Calibrating: a click goes out and comes back…");
    const c = await r.calibrate(choice);
    if (c.ok) {
      keepRoundTrip(c.roundTrip);
      setCalibration(`${c.roundTrip} samples, measured on input ${choice === "2" ? 2 : 1}`);
      setMessage(`Round trip measured: ${c.roundTrip} samples (${((c.roundTrip / r.context.sampleRate) * 1000).toFixed(1)} ms). Stored for this interface and rate.`);
    } else {
      setCalibration(`failed on input ${choice === "2" ? 2 : 1}: ${c.reason}`);
      setMessage(c.reason);
    }
  }

  function record() {
    const r = rec.current;
    if (!r) return;
    const name = r.record(choice);
    setRecording(true);
    setMessage(`Recording ${name}…`);
  }

  async function stop() {
    const r = rec.current;
    if (!r?.recording) return;
    const t = await r.stop(roundTrip);
    setRecording(false);
    setTake(t);
    setMessage(t.lost > 0 ? `Saved ${t.name} to the Library, but ${t.lost} samples were lost because the disk fell behind, so the take has a gap.` : `Saved ${t.name} to the Library.`);
  }

  async function playTake() {
    const r = rec.current;
    if (!r || !take) return;
    setMessage(`Playing ${take.name}…`);
    try {
      await r.play(take.name);
      setMessage(`Played ${take.name}.`);
    } catch (e) {
      setMessage(`Could not play the take: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function downloadTake() {
    const r = rec.current;
    if (!r || !take) return;
    const url = URL.createObjectURL(new Blob([await r.read(take.name)], { type: "audio/wav" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = take.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setMessage(`${take.name} saved to your Downloads folder.`);
  }

  function diagnostics() {
    const r = rec.current;
    const report = {
      app: "Michael Dawson",
      phase: 2,
      build: BUILD,
      date: new Date().toISOString(),
      browser: navigator.userAgent,
      crossOriginIsolated: self.crossOriginIsolated,
      inputs,
      inputCount,
      output,
      recordFrom: choice,
      opened,
      projectRate: r?.context.sampleRate ?? null,
      baseLatency: r?.context.baseLatency ?? null,
      outputLatency: r?.context.outputLatency ?? null,
      roundTripSamples: roundTrip,
      calibration,
      lastTake: take,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "michael-dawson-diagnostics.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setMessage("Diagnostics saved as michael-dawson-diagnostics.json. Send it in the project thread.");
  }

  const armed = opened !== null;
  return (
    <section aria-label="Recording spike" style={{ display: "grid", gap: 12, maxWidth: 560, marginTop: 24 }}>
      <h2 style={{ margin: 0, fontSize: "calc(15px * var(--md-type, 1))", fontWeight: 600 }}>Recording spike (Phase 2)</h2>
      <label>
        Input{" "}
        <select aria-label="Input" value={chosen} onChange={(e) => setChosen(e.target.value)}>
          <option value="">Default input</option>
          {inputs.map((d) => (
            <option key={d.id} value={d.id}>{d.label}</option>
          ))}
        </select>
      </label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button onClick={() => void arm()}>Arm</button>
        <button disabled={!armed || recording} onClick={() => void calibrate()}>Calibrate</button>
        <button disabled={!armed || recording} onClick={record}>Record</button>
        <button disabled={!recording} onClick={() => void stop()}>Stop</button>
        <button disabled={!recording} onClick={() => rec.current?.simulateLostDevice()}>Simulate lost device</button>
        <button disabled={!take || recording} onClick={() => void playTake()}>Play take</button>
        <button disabled={!take || recording} onClick={() => void downloadTake()}>Download take</button>
        <button disabled={!armed} onClick={diagnostics}>Save diagnostics</button>
      </div>
      <label>
        Record from{" "}
        <select aria-label="Record from" value={choice} disabled={recording} onChange={(e) => setChoice(e.target.value as InputChoice)}>
          <option value="1">Input 1 (mono take)</option>
          <option value="2" disabled={inputCount < 2}>Input 2 (mono take)</option>
          <option value="1+2" disabled={inputCount < 2}>Inputs 1 and 2 (stereo take)</option>
        </select>
      </label>
      <label>
        Round trip (samples){" "}
        <input aria-label="Round trip in samples" type="number" min={0} step={1} value={roundTrip} onChange={(e) => keepRoundTrip(Math.max(0, Math.round(Number(e.target.value) || 0)))} style={{ width: 90 }} />
      </label>
      <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px", margin: 0 }}>
        <dt>Opened</dt>
        <dd data-testid="opened">{opened ? `${opened.channelCount ?? "?"} ch, ${opened.sampleRate ?? "?"} Hz` : "–"}</dd>
        <dt>Output</dt>
        <dd data-testid="output">{output || "–"}</dd>
        <dt>Processing</dt>
        <dd data-testid="processing">{opened ? `echo ${String(opened.echoCancellation)}, noise ${String(opened.noiseSuppression)}, gain ${String(opened.autoGainControl)}` : "–"}</dd>
        <dt>Level, input 1</dt>
        <dd data-testid="level-1">{showDb(peaksDb?.[0])}</dd>
        <dt>Level, input 2</dt>
        <dd data-testid="level-2">{inputCount < 2 ? "not open" : showDb(peaksDb?.[1])}</dd>
        <dt>Calibration</dt>
        <dd data-testid="calibration">{calibration}</dd>
        <dt>Take</dt>
        <dd data-testid="take">{take ? take.name : "–"}</dd>
        <dt>Channels</dt>
        <dd data-testid="channels">{take ? (take.channels === 1 ? "mono" : "stereo") : "–"}</dd>
        <dt>Frames</dt>
        <dd data-testid="frames">{take ? String(take.frames) : "–"}</dd>
        <dt>Placed at</dt>
        <dd data-testid="placed">{take ? `${take.placement.start} (punch ${SPIKE_PUNCH_SECONDS * (rec.current?.context.sampleRate ?? 48_000)} − round trip ${roundTrip})` : "–"}</dd>
        <dt>Fades</dt>
        <dd data-testid="fades">{take ? `${take.placement.fadeIn} / ${take.placement.fadeOut}` : "–"}</dd>
      </dl>
      <p role="status" data-testid="rec-message" style={{ margin: 0, color: "var(--md-text-dim)" }}>{message}</p>
    </section>
  );
}
