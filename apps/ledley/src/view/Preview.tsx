// A stem, heard before it is written: summed exactly as Export would, but kept on the page.
import { useEffect, useState } from "react";
import { FLAT, type Stem } from "@md/ledley";
import { PEAK } from "../work/jobs.ts";
import { sound, Playhead, usePlaying, useCanvas, useStore } from "./kit.tsx";

const clock = (sec: number) => `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, "0")}`;

export function Preview({ stems }: { stems: readonly Stem[] }) {
  const st = useStore();
  const [key, setKey] = useState("");
  const stem = stems.find((x) => x.key === key) ?? stems[0]!;
  const heard = st.previews.find((p) => p.key === stem.key) ?? null;
  const old = !!heard && st.isOldPreview(heard, stem);
  const playing = usePlaying();
  const rate = st.s.rate;
  const [per, setPer] = useState(1);
  const ref = useCanvas((g, w, h, c) => {
    if (!heard) return;
    const p = heard.buffer.length / w;
    if (p !== per) setPer(p);
    g.fillStyle = c("gold");
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = Math.floor((x * p) / PEAK); i < ((x + 1) * p) / PEAK && i < heard.peaks.length; i++) v = Math.max(v, heard.peaks[i]!);
      if (v > 0.0005) g.fillRect(x, h / 2 - Math.max(0.5, (v * h) / 2), 1, Math.max(1, v * h));
    }
  }, [heard, per]);
  const play = (from = sound.now()) => {
    if (!heard) return;
    sound.loop = null;
    sound.play({ backing: { buffer: heard.buffer, at: 0 }, mix: { backing: FLAT, lead: FLAT } }, from, heard.buffer.length, rate);
  };
  const press = () => {
    if (sound.playing) sound.stop();
    else if (heard) play();
    else void st.preview(stem);
  };
  useEffect(() => {
    addEventListener("kl-play", press);
    return () => removeEventListener("kl-play", press);
  });
  // Another stem, or a new take of this one: it goes on from the same place.
  useEffect(() => {
    if (sound.playing) heard ? play() : sound.stop();
  }, [heard]);
  useEffect(() => () => sound.stop(), []);
  return (
    <section className="preview" aria-label="Preview" data-guide="preview">
      <div className="row">
        <h2>Preview</h2>
        {stems.length > 1 && <select aria-label="Stem to hear" data-guide="preview-stem" value={stem.key} onChange={(e) => setKey(e.target.value)}>{stems.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select>}
        <button type="button" className="btn" data-guide="preview-play" aria-pressed={playing} disabled={!heard} onClick={press}>{playing ? "Stop" : "Play"} <kbd>Space</kbd></button>
        {(!heard || old) && <button type="button" className="btn primary" data-guide="preview-make" disabled={!!st.task} onClick={() => void st.preview(stem)}>{old ? "Make it again" : "Make preview"}</button>}
        {heard && <span className="n" data-testid="previewed" data-guide="preview-numbers">{heard.files} {heard.files === 1 ? "file" : "files"}, {heard.lufs.toFixed(1)} LUFS, {heard.peak.toFixed(1)} dBTP{heard.limited > 0.05 ? `, limited by ${heard.limited.toFixed(1)} dB` : ""}, {clock(heard.buffer.duration)}</span>}
        {old && <span className="stale" data-guide="preview-make">Out of date: something changed since</span>}
      </div>
      {heard ? (
        <div className={`preview-wave${old ? " hatched" : ""}`} data-guide="preview-wave">
          <canvas ref={ref} role="slider" tabIndex={0} aria-label="Place in the preview" aria-valuemin={0} aria-valuemax={Math.round(heard.buffer.duration)} aria-valuenow={Math.round(sound.at / rate)} aria-valuetext={clock(sound.at / rate)}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              sound.seek(e.nativeEvent.offsetX * per);
            }}
            onPointerMove={(e) => e.buttons && !sound.playing && sound.seek(e.nativeEvent.offsetX * per)}
            onKeyDown={(e) => {
              const d = { ArrowLeft: -5, ArrowRight: 5, Home: -1e6, End: 1e6 }[e.key];
              if (!d) return;
              e.preventDefault();
              sound.seek(Math.min(heard.buffer.length - rate, Math.max(0, sound.now() + d * rate)));
            }} />
          <Playhead t={{ from: 0, per }} />
        </div>
      ) : <p>Hear {stems.length > 1 ? "any of these stems" : "this stem"} before it is written. What it needs is rendered first and kept, so Export goes on from there.</p>}
    </section>
  );
}
