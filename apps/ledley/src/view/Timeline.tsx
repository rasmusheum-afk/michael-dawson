// A song's time, on the lines of Michael Dawson's lanes: what the ruler counts, tempo, time
// signature, swing and key, and the lane of chords under the ruler.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { chordNotes, chordsFrom, editChord, KEY_NAMES, meterOf, parseChord, onBeat, parseKey, removeChord, setKey, setMeter, setSwing, setTempo, tempoOf, typeChords, fromPlayed, played, rhythmOf, type Chord, type Groove, type Part, type Song } from "@md/ledley";
import { GRIDS } from "./Roll.tsx";
import { cmd, FlagIcon, Num, useCancel, useStore, type Time } from "./kit.tsx";

export function Clock() {
  const st = useStore();
  return (
    <div className="tabs" role="group" data-guide="clock" aria-label="The ruler counts">
      <button type="button" aria-pressed={st.view.clock === "bars"} onClick={() => st.show({ clock: "bars" })}>Bars</button>
      <button type="button" aria-pressed={st.view.clock === "time"} onClick={() => st.show({ clock: "time" })}>Time</button>
    </div>
  );
}

/** A field that is read when left, and put back when it cannot be. */
function Text({ label, value, list, width, onChange, guide }: { guide: string; label: string; value: string; list?: string; width: number; onChange: (v: string) => boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <label className="num" data-guide={guide}><span>{label}</span>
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

export function TimeSettings({ song, parts, onQuantize, what }: { song: Song; parts: readonly Part[]; onQuantize: (strength: number) => void; what: string }) {
  const st = useStore();
  const s = st.s;
  const { bpm, steady } = tempoOf(song, s.rate);
  const m = meterOf(song);
  const tonal = parts.filter((p) => p.kind !== "percussion" && p.notes.length);
  return (
    <div className="bar timebar" role="group" aria-label="Time">
      <Clock />
      <span title={`${steady ? "" : "The tempo changes along the song; this is its mean. "}The notes keep their places in the bars when it changes, so recordings are read again.`}>
        <Num guide="tempo" label={steady ? "Tempo" : "Mean tempo"} value={bpm} min={20} max={400} digits={2} step={1} onChange={(v) => st.edit(setTempo(st.s, song.id, v))} />
      </span>
      <Text guide="signature" label="Signature" width={48} value={`${m.beats}/${m.unit}`} onChange={(v) => {
        const [a, b] = v.split("/").map(Number);
        return st.edit(setMeter(st.s, song.id, { beats: a ?? 0, unit: b ?? 0 }));
      }} />
      <Num guide="swing" label="Swing" unit="%" value={Math.round((song.swing ?? 0.5) * 100)} min={50} max={75} onChange={(v) => st.edit(setSwing(st.s, song.id, v / 100))} />
      <label className="num" data-guide="grid"><span>Grid</span>
        <select aria-label="Grid" value={st.view.grid} onChange={(e) => st.show({ grid: Number(e.target.value) })}>{GRIDS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
      </label>
      <button type="button" className="btn small" data-guide="quantize" title={`Moves the chosen notes, or all of ${what}, to the grid as it swings. ⇧Q goes halfway.`} onClick={(e) => onQuantize(e.shiftKey ? 0.5 : 1)}>Quantize <kbd>Q</kbd></button>
      <Text guide="key" label="Key" width={92} list="kl-keys" value={song.key ?? ""} onChange={(v) => {
        const key = v.trim() ? (KEY_NAMES.find((k) => k.toLowerCase() === v.trim().toLowerCase()) ?? parseKey(v)) : null;
        if (v.trim() && !key) {
          st.say(`“${v}” is not a key. Type one such as Am or E♭ major.`, true);
          return false;
        }
        return st.edit(setKey(st.s, song.id, key));
      }} />
      <datalist id="kl-keys">{KEY_NAMES.map((k) => <option key={k} value={k} />)}</datalist>
      <label className="num" data-guide="chords-from"><span>Chords</span>
        <select aria-label="Read the chords from" value="" disabled={!tonal.length} onChange={(e) => st.edit(chordsFrom(s, song.id, e.target.value === "all" ? tonal : tonal.filter((p) => p.id === e.target.value)))}>
          <option value="" disabled>Read from…</option>
          {tonal.length > 1 && <option value="all">All tracks</option>}
          {tonal.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </label>
    </div>
  );
}

/** The lead tracks whose playing the grid, the MIDI and every recording go with, in order. */
export function GrooveLeads({ song }: { song: Song }) {
  const st = useStore();
  const s = st.s;
  const cats = st.sorted.categories.filter((c) => c.song === song.id);
  if (!cats.length) return null;
  const own = s.rhythm[song.id];
  const leads = rhythmOf(s, song.id, cats);
  const groove = st.groove(song.id);
  const put = (list: readonly string[] | null, name: string) => {
    const { [song.id]: _, ...rest } = s.rhythm;
    st.edit({ ok: true, name, session: { ...s, rhythm: list ? { ...rest, [song.id]: list } : rest } });
  };
  const ids = leads.map((c) => c.id);
  // Focus stays with the lead that was moved, or goes to what is left after one is removed.
  const row = useRef<HTMLDivElement>(null);
  const focus = useRef<string | null>(null);
  useEffect(() => {
    if (focus.current === null) return;
    const all = [...row.current!.querySelectorAll<HTMLElement>("[data-lead]")];
    (all.find((e) => e.dataset.lead === focus.current) ?? all[0] ?? row.current!.querySelector("select"))?.focus();
    focus.current = null;
  });
  const furthest = groove.reduce((m, v, i) => (i % 2 ? Math.max(m, Math.abs(v)) : m), 0);
  return (
    <div ref={row} className="bar timebar groove" data-guide="groove" role="group" aria-label="Groove">
      <span title="The grid, the MIDI and every recording follow how these are played. Where the first is silent for more than a beat, the next one tells the time.">Groove follows</span>
      {leads.map((c, i) => (
        <span key={c.id} className="leadchip">
          <button type="button" className="lead" data-guide="groove-lead" data-lead={c.id} aria-disabled={i === 0 || undefined} aria-label={`${c.name}, lead ${i + 1}${i ? ": move it one earlier" : ""}`} title={`${c.name}. ${i ? "Click moves it one earlier" : own ? "The first lead" : "Chosen by itself: the largest percussion part"}`} onClick={() => {
            if (!i) return;
            focus.current = c.id;
            put(ids.map((x, k) => (k === i - 1 ? ids[i]! : k === i ? ids[i - 1]! : x)), "Reorder groove leads");
          }}><b>{i + 1}</b> {c.name}</button>
          <button type="button" className="x" data-guide="groove-remove" aria-label={`Leave ${c.name} out of the groove`} onClick={() => {
            focus.current = ids[i + 1] ?? ids[i - 1] ?? "";
            put(ids.filter((x) => x !== c.id), "Remove groove lead");
          }}>×</button>
        </span>
      ))}
      {!leads.length && <span className="leadchip none">the MIDI's own time</span>}
      <select data-guide="groove-add" aria-label="Add a groove lead" value="" onChange={(e) => {
        const v = e.target.value;
        if (v === "midi") put([], "Keep the MIDI's own time");
        else if (v === "auto") put(null, "Let the groove leads be chosen");
        else put([...ids, v], "Add groove lead");
      }}>
        <option value="" disabled>{leads.length ? "Then…" : "Choose…"}</option>
        {cats.filter((c) => !ids.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        {leads.length > 0 && <option value="midi">None: the MIDI's own time</option>}
        {own && <option value="auto">Choose by itself</option>}
      </select>
      {leads.length > 0 && groove.length > 0 && <span className="n" data-testid="groove">up to {Math.round((furthest / s.rate) * 1000)} ms</span>}
      {leads.length > 0 && (st.grooveOld(song.id) || !groove.length) && <span><FlagIcon /> Not read on these notes yet: press Analyse in Sort</span>}
    </div>
  );
}

const EDGE = 6;
const STRAIGHT: Groove = new Float64Array(0);
/** Chords in time: typed on the lane, dragged on the beat, taken away. `still` only shows them. */
export function ChordLane({ song, groove = STRAIGHT, t, still = false, ask }: { song: Song; groove?: Groove; t: Time; still?: boolean; /** Raised to open the field, and where. */ ask?: { readonly n: number; readonly at: number } }) {
  const st = useStore();
  const [at, setAt] = useState<number | null>(null);
  const [typing, setTyping] = useState<{ readonly id: number | null; readonly at: number; readonly text: string } | null>(null);
  const [draft, setDraft] = useState<Chord | null>(null);
  const drag = useRef<{ readonly c: Chord; readonly z: "left" | "right" | "body"; readonly x: number } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => field.current?.select(), [typing?.id, typing?.at]);
  // At once, so that the first letter typed is not lost.
  useLayoutEffect(() => {
    if (ask?.n) setTyping({ id: null, at: onBeat(song, fromPlayed(groove, ask.at)), text: "" });
  }, [ask?.n]);
  const lane = useRef<HTMLDivElement>(null);
  /** Where the focus goes once the field or a chord is gone: the chord nearest to it. */
  const back = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (back.current === null || typing) return;
    const near = [...(song.chords ?? [])].sort((a, b) => Math.abs(a.start - back.current!) - Math.abs(b.start - back.current!))[0];
    back.current = null;
    lane.current?.querySelector<HTMLElement>(near ? `[data-chord="${near.id}"]` : ".chordhint")?.focus();
  }, [typing, song.chords]);
  /** Arrows move a chord from where it first lay, so that it only covers what it ends on. */
  const steps = useRef<{ readonly base: readonly Chord[]; readonly made: readonly Chord[] | undefined; readonly at: number } | null>(null);
  const step = (c: Chord, change: Partial<Chord>, name: string) => {
    const l = steps.current;
    const base = l && l.made === song.chords && Date.now() - l.at < 1200 ? l.base : song.chords!;
    const from = { ...st.s, songs: st.s.songs.map((x) => (x.id === song.id ? { ...x, chords: base.map((b) => (b.id === c.id ? { ...b, start: c.start, length: c.length } : b)) } : x)) };
    if (st.edit(editChord(from, song.id, c.id, change, name), `chord${c.id}`)) steps.current = { base, made: st.s.songs.find((x) => x.id === song.id)?.chords, at: Date.now() };
  };
  useCancel(() => !!drag.current, () => {
    drag.current = null;
    setDraft(null);
  });
  const x = (sample: number) => (played(groove, sample) - t.from) / t.per;
  const chords = (song.chords ?? []).map((c) => (draft?.id === c.id ? draft : c));
  const zone = (e: React.PointerEvent) => {
    const w = e.currentTarget.clientWidth;
    const o = e.nativeEvent.offsetX;
    const edge = Math.min(EDGE, w / 3);
    return o < edge ? "left" : o > w - edge ? "right" : "body";
  };
  const take = (byKey = false) => {
    if (!typing) return;
    const v = typing.text.trim();
    const { id, at } = typing;
    const ok = id === null ? !v || st.edit(typeChords(st.s, song.id, at, v)) : !v ? st.edit(removeChord(st.s, song.id, id))
      : /[\s|]/.test(v) ? st.edit(typeChords(st.s, song.id, at, v, id)) : st.edit(editChord(st.s, song.id, id, { symbol: v }, `Change to ${v}`));
    // What cannot be read stays, to be put right; left by a click, a chord keeps its old name.
    if (!ok && (byKey || id === null)) return;
    if (byKey) back.current = at;
    setTyping(null);
  };
  return (
    <div ref={lane} className="chords" data-guide="chords" role="group" aria-label="Chords" title={still ? undefined : "Double-click to type chords, such as C Am | F G7: one to a bar"}
      onDoubleClick={(e) => {
        if (still || e.target !== e.currentTarget) return;
        setTyping({ id: null, at: onBeat(song, fromPlayed(groove, t.from + e.nativeEvent.offsetX * t.per)), text: "" });
      }}>
      {chords.map((c) => {
        const [a, w] = [x(c.start), x(c.start + c.length) - x(c.start)];
        if (a + w < 0 || a > 6000) return null;
        const read = parseChord(c.symbol);
        const style = { left: a, width: Math.max(2, w - 1) };
        if (still) return <span key={c.id} className="chord" style={style}><b>{c.symbol}</b></span>;
        return (
          <button key={c.id} data-chord={c.id} type="button" className="chord" style={style} aria-pressed={at === c.id} aria-label={`${c.symbol}${read ? `, ${chordNotes(read)}` : ""}`}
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
              const on = (v: number) => (cmd(e) ? Math.max(0, Math.round(v)) : onBeat(song, v));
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
              const d = drag.current;
              if (d && draft && (draft.start !== d.c.start || draft.length !== d.c.length)) st.edit(editChord(st.s, song.id, c.id, { start: draft.start, length: draft.length }, d.z === "body" ? "Move chord" : "Stretch chord"));
              drag.current = null;
              setDraft(null);
            }}
            onPointerCancel={() => {
              drag.current = null;
              setDraft(null);
            }}
            onKeyDown={(e) => {
              const side = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
              if (e.key === "Delete" || e.key === "Backspace") {
                back.current = c.start;
                st.edit(removeChord(st.s, song.id, c.id));
              } else if (e.key === "Enter") setTyping({ id: c.id, at: c.start, text: c.symbol });
              else if (side && e.shiftKey) step(c, { length: onBeat(song, c.start + c.length, side) - c.start }, "Stretch chord");
              else if (side) step(c, { start: onBeat(song, c.start, side) }, "Move chord");
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}><b>{c.symbol}</b></button>
        );
      })}
      {typing && <input ref={field} className="chordfield" aria-label="Chords" style={{ left: Math.max(0, x(typing.at)) }} value={typing.text} onChange={(e) => setTyping({ ...typing, text: e.target.value })} onBlur={() => take()}
        onKeyDown={(e) => {
          if (e.key === "Enter") take(true);
          if (e.key === "Escape") {
            back.current = typing.at;
            setTyping(null);
            e.stopPropagation();
          }
        }} />}
      {!still && !chords.length && !typing && <button type="button" className="chordhint" onClick={() => setTyping({ id: null, at: 0, text: "" })}>Type chords, such as C Am | F G7</button>}
    </div>
  );
}
