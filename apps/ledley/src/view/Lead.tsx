// The splicer: one part's lead as a single channel on the timeline, its MIDI behind the takes. Splice
// lines divide the song; ↑ and ↓ go through the takes of the highlighted stretches, or of the one
// under the playhead. Every take is brought to one loudness within its stretch, and turned up or down
// from there with ⇧ and two fingers; without ⇧ they move and zoom the view. The grammar, the cursors
// and the pill are Michael Dawson's Smart tool's: the zone under the pointer decides the drag.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addMark, compOf, FADE, FLAT, GAIN, moveMark, keyOf, onBeat, playedPart, playedSong, removeMark, SEAM, setFade, setGains, setMagic, setSong, setTake, songLength, takesFor, type Category, type Fader, type Magic, type Song, type Stretch } from "@md/ledley";
import { CURSORS } from "../../../../packages/ui/src/deck/zones.ts";
import { wheelKind } from "../../../../packages/ui/src/deck/wheel.ts";
import { PEAK, type Join, type Piece } from "../work/jobs.ts";
import type { Heard, Mix } from "../work/sound.ts";
import { reasonOf, type BackingTrack } from "../work/store.ts";
import { cmd, Dial, drawGrid, FlagIcon, hue, Num, placeName, Playhead, Ruler, sound, typing, useCancel, useCanvas, usePlaying, useStay, useStore, useTime, Window, type Time } from "./kit.tsx";
import { ChordLane, Clock } from "./Timeline.tsx";

type Loaded = { readonly from: number; readonly x: Float32Array<ArrayBuffer>; readonly peaks: Float32Array<ArrayBuffer>; readonly powers: Float64Array<ArrayBuffer>; /** Where there is sound in it, in song samples. */ readonly runs: readonly (readonly [number, number])[]; /** What it was read from, and where it lies: any other is read again. */ readonly key: string };
type Zone = { readonly z: "line" | "fade"; readonly at: number } | { readonly z: "gain" | "stretch"; readonly p: Stretch } | { readonly z: "none" };

/** The band at the foot a gain pill or crossfade is taken in, in pixels. */
const BAND = 26;
/** Room above and below the notes and waves. */
const [TOP, FOOT] = [30, 30];
/** A Magic crossfade reaches this far to both sides of its line at first, in seconds. */
const AREA = 0.35;
const HINTS: Record<Zone["z"], string> = {
  none: "",
  stretch: "Click highlights, ⇧ adds. ↑ ↓ change the take. Two fingers move the view, ⌘ zooms in time, ⌥ in height, and ⇧ turns the gain. Double-click sets a splice line.",
  line: "Drag the splice line, or click it for its crossfade. ⌘ turns the magnet off. Double-click takes it away.",
  fade: "Drag away from the line for a longer crossfade, toward it for a shorter one, or press . and , ⌥-click sets 10 ms.",
  gain: "Drag up or down to change the gain, with ⌥ finer. ⌥-click sets 0 dB.",
};
/** Where a take sounds: what is quieter than −60 dB for half a second is no part of it. */
function runsOf(peaks: Float32Array, from: number, rate: number): [number, number][] {
  const out: [number, number][] = [];
  const gap = rate / 2 / PEAK;
  let last = -Infinity;
  peaks.forEach((v, i) => {
    if (v < 0.001) return;
    if (i - last > gap) out.push([from + i * PEAK, 0]);
    last = i;
    out[out.length - 1]![1] = from + (i + 1) * PEAK;
  });
  return out;
}
/** One peak for each pixel of a sound, mirrored round `y`. */
function wave(g: CanvasRenderingContext2D, t: Time, w: number, peaks: Float32Array, from: number, gain: number, x0: number, x1: number, y: number, a: number): void {
  g.beginPath();
  for (let x = Math.max(0, Math.ceil(x0)); x < Math.min(w, x1); x++) {
    const q = (t.from + x * t.per - from) / PEAK;
    let v = 0;
    for (let j = Math.max(0, Math.floor(q)); j <= q + t.per / PEAK && j < peaks.length; j++) v = Math.max(v, peaks[j]!);
    if (v < 0.0005) continue;
    const r = Math.max(0.5, Math.min(1, v * gain) * a);
    g.rect(x, y - r, 1, 2 * r);
  }
  g.fill();
}
const db = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}`;

export function Lead({ c }: { c: Category }) {
  const st = useStore();
  const s = st.s;
  const written = s.songs.find((x) => x.id === c.song)!;
  // The takes are rendered into the groove, so the grid and the notes behind them lie there too.
  const groove = st.groove(c.song);
  const song = useMemo(() => playedSong(written, groove), [written, groove]);
  const part = useMemo(() => playedPart(c.part, groove), [c.part, groove]);
  const end = songLength(s, c.song);
  const { t, set: setTime, bind, listen, fit, zoom } = useTime(end, c.id);
  /** Zoomed in height, and how far down it is scrolled, as a share of what is out of view. */
  const [tall, setTall] = useState({ z: 1, y: 0.5 });
  /** The splice line whose crossfade is shown below. */
  const [sel, setSel] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, Loaded>>(new Map());
  const [loop, setLoop] = useState(true);
  const [lit, setLit] = useState<ReadonlySet<number>>(new Set());
  const [zone, setZone] = useState<Zone>({ z: "none" });
  const [, tick] = useState(0);
  const playing = usePlaying();
  const set = s.categories[c.id];
  /** What a drag has changed so far; it becomes an edit when let go. */
  const [draft, setDraft] = useState<{ readonly line?: readonly [number, number]; readonly fade?: readonly [number, number]; readonly gains?: ReadonlyMap<number, number> }>({});
  const kept = useMemo(() => compOf(c, set, end, s.rate), [c, set, end, s.rate]);
  const pieces = useMemo(() => {
    if (!draft.gains && !draft.fade) return kept;
    return kept.map((p) => ({ ...p, gain: draft.gains?.get(p.from) ?? p.gain, ...(draft.fade?.[0] === p.from ? { fadeIn: draft.fade[1] } : {}), ...(draft.fade?.[0] === p.to ? { fadeOut: draft.fade[1] } : {}) }));
  }, [kept, draft]);
  const names = useMemo(() => new Map(s.files.map((f) => [f.id, f.name])), [s.files]);
  const plan = st.plan(c);
  const firsts = useMemo(() => new Map(plan.takes.map((f) => [f.id, f.out])), [plan]);
  const best = takesFor(c, false);
  const missing = [...new Set([...best, ...kept.map((p) => p.file)])].filter((id) => !st.renders.has(firsts.get(id)!)).length;
  const at = sound.now();
  const here = pieces.find((p) => at >= p.from && at < p.to) ?? pieces[pieces.length - 1]!;
  const high = pieces.filter((p) => lit.has(p.from));
  /** What keys, buttons and two fingers act on. */
  const aim = high.length ? high : [here];
  const live = useRef({ pieces, loop, loaded, high });
  live.current = { pieces, loop, loaded, high };

  // Every take in use, read once; the ones longest unused go when there are many.
  const loading = useRef(new Set<string>());
  const load = useCallback(async (ids: readonly string[]) => {
    for (const id of new Set(ids)) {
      const a = st.analyses.get(id);
      const key = st.renders.has(firsts.get(id)!) ? firsts.get(id)! : `raw ${id} ${a ? st.startOf(a) : 0} ${a?.copies ?? ""} ${end}`;
      const had = live.current.loaded.get(id);
      if (loading.current.has(key) || (had && had.key === key)) continue;
      loading.current.add(key);
      try {
        const r = await st.listen(c, id);
        setLoaded((m) => {
          const n = new Map(m);
          n.delete(id);
          n.set(id, { ...r, key, runs: runsOf(r.peaks, r.from, s.rate) });
          const use = new Set(live.current.pieces.map((p) => p.file));
          for (const k of n.keys()) if (n.size > 10 && !use.has(k) && k !== id) n.delete(k);
          return n;
        });
      } catch (e) {
        st.say(`${names.get(id)}: ${reasonOf(e)}`, true);
      }
      loading.current.delete(key);
    }
  }, [c, firsts, names, end]);
  const version = st.renders.size;
  useEffect(() => void load(kept.map((p) => p.file)), [kept, load, version]);

  /** What brings each stretch's take to the loudness all share: the engine's own number. */
  const matched = useMemo(() => new Map(kept.map((p) => {
    const l = loaded.get(p.file);
    return [p.from, l && st.pool.engine ? st.pool.engine.match(l.powers, p.from, p.to, s.rate) : 0];
  })), [kept, loaded, s.rate]);
  // Magic crossfades are heard as they will be made: the worker makes them from the rendered takes.
  const named = useMemo(() => kept.map(({ file, ...p }): Piece => ({ ...p, name: firsts.get(file)! })), [kept, firsts]);
  const crossed = kept.some((p) => p.magic);
  const ready = named.every((p, i) => !(p.magic || named[i + 1]?.magic) || st.renders.has(p.name));
  const recipe = crossed && ready ? keyOf(named) : "";
  const [joins, setJoins] = useState<{ readonly of: string; readonly map: ReadonlyMap<number, Join> }>({ of: "", map: new Map() });
  useEffect(() => {
    if (!recipe) return;
    let gone = false;
    st.joins(named, end).then((map) => !gone && setJoins({ of: recipe, map }), (e) => !gone && st.say(reasonOf(e), true));
    return () => {
      gone = true;
    };
  }, [recipe, end]);
  const joined = crossed && joins.of === recipe ? joins.map : null;
  const heard = useMemo(() => pieces.flatMap((p, i): Heard[] => {
    const l = loaded.get(p.file);
    const seam = 2 * Math.round(SEAM * s.rate);
    const next = pieces[i + 1];
    const [a, b] = [p.magic && joined?.get(p.from), next?.magic && joined?.get(next.from)];
    // Without its result a Magic crossfade is a plain short one, here as in the render.
    const plain = Math.round(FADE * s.rate);
    const [start, stop] = [a?.ok ? a.to : p.from, b?.ok ? b.from : p.to];
    return [
      ...(a?.ok ? [{ x: a.x, from: a.from - seam / 2, start: a.from, end: a.to, gain: 0, fadeIn: seam, fadeOut: seam }] : []),
      ...(l && stop > start ? [{ x: l.x, from: l.from - (a?.ok ? a.shift : 0), start, end: stop, gain: matched.get(p.from)! + p.gain, fadeIn: a?.ok ? seam : p.magic ? plain : p.fadeIn, fadeOut: b?.ok ? seam : next?.magic ? plain : p.fadeOut }] : []),
    ];
  }), [pieces, loaded, matched, joined, s.rate]);
  useEffect(() => sound.change(heard), [heard]);
  useEffect(() => () => sound.stop(), []);

  // The backing track and the two faders.
  const mix: Mix = useMemo(() => ({ backing: song.mix?.backing ?? FLAT, lead: song.mix?.lead ?? FLAT }), [song.mix]);
  useEffect(() => sound.mix(mix), [mix]);
  const [track, setTrack] = useState<BackingTrack | string | null>(null);
  const backing = song.backing ?? null;
  useEffect(() => {
    let gone = false;
    setTrack(null);
    if (backing) st.backing(song.id, backing.name).then((b) => !gone && setTrack(b), (e) => !gone && setTrack(reasonOf(e)));
    return () => {
      gone = true;
    };
  }, [song.id, backing?.name, st.tracks]);
  const bedside = useRef<HTMLDivElement>(null);
  useStay(bedside, backing?.name);
  const bed = track && typeof track === "object" ? track : null;
  const play = (from = sound.now()) => {
    const [a, b] = [high[0]?.from, high[high.length - 1]?.to];
    const start = a !== undefined && (from < a || from >= b! - s.rate / 20) ? a : from;
    sound.play({ heard, mix, backing: bed && backing ? { buffer: bed.buffer, at: backing.at } : null }, start, end, s.rate);
  };
  useEffect(() => sound.under(bed && backing ? { buffer: bed.buffer, at: backing.at } : null), [bed, backing?.at]);

  // The stretch under the playhead changes as it plays; highlighted ones are gone round.
  useEffect(() => {
    let was = -1;
    let id = 0;
    const look = () => {
      const now = sound.now();
      const { pieces, loop, high } = live.current;
      if (sound.playing && loop && high.length) {
        const [a, b] = [high[0]!.from, high[high.length - 1]!.to];
        if (now >= b - s.rate / 100) sound.seek(a);
      }
      const i = pieces.findIndex((p) => now >= p.from && now < p.to);
      if (i !== was) {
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

  // At the very end of the song playing would stop before the frame above sees it.
  sound.loop = loop && high.length ? [high[0]!.from, high[high.length - 1]!.to] : null;
  useEffect(() => () => {
    sound.loop = null;
  }, []);
  const stale = kept.some((p) => st.isOld(p.file));

  /** A crossfade never reaches past the middle of a stretch beside it. */
  const longest = (at: number) => {
    const i = kept.findIndex((p) => p.from === at);
    return Math.min(kept[i]!.to - at, at - kept[i - 1]!.from);
  };
  const swap = (d: number, others: boolean) => {
    const list = takesFor(c, others);
    if (!list.length) return st.say(others ? "There are no other tiers in this part." : "There are no tier 1 takes.", true);
    const now = aim[0]!.file;
    const i = list.indexOf(now);
    const id = i < 0 ? list[0]! : list[(i + d + list.length) % list.length]!;
    if (aim.every((p) => p.file === id)) return st.say(others ? "It is the only take in the other tiers." : "It is the only take in tier 1. Option and the arrows go through the other tiers.", true);
    st.edit(setTake(s, c.id, aim.map((p) => p.from), id, "Swap take"));
    // The next one along is read ahead, so that stepping through takes does not wait.
    void load([id, list[(list.indexOf(id) + d + list.length) % list.length]!]);
  };
  const line = (x: number) => {
    // What it splits is no longer one stretch: the keys go back to what is under the playhead.
    if (!st.edit(addMark(s, c.id, x))) return;
    setLit(new Set());
    setSel(Math.round(x));
  };
  /** Move a line, and what is highlighted or chosen by it. */
  const shift = (from: number, to: number, same = "") => {
    if (!st.edit(moveMark(s, c.id, from, to), same)) return;
    if (lit.has(from)) setLit(new Set([...lit].map((x) => (x === from ? to : x))));
    if (sel === from) setSel(to);
  };
  const remove = (at: number) => {
    if (!st.edit(removeMark(s, c.id, at))) return;
    setLit(new Set());
    setSel(null);
  };
  const chosen = sel !== null ? (kept.find((p) => p.from === sel && p.from > 0) ?? null) : null;
  /** A Magic crossfade over a line, or the plain one again. What cannot be joined changes nothing. */
  const magic = async (at: number) => {
    const i = kept.findIndex((p) => p.from === at);
    if (kept[i]!.magic) return void st.edit(setMagic(s, c.id, at, null));
    if (!st.renders.has(named[i]!.name) || !st.renders.has(named[i - 1]!.name)) return st.say("Render lead first: a Magic crossfade is made from the finished takes.", true);
    const length = Math.min(2 * Math.round(AREA * s.rate), longest(at));
    const e = setMagic(s, c.id, at, {}, length);
    if (!e.ok) return st.say(e.reason, true);
    const next = compOf(c, e.session.categories[c.id], end, s.rate).map(({ file, ...p }): Piece => ({ ...p, name: firsts.get(file)! }));
    try {
      const r = (await st.joins(next.slice(0, i + 1), end)).get(at);
      if (!r?.ok) return st.say(r?.reason ?? "It could not be made.", true);
    } catch (x) {
      return st.say(reasonOf(x), true);
    }
    if (st.s === s && st.edit(e)) setSel(at);
  };
  const toggle = (p: Stretch, more: boolean) => {
    const n = new Set(more ? lit : []);
    if (lit.has(p.from) && (more || lit.size === 1)) n.delete(p.from);
    else n.add(p.from);
    setLit(n);
  };
  const gains = (list: readonly Stretch[], by: number) => new Map(list.map((p) => {
    const v = Math.min(GAIN[1], Math.max(GAIN[0], p.gain + by));
    return [p.from, v];
  }));
  const turn = (by: number) => st.edit(setGains(s, c.id, gains(aim, by)), `gain${aim.map((p) => p.from).join()}`);
  useEffect(() => {
    const f = () => (sound.playing ? sound.stop() : play());
    const k = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey) return;
      const now = sound.now();
      const el = e.target as HTMLElement;
      const side = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      const slider = el.closest?.("[role=slider], input[type=range]");
      // The ruler moves the playhead by itself, from beat to beat; dials and faders have the arrows.
      if (slider && (e.key.startsWith("Arrow") || e.key.startsWith("Page")) && !(e.altKey && slider.classList.contains("ruler"))) return;
      const nearest = () => sel ?? pieces.slice(1).map((p) => p.from).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
      const none = () => st.say("There are no splice lines yet. M sets one at the playhead.", true);
      if (e.key === "Escape" && !st.view.guide && (sel !== null || lit.size)) {
        setSel(null);
        setLit(new Set());
      } else if (e.code === "KeyX" && e.altKey) {
        const near = nearest();
        if (near === undefined) none();
        else void magic(near);
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") swap(e.key === "ArrowDown" ? 1 : -1, e.altKey);
      else if (e.code === "KeyM") line(now);
      else if (e.code === "KeyL") setLoop(!loop);
      else if (e.key === "+" || e.key === "=") turn(e.altKey ? 0.1 : 0.5);
      else if (e.key === "-" || e.key === "−") turn(e.altKey ? -0.1 : -0.5);
      else if (e.key === "0") st.edit(setGains(s, c.id, new Map(aim.map((p) => [p.from, 0]))));
      else if (e.key === "Enter" && !el.closest?.("button, a, [role=slider]:not(.ruler)")) toggle(here, e.shiftKey);
      else if (e.key === "Delete" || e.key === "Backspace") {
        const near = nearest();
        if (near === undefined) none();
        else remove(near);
      } else if (e.code === "Comma" || e.code === "Period") {
        const p = pieces.find((x) => x.from === nearest());
        if (!p || !p.from) none();
        else st.edit(setFade(s, c.id, p.from, Math.min(longest(p.from), p.fadeIn + ((e.code === "Period" ? 1 : -1) * s.rate) / (e.altKey ? 1000 : 100))), `fade${p.from}`);
      } else if (side && e.altKey) {
        const near = nearest();
        if (near === undefined) none();
        else shift(near, near + Math.round((side * s.rate) / 100), "mark");
      } else if (side) {
        const m = pieces.map((p) => p.from);
        const to = side > 0 ? m.find((x) => x > now + 10) : [...m].reverse().find((x) => x < now - s.rate / 4);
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

  const marks = pieces.slice(1).map((p) => (draft.line?.[0] === p.from ? draft.line[1] : p.from));
  const xOf = (sample: number) => (sample - t.from) / t.per;
  /** Where a stretch has sound to show: nothing is drawn before it is there. */
  const sounds = (p: Stretch) => (loaded.get(p.file)?.runs ?? []).flatMap(([a, b]): [number, number][] => (b > p.from && a < p.to ? [[Math.max(a, p.from), Math.min(b, p.to)]] : []));
  /** Where in a stretch its gain pill starts: on its sound, clear of the crossfade, and in view. */
  const pill = (p: Stretch) => Math.max(6, xOf(Math.max(p.from, sounds(p)[0]?.[0] ?? p.from)) + 8, xOf(p.from) + p.fadeIn / 2 / t.per + 6);
  const pilled = (p: Stretch) => sounds(p).length > 0 && xOf(p.to) - pill(p) > 48;
  /** A crossfade as short as a cut has it is not drawn, only its line. */
  const drawn = (p: Stretch) => p.fadeIn > FADE * s.rate + 1 || !!p.magic || p.from === sel;
  const ref = useCanvas((g, w, h, col) => {
    const colour = col(`hue-${c.part.hue}`);
    const room = h - TOP - FOOT;
    const [high, off] = [room * tall.z, (room * tall.z - room) * tall.y];
    drawGrid(g, song, t, w, h, col);
    const edges = (i: number) => [xOf(i ? marks[i - 1]! : 0), xOf(marks[i] ?? end)] as const;
    pieces.forEach((p, i) => {
      const [x0, x1] = edges(i);
      if (x1 < 0 || x0 > w) return;
      g.fillStyle = colour;
      g.globalAlpha = lit.has(p.from) ? 0.3 : p.from === here.from ? 0.17 : 0.09;
      for (const [a, b] of sounds(p)) {
        const [l, r] = [Math.max(x0 + 1, xOf(a)), Math.min(x1 - 1, xOf(b))];
        if (r <= l) continue;
        g.beginPath();
        g.roundRect(l, 8, r - l, h - 12, 7);
        g.fill();
      }
      g.globalAlpha = 1;
      if (lit.has(p.from)) {
        g.strokeStyle = col("text");
        g.lineWidth = 2;
        g.beginPath();
        g.roundRect(x0 + 1, 8, x1 - x0 - 2, h - 12, 7);
        g.stroke();
      }
    });
    g.save();
    g.beginPath();
    g.rect(0, TOP, w, room);
    g.clip();
    // The part's notes behind the sound, to see where phrases begin.
    const keys = part.notes.map((n) => n.key);
    const [lo, hi] = [Math.min(...keys), Math.max(...keys)];
    const k = Math.min(26 * tall.z, (high - 10) / Math.max(1, hi - lo + 1));
    const top = TOP - off + (high - (hi - lo + 1) * k) / 2;
    g.fillStyle = col("text-3");
    g.globalAlpha = 0.6;
    for (const n of part.notes) {
      const x = xOf(n.start);
      if (x < w && x + n.length / t.per > 0) g.fillRect(x, top + (hi - n.key) * k, Math.max(2, n.length / t.per - 1), Math.max(2, k - 1));
    }
    g.fillStyle = colour;
    pieces.forEach((p, i) => {
      const [x0, x1] = edges(i);
      const l = loaded.get(p.file);
      if (l && x1 > 0 && x0 < w) wave(g, t, w, l.peaks, l.from, 2 * 10 ** (((matched.get(p.from) ?? 0) + p.gain) / 20), x0 + 2, x1 - 2, TOP - off + high / 2, high / 2);
    });
    g.restore();
    g.globalAlpha = 1;
    pieces.forEach((p, i) => {
      const [x0, x1] = edges(i);
      if (x1 < 0 || x0 > w) return;
      const f = c.files.find((x) => x.id === p.file)!;
      const l = loaded.get(p.file);
      const first = sounds(p)[0];
      g.save();
      g.beginPath();
      g.rect(Math.max(0, x0 + 4), 8, Math.max(0, x1 - Math.max(0, x0 + 4) - 4), h - 12);
      g.clip();
      g.fillStyle = col(first ? "text" : "text-3");
      g.font = "600 11.5px Manrope, sans-serif";
      g.textBaseline = "middle";
      g.fillText(`${f.tier} · ${names.get(p.file)}${!l ? ": reading" : first ? "" : ": nothing here"}`, Math.max(4, x0 + 9, first ? xOf(first[0]) + 9 : 0), 21);
      // The gain pill, where Michael Dawson has it.
      if (pilled(p)) {
        const at = pill(p) + x0 - xOf(p.from);
        g.fillStyle = col("bg");
        g.globalAlpha = 0.85;
        g.beginPath();
        g.roundRect(at, h - BAND, 44, 17, 8);
        g.fill();
        g.globalAlpha = 1;
        g.strokeStyle = col(p.gain ? "gold" : "outline");
        g.lineWidth = 1;
        g.stroke();
        g.fillStyle = col(p.gain ? "gold" : "text-2");
        g.font = "500 10.5px 'DM Mono', monospace";
        g.fillText(db(p.gain), at + 6, h - BAND + 9);
        if (x1 - at > 142) {
          g.fillStyle = col("text-2");
          g.fillText(`matched ${db(matched.get(p.from) ?? 0)}`, at + 50, h - BAND + 9);
        }
      }
      g.restore();
    });
    pieces.slice(1).forEach((p, i) => {
      const x = Math.round(xOf(marks[i]!));
      const on = p.from === sel;
      g.fillStyle = g.strokeStyle = col("gold");
      g.fillRect(x - (on ? 1.5 : 1), 0, on ? 3 : 2, h);
      g.beginPath();
      g.moveTo(x - 6, 0);
      g.lineTo(x + 6, 0);
      g.lineTo(x, 9);
      g.fill();
      if (!drawn(p)) return;
      // The crossfade: how long both are heard.
      const r = Math.max(4, p.fadeIn / 2 / t.per);
      g.lineWidth = 1.5;
      if (p.magic) {
        const ok = joined?.get(p.from);
        g.globalAlpha = 0.16;
        g.fillRect(x - r, 9, 2 * r, h - 15);
        g.globalAlpha = 1;
        if (ok && !ok.ok) g.setLineDash([3, 3]);
        g.strokeRect(x - r, 9, 2 * r, h - 15);
        g.setLineDash([]);
        g.font = "600 12px Manrope, sans-serif";
        g.textBaseline = "middle";
        g.fillText("✦", x + 5, TOP + 8);
        return;
      }
      g.beginPath();
      g.rect(x - r, h - BAND + 2, 2 * r, BAND - 8);
      g.moveTo(x - r, h - BAND + 2);
      g.lineTo(x + r, h - 6);
      g.moveTo(x + r, h - BAND + 2);
      g.lineTo(x - r, h - 6);
      g.stroke();
    });
  }, [song, part, c, t, tall, pieces, loaded, matched, here.from, lit, sel, draft, names, joined]);

  const zoneAt = (x: number, y: number): Zone => {
    const h = ref.current!.clientHeight;
    if (y > h - BAND) {
      const m = pieces.slice(1).map((p) => ({ at: p.from, far: Math.min(Math.abs(xOf(p.from) - x), Math.abs(Math.abs(xOf(p.from) - x) - p.fadeIn / 2 / t.per)) })).sort((a, b) => a.far - b.far)[0];
      if (m && m.far <= 9) return { z: "fade", at: m.at };
    }
    const near = pieces.slice(1).map((p) => p.from).sort((a, b) => Math.abs(xOf(a) - x) - Math.abs(xOf(b) - x))[0];
    if (near !== undefined && Math.abs(xOf(near) - x) <= 6) return { z: "line", at: near };
    const p = pieces.find((q) => x >= xOf(q.from) && x < xOf(q.to));
    if (!p) return { z: "none" };
    const at = pill(p);
    return y > h - BAND && x >= at && x <= at + 44 && pilled(p) ? { z: "gain", p } : { z: "stretch", p };
  };
  /** Lines are drawn to beats and to the notes' starts when near. */
  const magnet = (x: number, off: boolean) => {
    if (off) return Math.round(x);
    const near = [onBeat(song, x), ...part.notes.map((n) => n.start)].sort((a, b) => Math.abs(a - x) - Math.abs(b - x))[0]!;
    return Math.round(Math.abs(near - x) / t.per <= 7 ? near : x);
  };
  const drag = useRef<{ readonly zone: Zone; readonly x: number; readonly y: number; readonly list: readonly Stretch[]; readonly at: number; moved: boolean } | null>(null);
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [x, y] = [e.nativeEvent.offsetX, e.nativeEvent.offsetY];
    const d = drag.current;
    if (!d) {
      const z = zoneAt(x, y);
      e.currentTarget.style.cursor = { line: "ew-resize", fade: CURSORS.xfade, gain: CURSORS.gain, stretch: "pointer", none: "default" }[z.z];
      if (z.z !== zone.z) setZone(z);
      return;
    }
    if (!d.moved && Math.hypot(x - d.x, y - d.y) < 3) return;
    d.moved = true;
    const z = d.zone;
    if (z.z === "line") setDraft({ line: [z.at, Math.max(0, magnet(d.at + (x - d.x) * t.per, cmd(e)))] });
    else if (z.z === "fade") {
      setDraft({ fade: [z.at, Math.round(Math.min(longest(z.at), Math.max(s.rate / 500, 2 * Math.abs(x - xOf(z.at)) * t.per)))] });
    } else if (z.z === "gain") {
      const by = (d.y - y) * 0.12 * (e.altKey ? 0.25 : 1);
      setDraft({ gains: new Map([...gains(d.list, by)].map(([k, v]) => [k, Math.abs(v) < 0.5 && !e.altKey ? 0 : v])) });
    }
  };
  useCancel(() => !!drag.current, () => {
    drag.current = null;
    setDraft({});
  });
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const [x, y] = [e.nativeEvent.offsetX, e.nativeEvent.offsetY];
    const z = zoneAt(x, y);
    const p = z.z === "gain" ? z.p : null;
    drag.current = { zone: z, x, y, moved: false, at: z.z === "line" ? z.at : 0, list: p ? (lit.has(p.from) ? high : [p]) : [] };
  };
  const up = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const z = d.zone;
    if (d.moved) {
      if (draft.line) shift(...draft.line);
      if (draft.fade) st.edit(setFade(s, c.id, ...draft.fade));
      if (draft.gains) st.edit(setGains(s, c.id, draft.gains));
      setDraft({});
    } else if (z.z === "stretch") {
      setSel(null);
      toggle(z.p, e.shiftKey);
      if (!sound.playing) sound.seek(t.from + d.x * t.per);
      tick((n) => n + 1);
    } else if (z.z === "gain" && e.altKey) st.edit(setGains(s, c.id, new Map(d.list.map((p) => [p.from, 0]))));
    else if (z.z === "fade" && e.altKey) st.edit(setFade(s, c.id, z.at, FADE * s.rate));
    else if (z.z === "fade" || z.z === "line") setSel(z.at);
  };
  // ⇧ and two fingers up or down over a stretch turn it up or down while it plays: one step when they rest.
  const wheel = useRef<{ gains: ReadonlyMap<number, number>; id: ReturnType<typeof setTimeout> } | null>(null);
  const settle = () => {
    const w = wheel.current;
    if (!w) return;
    clearTimeout(w.id);
    wheel.current = null;
    setDraft({});
    st.edit(setGains(st.s, c.id, w.gains));
  };
  // Undone, or the window closed, before the fingers rested: it is an edit all the same.
  useEffect(() => {
    st.settle = settle;
    return () => {
      settle();
      st.settle = null;
    };
  }, []);
  const roll = useRef<(e: WheelEvent) => void>(() => {});
  roll.current = (e) => {
    e.preventDefault();
    if (cmd(e)) return zoom(e.deltaY, e.clientX);
    // With ⇧ held the system may turn up and down into sideways.
    const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    const pad = wheelKind(e) === "trackpad" || (e.shiftKey && Math.abs(d) < 50);
    if (!e.shiftKey) {
      if (e.altKey) {
        // Round the pointer, as the time axis does.
        const room = ref.current!.clientHeight - TOP - FOOT;
        setTall((v) => {
          const z = Math.min(8, Math.max(1, v.z * Math.exp(-Math.max(-60, Math.min(60, d)) * 0.008)));
          const [y, off] = [Math.min(room, Math.max(0, e.offsetY - TOP)), (v.z - 1) * room * v.y];
          return { z, y: z <= 1.001 ? 0.5 : Math.min(1, Math.max(0, ((off + y) * (z / v.z) - y) / ((z - 1) * room))) };
        });
        return;
      }
      // A notched wheel zooms, as on Michael Dawson's Deck; a trackpad moves the view both ways.
      if (!pad) return zoom(e.deltaY, e.clientX);
      if (e.deltaX) setTime({ ...t, from: t.from + e.deltaX * t.per });
      if (e.deltaY) setTall((v) => (v.z <= 1 ? v : { ...v, y: Math.min(1, Math.max(0, v.y + e.deltaY / ((v.z - 1) * (ref.current!.clientHeight - TOP - FOOT)))) }));
      return;
    }
    const z = zoneAt(e.offsetX, e.offsetY);
    if (z.z === "none" || drag.current) return;
    const under = pieces.find((p) => e.offsetX >= xOf(p.from) && e.offsetX < xOf(p.to));
    if (!under) return;
    // Fingers moving up make it louder: on a trackpad the page's own direction, on a wheel the other.
    const by = (pad ? d : -Math.sign(d) * 8) * 0.06 * (e.altKey ? 0.25 : 1);
    const list = (lit.has(under.from) ? high : [under]).map((p) => ({ ...p, gain: wheel.current?.gains.get(p.from) ?? p.gain }));
    const next = new Map([...(wheel.current?.gains ?? []), ...gains(list, by)]);
    if (wheel.current) clearTimeout(wheel.current.id);
    wheel.current = {
      gains: next,
      id: setTimeout(settle, 260),
    };
    setDraft({ gains: next });
  };
  useEffect(() => {
    const el = ref.current!;
    const f = (e: WheelEvent) => roll.current(e);
    el.addEventListener("wheel", f, { passive: false });
    return () => el.removeEventListener("wheel", f);
  }, []);

  const first = aim[0]!;
  const file = c.files.find((f) => f.id === first.file)!;
  const put = (which: "backing" | "lead", f: Partial<Fader>, k: string) => st.edit(setSong(st.s, song.id, { mix: { ...mix, [which]: { ...mix[which], ...f } } }, `Set ${which} ${k}`), `${which}${k}`);
  return (
    <Window guide="splicer" title={`Splicer: ${c.name}`} className="lead" onClose={() => st.show({ lead: null })}>
      <div className="bar" style={{ "--hue": hue(c.part.hue) } as React.CSSProperties}>
        <button type="button" className="btn" data-guide="lead-play" aria-pressed={playing} onClick={() => (sound.playing ? sound.stop() : play())}>{playing ? "Stop" : "Play"} <kbd>Space</kbd></button>
        <button type="button" className="btn" data-guide="splice-here" onClick={() => line(sound.now())}>Splice here <kbd>M</kbd></button>
        <button type="button" className="btn" data-guide="loop" aria-pressed={loop} title="Goes round the highlighted stretches" onClick={() => setLoop(!loop)}>Loop highlight <kbd>L</kbd></button>
        <button type="button" className="btn" data-guide="fit" onClick={() => {
          fit();
          setTall({ z: 1, y: 0.5 });
        }}>Fit</button>
        <Clock />
        <span className="grow" />
        {stale && <span className="stale" data-guide="read-again"><FlagIcon /> Out of date: the notes have changed <button type="button" className="btn small" disabled={!!st.task} onClick={() => void st.analyse()}>Read again</button></span>}
        {missing > 0 && <button type="button" className="btn primary" data-guide="lead-render" disabled={!!st.task} title="Until then you hear the recordings as they are, at one loudness" onClick={() => void st.renderLead(c)}>Render lead</button>}
      </div>
      <div className="lead-main">
        <div className="lead-body">
          <div ref={bind}><Ruler song={song} t={t} /></div>
          {!!song.chords?.length && <ChordLane song={written} groove={groove} t={t} still />}
          <div className="lead-canvas" data-guide="lead-lane">
            <canvas ref={ref} data-testid="lead" role="img" data-guide={{ line: "lead-line", fade: "lead-fade", gain: "lead-gain", stretch: "lead-stretch", none: "lead-lane" }[zone.z]} aria-label={`${pieces.length} stretches, ${high.length || "none"} highlighted; ${names.get(first.file)}, gain ${db(first.gain)} dB`}
              onPointerDown={down} onPointerMove={move} onPointerUp={up}
              onPointerLeave={() => setZone({ z: "none" })}
              onPointerCancel={() => {
                drag.current = null;
                setDraft({});
              }}
              onDoubleClick={(e) => {
                const z = zoneAt(e.nativeEvent.offsetX, e.nativeEvent.offsetY);
                // At its foot too, right on the line, where the crossfade is dragged.
                if (z.z === "line" || (z.z === "fade" && Math.abs(xOf(z.at) - e.nativeEvent.offsetX) <= 6)) remove(z.at);
                else if (z.z === "stretch") line(magnet(t.from + e.nativeEvent.offsetX * t.per, cmd(e)));
              }} />
            <Playhead t={t} />
          </div>
          {backing && <Under key={song.id} song={written} t={t} bed={bed} state={bed ? "" : track ? ": cannot be read" : ": reading"} listen={listen} />}
        </div>
        <aside className="mixer" aria-label="Listening" data-guide="lead-mixer">
          {backing && <Strip name="Backing" f={mix.backing} set={(f, k) => put("backing", f, k)} off={!bed} />}
          <Strip name="Lead" f={mix.lead} set={(f, k) => put("lead", f, k)} />
          <div ref={bedside} className="bed">
            {backing ? (
              <>
                {typeof track === "string" && <p>{track}</p>}
                <Num label="Starts at, s" guide="back-start" value={backing.at / s.rate} min={-3600} max={3600} digits={3} step={0.01} onChange={(v) => st.edit(setSong(s, song.id, { backing: { ...backing, at: Math.round(v * s.rate) } }, "Move backing track"))} />
                <div className="row"><button type="button" className="btn small" data-guide="back-add" onClick={() => void st.addBacking(song.id)}>Change</button><button type="button" className="btn small" data-guide="back-remove" onClick={() => st.edit(setSong(s, song.id, { backing: null }, "Remove backing track"))}>Remove</button></div>
              </>
            ) : <button type="button" className="btn small" data-guide="back-add" onClick={() => void st.addBacking(song.id)}>Add backing track</button>}
          </div>
        </aside>
      </div>
      {chosen ? (
        <div className="lead-strip" role="toolbar" aria-label="Splice line" data-guide="splice-strip">
          <b>{placeName(song, chosen.from, s.rate)}</b>
          <Num label="Crossfade" guide="splice-length" unit="ms" value={(chosen.fadeIn / s.rate) * 1000} min={2} max={(longest(chosen.from) / s.rate) * 1000} step={5} onChange={(v) => st.edit(setFade(s, c.id, chosen.from, (v / 1000) * s.rate))} />
          <button type="button" className="btn small" data-guide="splice-short" onClick={() => st.edit(chosen.magic ? setMagic(s, c.id, chosen.from, null) : setFade(s, c.id, chosen.from, FADE * s.rate))}>10 ms</button>
          <button type="button" className="btn small" data-guide="splice-magic" aria-pressed={!!chosen.magic} onClick={() => void magic(chosen.from)}>✦ Magic crossfade <kbd>⌥X</kbd></button>
          {chosen.magic && <>
            {(["pitch", "phase", "blend"] as const).map((k) => <label key={k} className="check" data-guide={`magic-${k}`}><input type="checkbox" checked={chosen.magic![k]} onChange={(e) => st.edit(setMagic(s, c.id, chosen.from, { [k]: e.target.checked } as Partial<Magic>))} /> {k[0]!.toUpperCase() + k.slice(1)}</label>)}
            <Num label="Slide at most" guide="magic-cap" unit="ms" digits={1} step={0.5} min={0} max={20} value={chosen.magic.cap} onChange={(cap) => st.edit(setMagic(s, c.id, chosen.from, { cap }))} />
            <span className="n" data-testid="magic" data-guide="magic-result">{told(joined?.get(chosen.from), s.rate, ready)}</span>
          </>}
          <span className="grow" />
          <button type="button" className="btn small quiet" data-guide="splice-remove" onClick={() => remove(chosen.from)}>Remove line <kbd>⌫</kbd></button>
        </div>
      ) : <p className="lead-hint" data-guide="splice-hint">{HINTS[zone.z] || "For listening only: the faders, their EQ and the backing track never reach a stem."}</p>}
      <div className="lead-now" aria-live="polite" data-guide="lead-now">
        <span className="tier" data-tier={file.tier}>{file.tier}</span>
        <b data-testid="take">{names.get(first.file)}</b>
        <span className="n">score {file.score.toFixed(2)}</span>
        <span>{high.length > 1 ? `${high.length} stretches highlighted` : `${placeName(song, first.from, s.rate)} to ${placeName(song, first.to, s.rate)}`}</span>
        <span className="n" data-testid="gain">matched {db(matched.get(first.from) ?? 0)}, gain {db(first.gain)} dB</span>
        <span className="grow" />
        <button type="button" className="btn small" data-guide="swap-best" onClick={() => swap(-1, false)}>↑ Tier 1</button>
        <button type="button" className="btn small" data-guide="swap-best" onClick={() => swap(1, false)}>↓ Tier 1 <kbd>{best.length}</kbd></button>
        <button type="button" className="btn small" data-guide="swap-others" onClick={() => swap(-1, true)}>⌥↑ Others</button>
        <button type="button" className="btn small" data-guide="swap-others" onClick={() => swap(1, true)}>⌥↓ Others <kbd>{c.files.length - best.length}</kbd></button>
      </div>
    </Window>
  );
}

/** One fader with three EQ dials. */
function Strip({ name, f, set, off = false }: { name: string; f: Fader; set: (f: Partial<Fader>, k: string) => void; off?: boolean }) {
  const level = f.level <= -60 ? "off" : `${db(f.level)} dB`;
  return (
    <div className="fader" role="group" aria-label={name} data-off={off || undefined} data-guide="lead-strip">
      <h3>{name}</h3>
      {(["high", "mid", "low"] as const).map((k) => <Dial key={k} small guide={`eq-${k}`} label={`${k[0]!.toUpperCase()}${k.slice(1)}`} value={f[k]} min={-15} max={15} step={0.5} rest={0} text={db(f[k])} onChange={(v) => set({ [k]: v }, k)} />)}
      <input type="range" data-guide="lead-level" aria-label={`${name} level`} aria-valuetext={level} min={-60} max={12} step={0.5} value={f.level} onDoubleClick={() => set({ level: 0 }, "level")} onChange={(e) => set({ level: Number(e.target.value) }, "level")} />
      <output>{level}</output>
    </div>
  );
}

/** What a Magic crossfade came to, in words. */
function told(r: Join | undefined, rate: number, ready: boolean): string {
  if (!r) return ready ? "Joining" : "Render lead to hear it; a plain 10 ms cut until then";
  if (!r.ok) return `Plain 10 ms cut: ${r.reason}`;
  const cents = (v: number) => `${Math.abs(v).toFixed(1)} ¢`;
  return `${cents(r.cents)} apart, now ${cents(r.left)}. Slid ${((r.shift / rate) * 1000).toFixed(1).replace("-", "−")} ms${r.capped ? ", as far as it may" : ""}. ${Math.round(r.alike * 100)} % alike.`;
}

/** The backing track under the leads: for listening, so nothing holds it to the notes or the lines. */
function Under({ song, t, bed, state, listen }: { song: Song; t: Time; bed: BackingTrack | null; state: string; listen: (el: HTMLElement) => () => void }) {
  const st = useStore();
  const backing = song.backing!;
  const [draft, setDraft] = useState<number | null>(null);
  const drag = useRef<{ readonly x: number; readonly at: number } | null>(null);
  const at = draft ?? backing.at;
  const ref = useCanvas((g, w, h, col) => {
    const x = (at - t.from) / t.per;
    if (bed) {
      g.fillStyle = col("surface-2");
      g.beginPath();
      g.roundRect(x, 2, bed.buffer.length / t.per, h - 4, 5);
      g.fill();
      g.fillStyle = col("text-3");
      wave(g, t, w, bed.peaks, at, 1, x, x + bed.buffer.length / t.per, h / 2 + 5, h / 2 - 9);
    }
    g.fillStyle = col("text-2");
    g.font = "600 11px Manrope, sans-serif";
    g.textBaseline = "middle";
    g.fillText(`${backing.name}${state}`, Math.max(8, x + 8), 11);
  }, [t, bed, at, backing.name, state]);
  useEffect(() => listen(ref.current!), [listen]);
  const stop = () => {
    drag.current = null;
    setDraft(null);
  };
  useCancel(() => !!drag.current, stop);
  return (
    <canvas ref={ref} className="under" role="img" data-testid="backing" data-guide="back-lane" aria-label={`Backing track ${backing.name}, starts at ${(backing.at / st.s.rate).toFixed(2)} s`} title="Drag to line it up. It is for listening only."
      onPointerDown={(e) => {
        if (e.button !== 0 || !bed) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, at: backing.at };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d && (draft !== null || Math.abs(e.clientX - d.x) > 2)) setDraft(Math.round(d.at + (e.clientX - d.x) * t.per * (e.altKey ? 0.1 : 1)));
      }}
      onPointerUp={() => {
        if (drag.current && draft !== null) st.edit(setSong(st.s, song.id, { backing: { ...backing, at: draft } }, "Move backing track"));
        stop();
      }}
      onPointerCancel={stop} />
  );
}
