// The lead window: one category as a single channel on the timeline. Marks divide the song; in the
// stretch under the playhead ↑ and ↓ go through the tier 1 takes, ⌥↑ and ⌥↓ through the others,
// tier 2 first. The stretches together are the lead composite.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addMark, compOf, moveMark, removeMark, setTake, songLength, takesFor, type Category } from "@md/ledley";
import { PEAK } from "../work/jobs.ts";
import { drawGrid, hue, placeName, Playhead, Ruler, sound, typing, useCanvas, usePlaying, useStore, useTime, Window } from "./kit.tsx";

type Loaded = { readonly from: number; readonly x: Float32Array<ArrayBuffer>; readonly peaks: Float32Array<ArrayBuffer>; readonly rendered: boolean };

export function Lead({ c }: { c: Category }) {
  const st = useStore();
  const s = st.s;
  const song = s.songs.find((x) => x.id === c.song)!;
  const end = songLength(s, c.song);
  const { t, bind, listen, fit } = useTime(end, c.id);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, Loaded>>(new Map());
  const [loop, setLoop] = useState(false);
  const [, tick] = useState(0);
  const playing = usePlaying();
  const set = s.categories[c.id];
  const pieces = useMemo(() => compOf(c, set, end), [c, set, end]);
  const live = useRef({ pieces, loop, loaded });
  live.current = { pieces, loop, loaded };
  const names = useMemo(() => new Map(s.files.map((f) => [f.id, f.name])), [s.files]);
  const plan = st.plan(c);
  const firsts = useMemo(() => new Map(plan.files.map((f) => [f.id, f.first])), [plan]);
  const best = takesFor(c, false);
  const missing = best.filter((id) => !st.renders.has(firsts.get(id)!)).length;
  const here = pieces.find((p) => sound.now() >= p.from && sound.now() < p.to) ?? pieces[pieces.length - 1]!;

  // Every take in use, read once; the ones longest unused go when there are many.
  const loading = useRef(new Set<string>());
  const load = useCallback(async (ids: readonly string[]) => {
    for (const id of new Set(ids)) {
      const key = st.renders.has(firsts.get(id)!) ? firsts.get(id)! : `raw ${id}`;
      const had = live.current.loaded.get(id);
      if (loading.current.has(key) || (had && had.rendered === !key.startsWith("raw"))) continue;
      loading.current.add(key);
      try {
        const r = await st.listen(c, id);
        setLoaded((m) => {
          const n = new Map(m);
          n.delete(id);
          n.set(id, r);
          const use = new Set(live.current.pieces.map((p) => p.file));
          for (const k of n.keys()) if (n.size > 10 && !use.has(k) && k !== id) n.delete(k);
          return n;
        });
      } catch (e) {
        st.say(`${names.get(id)}: ${e instanceof Error ? e.message : e}`, true);
      }
      loading.current.delete(key);
    }
  }, [c, firsts, names]);
  const version = st.renders.size;
  useEffect(() => void load(pieces.map((p) => p.file)), [pieces, load, version]);
  const heard = useMemo(() => pieces.flatMap((p) => {
    const l = loaded.get(p.file);
    return l ? [{ x: l.x, from: l.from, start: p.from, end: p.to }] : [];
  }), [pieces, loaded]);
  useEffect(() => sound.change(heard), [heard]);
  useEffect(() => () => sound.stop(), []);
  // The stretch under the playhead changes as it plays; loop goes back to its start.
  useEffect(() => {
    let was = -1;
    let id = 0;
    const look = () => {
      const now = sound.now();
      const { pieces, loop } = live.current;
      const i = pieces.findIndex((p) => now >= p.from && now < p.to);
      if (sound.playing && loop && was >= 0 && i !== was && pieces[was]) sound.seek(pieces[was]!.from);
      else if (i !== was) {
        was = i;
        tick((n) => n + 1);
      }
      if (sound.playing) id = requestAnimationFrame(look);
    };
    look();
    const off = sound.subscribe(() => {
      was = -1;
      cancelAnimationFrame(id);
      look();
    });
    return () => {
      off();
      cancelAnimationFrame(id);
    };
  }, []);

  const play = () => (sound.playing ? sound.stop() : sound.play({ heard }, sound.at, end, s.rate));
  const swap = (d: number, others: boolean) => {
    const list = takesFor(c, others);
    if (!list.length) return st.say(others ? "There are no other tiers in this category." : "There are no tier 1 takes.", true);
    const i = list.indexOf(here.file);
    const id = i < 0 ? list[0]! : list[(i + d + list.length) % list.length]!;
    if (id === here.file) return st.say("It is the only take in tier 1. Option and the arrows go through the other tiers.", true);
    st.edit(setTake(s, c.id, here.from, id, "Swap take"));
    // The next one along is read ahead, so that stepping through takes does not wait.
    void load([id, list[(list.indexOf(id) + d + list.length) % list.length]!]);
  };
  useEffect(() => {
    const f = () => play();
    const k = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey) return;
      const at = sound.now();
      const side = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      // The ruler moves the playhead by itself, from beat to beat.
      if (side && !e.altKey && (e.target as HTMLElement).getAttribute?.("role") === "slider") return;
      const nearest = () => pieces.slice(1).map((p) => p.from).sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0];
      if (e.key === "ArrowUp" || e.key === "ArrowDown") swap(e.key === "ArrowDown" ? 1 : -1, e.altKey);
      else if (e.code === "KeyM") st.edit(addMark(s, c.id, at));
      else if (e.code === "KeyL") setLoop(!loop);
      else if (e.key === "Delete" || e.key === "Backspace") {
        const near = nearest();
        if (near === undefined) st.say("There are no marks yet. M sets one at the playhead.", true);
        else st.edit(removeMark(s, c.id, near));
      } else if (side && e.altKey) {
        const near = nearest();
        if (near === undefined) st.say("There are no marks yet. M sets one at the playhead.", true);
        else st.edit(moveMark(s, c.id, near, near + (side * s.rate) / 100), "mark");
      } else if (side) {
        const m = pieces.map((p) => p.from);
        const to = e.key === "ArrowRight" ? m.find((x) => x > at + 10) : [...m].reverse().find((x) => x < at - s.rate / 4);
        if (to !== undefined) sound.seek(to);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    addEventListener("kl-play", f);
    addEventListener("keydown", k, true);
    return () => {
      removeEventListener("kl-play", f);
      removeEventListener("keydown", k, true);
    };
  });

  const [mark, setMark] = useState<{ readonly from: number; readonly to: number } | null>(null);
  const marks = pieces.slice(1).map((p) => (mark?.from === p.from ? mark.to : p.from));
  const ref = useCanvas((g, w, h, col) => {
    const colour = col(`hue-${c.part.hue}`);
    const notes = 46;
    drawGrid(g, song, t, w, h, col);
    // The part's notes above the sound, to see where phrases begin.
    const keys = c.part.notes.map((n) => n.key);
    const [lo, hi] = [Math.min(...keys), Math.max(...keys)];
    const k = (notes - 10) / Math.max(6, hi - lo + 1);
    g.fillStyle = col("text-3");
    for (const n of c.part.notes) {
      const x = (n.start - t.from) / t.per;
      if (x < w && x + n.length / t.per > 0) g.fillRect(x, 5 + (hi - n.key) * k, Math.max(2, n.length / t.per - 1), Math.max(2, k - 0.5));
    }
    const mid = notes + (h - notes) / 2 + 8;
    const amp = (h - notes) / 2 - 16;
    pieces.forEach((p, i) => {
      const [a, b] = [i ? marks[i - 1]! : 0, marks[i] ?? end];
      const [x0, x1] = [(a - t.from) / t.per, (b - t.from) / t.per];
      if (x1 < 0 || x0 > w) return;
      const on = p.from === here.from;
      const f = c.files.find((x) => x.id === p.file)!;
      g.globalAlpha = on ? 0.24 : 0.12;
      g.fillStyle = colour;
      g.beginPath();
      g.roundRect(x0 + 1, notes, x1 - x0 - 2, h - notes - 6, 7);
      g.fill();
      if (on) {
        g.globalAlpha = 1;
        g.strokeStyle = colour;
        g.lineWidth = 1.5;
        g.stroke();
      }
      const l = loaded.get(p.file);
      g.globalAlpha = 1;
      if (l) {
        g.beginPath();
        for (let x = Math.max(0, Math.ceil(x0) + 2); x < Math.min(w, x1 - 2); x++) {
          const q = (t.from + x * t.per - l.from) / PEAK;
          let v = 0;
          for (let j = Math.max(0, Math.floor(q)); j <= q + t.per / PEAK && j < l.peaks.length; j++) v = Math.max(v, l.peaks[j]!);
          const y = Math.max(0.5, Math.min(1, v * 2) * amp);
          g.rect(x, mid - y, 1, 2 * y);
        }
        g.fill();
      }
      g.save();
      g.beginPath();
      g.rect(Math.max(0, x0 + 4), notes, Math.max(0, x1 - Math.max(0, x0 + 4) - 4), 22);
      g.clip();
      g.fillStyle = col("text");
      g.font = "600 11px Manrope, sans-serif";
      g.textBaseline = "middle";
      g.fillText(`${f.tier} · ${names.get(p.file)}${l ? "" : " (reading)"}`, Math.max(4, x0 + 9), notes + 13);
      g.restore();
    });
    for (const m of marks) {
      const x = Math.round((m - t.from) / t.per);
      g.fillStyle = col("gold");
      g.fillRect(x - 1, 0, 2, h);
      g.beginPath();
      g.moveTo(x - 6, 0);
      g.lineTo(x + 6, 0);
      g.lineTo(x, 9);
      g.fill();
    }
  }, [song, c, t, pieces, loaded, here.from, here.file, mark, names]);
  useEffect(() => listen(ref.current!), [listen]);
  const near = (x: number) => pieces.slice(1).map((p) => p.from).find((m) => Math.abs((m - t.from) / t.per - x) < 6);
  const file = c.files.find((f) => f.id === here.file)!;
  return (
    <Window title={`Lead: ${c.name}`} className="lead" onClose={() => st.show({ lead: null })}>
      <div className="bar" style={{ "--hue": hue(c.part.hue) } as React.CSSProperties}>
        <button type="button" className="btn" aria-pressed={playing} onClick={play}>{playing ? "Stop" : "Play"} <kbd>Space</kbd></button>
        <button type="button" className="btn" onClick={() => st.edit(addMark(s, c.id, sound.now()))}>Mark here <kbd>M</kbd></button>
        <button type="button" className="btn" aria-pressed={loop} onClick={() => setLoop(!loop)}>Loop stretch <kbd>L</kbd></button>
        <button type="button" className="btn" onClick={fit}>Fit</button>
        <span className="grow" />
        {missing > 0 && <button type="button" className="btn primary" disabled={!!st.task} title="Until then you hear the recordings as they are, at one loudness" onClick={() => void st.renderLead(c)}>{missing === 1 ? "Render the best take" : `Render the ${missing} best takes`}</button>}
      </div>
      <div className="lead-body">
        <div ref={bind}><Ruler song={song} t={t} /></div>
        <div className="lead-canvas">
          <canvas ref={ref} data-testid="lead" role="img" aria-label={`${pieces.length} stretches; under the playhead ${names.get(here.file)}`}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              const m = near(e.nativeEvent.offsetX);
              if (m !== undefined) setMark({ from: m, to: m });
              else {
                sound.seek(t.from + e.nativeEvent.offsetX * t.per);
                tick((n) => n + 1);
              }
            }}
            onPointerMove={(e) => {
              if (mark) setMark({ ...mark, to: Math.max(0, t.from + e.nativeEvent.offsetX * t.per) });
              else e.currentTarget.style.cursor = near(e.nativeEvent.offsetX) === undefined ? "default" : "ew-resize";
            }}
            onPointerUp={() => {
              if (mark && mark.to !== mark.from) st.edit(moveMark(s, c.id, mark.from, mark.to));
              setMark(null);
            }}
            onDoubleClick={(e) => near(e.nativeEvent.offsetX) === undefined && st.edit(addMark(s, c.id, t.from + e.nativeEvent.offsetX * t.per))} />
          <Playhead t={t} />
        </div>
      </div>
      <div className="lead-now" aria-live="polite">
        <span className="tier" data-tier={file.tier}>{file.tier}</span>
        <b data-testid="take">{names.get(here.file)}</b>
        <span className="n">score {file.score.toFixed(2)}</span>
        <span>{placeName(song, here.from, s.rate)} to {placeName(song, here.to, s.rate)}</span>
        <span className="grow" />
        <button type="button" className="btn small" onClick={() => swap(-1, false)}>↑ Tier 1</button>
        <button type="button" className="btn small" onClick={() => swap(1, false)}>↓ Tier 1 <kbd>{best.length}</kbd></button>
        <button type="button" className="btn small" onClick={() => swap(-1, true)}>⌥↑ Others</button>
        <button type="button" className="btn small" onClick={() => swap(1, true)}>⌥↓ Others <kbd>{c.files.length - best.length}</kbd></button>
      </div>
    </Window>
  );
}
