// A song's time, on the lines of Michael Dawson's lanes: what the ruler counts, tempo, time
// signature, swing and key, and the lane of chords under the ruler.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { chordNotes, chordsFrom, editChord, KEY_NAMES, meterOf, parseChord, parseKey, removeChord, sampleAt, beatAt, setKey, setMeter, setSwing, setTempo, snap, tempoOf, typeChords, type Chord, type Part, type Song } from "@md/ledley";
import { cmd, Num, useStore, type Time } from "./kit.tsx";

export function Clock() {
  const st = useStore();
  return (
    <div className="tabs" role="group" aria-label="The ruler counts">
      <button type="button" aria-pressed={st.view.clock === "bars"} onClick={() => st.show({ clock: "bars" })}>Bars</button>
      <button type="button" aria-pressed={st.view.clock === "time"} onClick={() => st.show({ clock: "time" })}>Time</button>
    </div>
  );
}

/** A field that is read when left, and put back when it cannot be. */
function Text({ label, value, list, width, onChange }: { label: string; value: string; list?: string; width: number; onChange: (v: string) => boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <label className="num"><span>{label}</span>
      <input aria-label={label} list={list} style={{ width }} value={text} data-clean={text === value || undefined} onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== value && !onChange(text) && setText(value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape" && text !== value) {
            setText(value);
            e.stopPropagation();
          }
        }} />
    </label>
  );
}

export function TimeSettings({ song, parts }: { song: Song; parts: readonly Part[] }) {
  const st = useStore();
  const s = st.s;
  const { bpm, steady } = tempoOf(song, s.rate);
  const m = meterOf(song);
  const tonal = parts.filter((p) => p.kind !== "percussion" && p.notes.length);
  return (
    <div className="bar timebar" role="group" aria-label="Time">
      <Clock />
      <span title={`${steady ? "" : "The tempo changes along the song; this is its mean. "}The notes keep their places in the bars when it changes, so recordings are read again.`}>
        <Num label={steady ? "Tempo" : "Mean tempo"} value={bpm} min={20} max={400} digits={2} step={1} onChange={(v) => st.edit(setTempo(st.s, song.id, v))} />
      </span>
      <Text label="Signature" width={48} value={`${m.beats}/${m.unit}`} onChange={(v) => {
        const [a, b] = v.split("/").map(Number);
        return st.edit(setMeter(st.s, song.id, { beats: a ?? 0, unit: b ?? 0 }));
      }} />
      <Num label="Swing" unit="%" value={Math.round((song.swing ?? 0.5) * 100)} min={50} max={75} onChange={(v) => st.edit(setSwing(st.s, song.id, v / 100))} />
      <Text label="Key" width={92} list="kl-keys" value={song.key ?? ""} onChange={(v) => {
        const key = v.trim() ? (KEY_NAMES.find((k) => k.toLowerCase() === v.trim().toLowerCase()) ?? parseKey(v)) : null;
        if (v.trim() && !key) {
          st.say(`“${v}” is not a key. Type one such as Am or E♭ major.`, true);
          return false;
        }
        return st.edit(setKey(st.s, song.id, key));
      }} />
      <datalist id="kl-keys">{KEY_NAMES.map((k) => <option key={k} value={k} />)}</datalist>
      <label className="num"><span>Chords</span>
        <select aria-label="Read the chords from" value="" disabled={!tonal.length} onChange={(e) => st.edit(chordsFrom(s, song.id, e.target.value === "all" ? tonal : tonal.filter((p) => p.id === e.target.value)))}>
          <option value="" disabled>Read from…</option>
          {tonal.length > 1 && <option value="all">All parts</option>}
          {tonal.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </label>
    </div>
  );
}

const EDGE = 6;
/** Chords in time: typed on the lane, dragged on the beat, taken away. `still` only shows them. */
export function ChordLane({ song, t, still = false }: { song: Song; t: Time; still?: boolean }) {
  const st = useStore();
  const [at, setAt] = useState<number | null>(null);
  const [typing, setTyping] = useState<{ readonly id: number | null; readonly at: number; readonly text: string } | null>(null);
  const [draft, setDraft] = useState<Chord | null>(null);
  const drag = useRef<{ readonly c: Chord; readonly z: "left" | "right" | "body"; readonly x: number } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => field.current?.select(), [typing?.id, typing?.at]);
  const x = (sample: number) => (sample - t.from) / t.per;
  const chords = (song.chords ?? []).map((c) => (draft?.id === c.id ? draft : c));
  const zone = (e: React.PointerEvent) => {
    const w = e.currentTarget.clientWidth;
    const o = e.nativeEvent.offsetX;
    const edge = Math.min(EDGE, w / 3);
    return o < edge ? "left" : o > w - edge ? "right" : "body";
  };
  const take = () => {
    if (!typing) return;
    const v = typing.text.trim();
    setTyping(null);
    if (typing.id === null) {
      if (v) st.edit(typeChords(st.s, song.id, typing.at, v));
    } else if (!v) st.edit(removeChord(st.s, song.id, typing.id));
    else st.edit(editChord(st.s, song.id, typing.id, { symbol: v }, `Change to ${v}`));
  };
  return (
    <div className="chords" role="group" aria-label="Chords" title={still ? undefined : "Double-click to type chords, such as C Am | F G7: one to a bar"}
      onDoubleClick={(e) => {
        if (still || e.target !== e.currentTarget) return;
        setTyping({ id: null, at: snap(song, t.from + e.nativeEvent.offsetX * t.per, 1), text: "" });
      }}>
      {chords.map((c) => {
        const [a, w] = [x(c.start), c.length / t.per];
        if (a + w < 0 || a > 6000) return null;
        const read = parseChord(c.symbol);
        const style = { left: a, width: Math.max(2, w - 1) };
        if (still) return <span key={c.id} className="chord" style={style}><b>{c.symbol}</b></span>;
        return (
          <button key={c.id} type="button" className="chord" style={style} aria-pressed={at === c.id} aria-label={`${c.symbol}${read ? `, ${chordNotes(read)}` : ""}`}
            onFocus={() => setAt(c.id)} onBlur={() => setAt(null)}
            onDoubleClick={() => setTyping({ id: c.id, at: c.start, text: c.symbol })}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { c, z: zone(e), x: e.clientX };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d) return void (e.currentTarget.style.cursor = zone(e) === "body" ? "grab" : "ew-resize");
              if (!draft && Math.abs(e.clientX - d.x) < 3) return;
              const by = (e.clientX - d.x) * t.per;
              const on = (v: number) => (cmd(e) ? Math.max(0, Math.round(v)) : snap(song, v, 1));
              const end = d.c.start + d.c.length;
              const least = Math.round(st.s.rate / 20);
              if (d.z === "body") setDraft({ ...d.c, start: on(d.c.start + by) });
              else if (d.z === "right") setDraft({ ...d.c, length: Math.max(least, on(end + by) - d.c.start) });
              else {
                const start = Math.min(end - least, on(d.c.start + by));
                setDraft({ ...d.c, start, length: end - start });
              }
            }}
            onPointerUp={() => {
              if (draft && (draft.start !== c.start || drag.current?.z !== "body" || draft.length !== c.length)) st.edit(editChord(st.s, song.id, c.id, { start: draft.start, length: draft.length }, drag.current?.z === "body" ? "Move chord" : "Stretch chord"));
              drag.current = null;
              setDraft(null);
            }}
            onPointerCancel={() => {
              drag.current = null;
              setDraft(null);
            }}
            onKeyDown={(e) => {
              const side = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
              if (e.key === "Delete" || e.key === "Backspace") st.edit(removeChord(st.s, song.id, c.id));
              else if (e.key === "Enter") setTyping({ id: c.id, at: c.start, text: c.symbol });
              else if (side && e.shiftKey) st.edit(editChord(st.s, song.id, c.id, { length: snap(song, sampleAt(song, beatAt(song, c.start + c.length) + side), 1) - c.start }, "Stretch chord"));
              else if (side) st.edit(editChord(st.s, song.id, c.id, { start: snap(song, sampleAt(song, beatAt(song, c.start) + side), 1) }, "Move chord"));
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}><b>{c.symbol}</b></button>
        );
      })}
      {typing && <input ref={field} className="chordfield" aria-label="Chords" style={{ left: Math.max(0, x(typing.at)) }} value={typing.text} onChange={(e) => setTyping({ ...typing, text: e.target.value })} onBlur={take}
        onKeyDown={(e) => {
          if (e.key === "Enter") take();
          if (e.key === "Escape") {
            setTyping(null);
            e.stopPropagation();
          }
        }} />}
      {!still && !chords.length && !typing && <button type="button" className="chordhint" onClick={() => setTyping({ id: null, at: 0, text: "" })}>Type chords, such as C Am | F G7</button>}
    </div>
  );
}
