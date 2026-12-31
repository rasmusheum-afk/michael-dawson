// Songs: every piece's MIDI on one timeline, as on Michael Dawson's Deck, and the notes of the
// chosen track below, where tuning and glides are set by hand.
import { useEffect, useMemo, useRef, useState } from "react";
import { playedPart, playedSong, quantize, addSong, byBeats, changePart, KINDS, KIND_NAMES, moveMidi, partStart, removePart, removeSong, renameSong, songLength, together, type Groove, type Kind, type Part, type Song, type Timed } from "@md/ledley";
import { cmd, drawGrid, hue, Name, Playhead, Ruler, sound, useCancel, useCanvas, usePlaying, typing, useStore, useTime, type Time } from "./kit.tsx";
import { count } from "../work/store.ts";
import { Roll } from "./Roll.tsx";
import { ChordLane, GrooveLeads, TimeSettings } from "./Timeline.tsx";

const ROW = 58;
const STRAIGHT: Groove = new Float64Array(0);

export function Songs() {
  const st = useStore();
  const s = st.s;
  const song = s.songs.find((x) => x.id === st.view.song) ?? null;
  const parts = useMemo(() => s.parts.filter((p) => p.song === song?.id), [s.parts, song?.id]);
  // Everything below is drawn, played and dragged where the groove has it.
  const groove = song ? st.groove(song.id) : STRAIGHT;
  const timed = useMemo(() => song && playedSong(song, groove), [song, groove]);
  const shown = useMemo(() => parts.map((p) => playedPart(p, groove)), [parts, groove]);
  const end = song ? Math.max(songLength(s, song.id), 8 * s.rate) : 0;
  const time = useTime(end, song?.id);
  const [quiet, setQuiet] = useState<ReadonlySet<string>>(new Set());
  const [solo, setSolo] = useState<ReadonlySet<string>>(new Set());
  const [name, setName] = useState("");
  const [ask, setAsk] = useState({ n: 0, at: 0 });
  const heard = useMemo(() => shown.filter((p) => (solo.size ? solo.has(p.id) : !quiet.has(p.id))), [shown, solo, quiet]);
  const playing = usePlaying();
  useEffect(() => sound.setParts(heard), [heard]);
  const play = () => (sound.playing ? sound.stop() : sound.play({ parts: heard }, sound.at, end, s.rate));
  useEffect(() => {
    const f = () => play();
    addEventListener("kl-play", f);
    return () => removeEventListener("kl-play", f);
  });
  const flip = (set: ReadonlySet<string>, id: string) => {
    const n = new Set(set);
    if (!n.delete(id)) n.add(id);
    return n;
  };
  const chosen = parts.find((p) => p.id === st.view.part) ?? null;
  /** The notes chosen in Notes, if it is open. */
  const picked = useRef<ReadonlySet<number> | null>(new Set());
  const q = (strength: number) => {
    if (!song || (chosen && !picked.current)) return;
    const list = chosen ? [chosen] : parts;
    const e = quantize(st.s, song.id, list, st.view.grid, strength, chosen ? picked.current! : undefined);
    if (!st.edit(e) || !e.ok) return;
    const again = st.waiting().filter((f) => st.analyses.has(f.id)).length;
    st.say(`${count(e.moved!, "note")} moved, the furthest by ${Math.round((e.furthest! / s.rate) * 1000)} ms.${e.kept ? ` ${count(e.kept, "note")} finer than the grid stayed.` : ""}${again ? " Press Analyse in Sort to read the recordings on them." : ""}`);
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "q" || e.repeat || cmd(e) || e.altKey || (typing(e) && !(e.target instanceof HTMLSelectElement))) return;
      e.preventDefault();
      q(e.shiftKey ? 0.5 : 1);
    };
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  });
  const pickMidi = async () => {
    try {
      const f = await (window as unknown as { showOpenFilePicker(o: object): Promise<FileSystemFileHandle[]> }).showOpenFilePicker({ multiple: true, id: "kl-midi", types: [{ description: "MIDI", accept: { "audio/midi": [".mid", ".midi"] } }] });
      await st.addHandles(f);
    } catch {}
  };
  return (
    <div className="songs">
      <aside className="side" aria-label="Songs">
        <h2 data-guide="songs">Songs</h2>
        <ul className="list">
          {s.songs.map((x) => (
            <li key={x.id} aria-current={x.id === song?.id}>
              <button type="button" data-guide="song-item" onClick={() => {
                sound.stop();
                sound.seek(0);
                st.show({ song: x.id, part: null });
              }}>
                <b>{x.name}</b>
                <span>{count(s.parts.filter((p) => p.song === x.id).length, "track")}</span>
              </button>
            </li>
          ))}
        </ul>
        <form data-guide="new-song" onSubmit={(e) => {
          e.preventDefault();
          const id = `s${s.next}`;
          if (st.edit(addSong(s, name))) {
            setName("");
            st.show({ song: id, part: null });
          }
        }}>
          <input aria-label="New song's name" placeholder="New song" value={name} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn">Add</button>
        </form>
      </aside>
      {!song ? (
        <div className="empty" data-guide="add-midi">
          <p className="big">Start with the MIDI</p>
          <p>Drop MIDI files here, or add a song first. Recordings are recognised, sorted and lined up by its tracks.</p>
          <button type="button" className="btn primary" data-guide="add-midi" onClick={() => void pickMidi()}>Add MIDI</button>
        </div>
      ) : (
        <div className="stage">
          <div className="bar">
            <Name guide="song-name" value={song.name} label="Song name" className="big" onChange={(v) => st.edit(renameSong(s, song.id, v))} />
            <button type="button" className="btn" data-guide="play-midi" aria-pressed={playing} onClick={play}>{playing ? "Stop" : "Play MIDI"} <kbd>Space</kbd></button>
            <button type="button" className="btn" data-guide="add-midi" onClick={() => void pickMidi()}>Add MIDI</button>
            <button type="button" className="btn" data-guide="fit" onClick={time.fit}>Fit</button>
            <span className="grow" />
            <button type="button" className="btn quiet" data-guide="remove-song" onClick={() => st.edit(removeSong(s, song.id))}>Remove song</button>
          </div>
          <TimeSettings song={song} parts={parts} onQuantize={q} what={chosen ? chosen.label : "every track"} />
          <GrooveLeads song={song} />
          <div className="deck" style={{ flex: chosen ? `0 1 ${52 + ROW * Math.min(parts.length, 4)}px` : 1 }}>
            <div className="deck-head"><span /><div ref={time.bind}><Ruler song={timed!} t={time.t} /></div></div>
            <div className="deck-head"><span className="lane-name" data-guide="chords">Chords<button type="button" className="mini" aria-label="Type chords at the playhead" title="Type chords at the playhead" onClick={() => setAsk({ n: ask.n + 1, at: sound.now() })}>+</button></span><ChordLane key={song.id} song={song} groove={groove} t={time.t} ask={ask} /></div>
            <div className="deck-rows">
              <div className="heads">
                {parts.map((p) => (
                  <div key={p.id} className="head" style={{ "--hue": hue(p.hue), height: ROW } as React.CSSProperties} aria-current={p.id === chosen?.id}>
                    <div>
                      <Name guide="track-name" value={p.label} label={`Label of ${p.label}`} onChange={(v) => st.edit(changePart(s, p.id, { label: v }, "Rename track"))} />
                      <button type="button" className="mini" data-guide="mute" aria-pressed={quiet.has(p.id)} aria-label={`Mute ${p.label}`} title="Mute" onClick={() => setQuiet(flip(quiet, p.id))}>M</button>
                      <button type="button" className="mini" data-guide="solo" aria-pressed={solo.has(p.id)} aria-label={`Solo ${p.label}`} title="Solo" onClick={() => setSolo(flip(solo, p.id))}>S</button>
                    </div>
                    <div>
                      <select data-guide="kind" aria-label={`Kind of ${p.label}`} value={p.kind} onChange={(e) => st.edit(changePart(s, p.id, { kind: e.target.value as Kind }, "Change kind"))}>
                        {KINDS.map((k) => <option key={k} value={k}>{KIND_NAMES[k]}</option>)}
                      </select>
                      <button type="button" className="mini wide" data-guide="notes" aria-label={`Edit the notes of ${p.label}`} aria-pressed={p.id === chosen?.id} onClick={() => st.show({ part: p.id === chosen?.id ? null : p.id })}>Notes</button>
                      <button type="button" className="mini" data-guide="remove-track" aria-label={`Remove ${p.label}`} title="Remove" onClick={() => st.edit(removePart(s, p.id))}>×</button>
                    </div>
                  </div>
                ))}
              </div>
              <Lanes song={song} timed={timed!} shown={shown} parts={parts} t={time.t} listen={time.listen} chosen={chosen?.id ?? null} />
              {parts.length > 0 && <div className="over"><Playhead t={time.t} /></div>}
            </div>
            {!parts.length && <p className="hint" data-guide="add-midi">No tracks yet. Drop MIDI files here.</p>}
          </div>
          {chosen && <Roll key={chosen.id} song={timed!} written={chosen} part={shown.find((p) => p.id === chosen.id)!} others={shown} groove={groove} chosen={picked} t={time.t} time={time} />}
        </div>
      )}
    </div>
  );
}

/** One lane a part, its notes small, like clips on the Deck. */
function Lanes({ song, timed, shown, parts, t, listen, chosen }: { song: Song; /** The song and its parts where the groove has them. */ timed: Timed; shown: readonly Part[]; parts: readonly Part[]; t: Time; listen: (el: HTMLElement) => () => void; chosen: string | null }) {
  const st = useStore();
  // Dragged sideways, a part's block takes the rest of its MIDI file along.
  const [move, setMove] = useState<{ readonly ids: ReadonlySet<string>; readonly by: number } | null>(null);
  const drag = useRef<{ readonly p: Part; readonly x: number; readonly block: boolean } | null>(null);
  const block = (x: number, y: number) => {
    const p = shown[Math.floor(y / ROW)];
    if (!p?.notes.length) return false;
    const last = p.notes.reduce((m, n) => Math.max(m, n.start + n.length), 0);
    return x >= (partStart(p) - t.from) / t.per && x <= (last - t.from) / t.per;
  };
  const ref = useCanvas((g, w, h, c) => {
    parts.forEach((p, i) => {
      if (p.id === chosen) {
        g.fillStyle = c("surface-1");
        g.fillRect(0, i * ROW, w, ROW);
      }
    });
    drawGrid(g, timed, t, w, h, c, false, st.view.grid);
    shown.forEach((p, i) => {
      const y = i * ROW;
      g.fillStyle = c("line");
      g.fillRect(0, y + ROW - 1, w, 1);
      if (!p.notes.length) return;
      let [lo, hi] = [127, 0];
      for (const n of p.notes) [lo, hi] = [Math.min(lo, n.key), Math.max(hi, n.key)];
      const span = Math.max(12, hi - lo + 1);
      const k = (ROW - 14) / span;
      const mid = (lo + hi) / 2;
      const by = move?.ids.has(p.id) ? move.by : 0;
      const first = p.notes[0]!.start + by;
      const last = p.notes.reduce((m, n) => Math.max(m, n.start + n.length), 0) + by;
      g.fillStyle = g.strokeStyle = c(`hue-${p.hue}`);
      const [a, b] = [(first - t.from) / t.per, (last - t.from) / t.per];
      g.globalAlpha = 0.14;
      g.beginPath();
      g.roundRect(a, y + 4, Math.max(3, b - a), ROW - 9, 6);
      g.fill();
      for (const n of p.notes) {
        const x = (n.start + by - t.from) / t.per;
        const l = p.kind === "percussion" ? 2.5 : Math.max(1.5, n.length / t.per - 0.5);
        if (x > w || x + l < 0) continue;
        g.globalAlpha = 0.9;
        g.fillRect(x, y + ROW / 2 - (n.key - mid + 0.5) * k, l, Math.max(2, k - 0.5));
      }
      g.globalAlpha = 1;
    });
  }, [timed, shown, t, chosen, move, st.view.grid]);
  useEffect(() => listen(ref.current!), [listen]);
  useCancel(() => !!drag.current, () => {
    drag.current = null;
    setMove(null);
  });
  /** The part last dragged: the arrows go on with it, though its notes are not open. */
  const last = useRef<string | null>(null);
  useEffect(() => {
    last.current = null;
  }, [chosen]);
  const nudge = (e: React.KeyboardEvent) => {
    const i = parts.findIndex((p) => p.id === (last.current ?? chosen));
    const side = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const down = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (down) st.show({ part: parts[Math.min(parts.length - 1, Math.max(0, i + down))]?.id ?? null });
    else if (side && parts[i]) {
      const p = parts[i]!;
      const from = partStart(p);
      const beat = byBeats(song, from, side * Math.max(1, (song.beats[1] ?? st.s.rate / 2) - (song.beats[0] ?? 0)));
      st.edit(moveMidi(st.s, p.id, e.altKey ? (side * st.s.rate) / 1000 : beat || side * from, e.shiftKey), `midi${p.id}${e.shiftKey}`);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return <canvas ref={ref} className="lanes" data-guide="lanes" style={{ height: Math.max(1, parts.length * ROW) }} tabIndex={parts.length ? 0 : -1} role="application" data-testid="lanes"
    aria-label="Tracks on the timeline. Up and down choose one, left and right move its MIDI file by a beat, with Option by a millisecond, with Shift only this track."
    title="Drag to move the MIDI file. ⇧ moves only this track, ⌘ turns the magnet off."
    onKeyDown={nudge}
    onPointerDown={(e) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const [x, y] = [e.nativeEvent.offsetX, e.nativeEvent.offsetY];
      const p = parts[Math.floor(y / ROW)];
      if (p) drag.current = { p, x, block: block(x, y) };
    }}
    onPointerMove={(e) => {
      const d = drag.current;
      const [x, y] = [e.nativeEvent.offsetX, e.nativeEvent.offsetY];
      if (!d) return void (e.currentTarget.style.cursor = block(x, y) ? "grab" : "default");
      if (!d.block || (!move && Math.abs(x - d.x) < 4)) return;
      e.currentTarget.style.cursor = "grabbing";
      const list = e.shiftKey ? [d.p] : together(st.s, d.p.id);
      const first = Math.min(...list.filter((p) => p.notes.length).map(partStart));
      const by = (x - d.x) * t.per;
      setMove({ ids: new Set(list.map((p) => p.id)), by: Math.max(-first, cmd(e) ? Math.round(by) : byBeats(song, partStart(d.p), by)) });
    }}
    onPointerUp={(e) => {
      const d = drag.current;
      drag.current = null;
      e.currentTarget.style.cursor = "";
      if (move) {
        if (move.by && d) st.edit(moveMidi(st.s, d.p.id, move.by, move.ids.size === 1));
        // The arrows go on with what was just moved.
        if (d && chosen && chosen !== d.p.id) st.show({ part: d.p.id });
        else if (d && !chosen) last.current = d.p.id;
        return setMove(null);
      }
      if (!d) return;
      st.show({ part: d.p.id });
      sound.seek(t.from + e.nativeEvent.offsetX * t.per);
    }}
    onPointerCancel={() => {
      drag.current = null;
      setMove(null);
    }} />;
}
