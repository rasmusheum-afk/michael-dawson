// The lead window: one category as a single channel on the timeline, its MIDI behind the takes.
// Splice lines divide the song; ↑ and ↓ go through the takes of the highlighted stretches, or of the
// one under the playhead. Every take is brought to one loudness within its stretch, and turned up or
// down from there with two fingers. The grammar, the cursors and the pill are Michael Dawson's
// Smart tool's: the zone under the pointer decides the drag.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addMark, compOf, FADE, FLAT, GAIN, moveMark, onBeat, playedPart, playedSong, removeMark, setFade, setGains, setSong, setTake, songLength, takesFor, type Category, type Fader, type Stretch } from "@md/ledley";
import { CURSORS } from "../../../../packages/ui/src/deck/zones.ts";
import { wheelKind } from "../../../../packages/ui/src/deck/wheel.ts";
import { PEAK } from "../work/jobs.ts";
import type { Heard, Mix } from "../work/sound.ts";
import { reasonOf, type BackingTrack } from "../work/store.ts";
import { cmd, Dial, drawGrid, FlagIcon, hue, Num, placeName, Playhead, Ruler, sound, typing, useCancel, useCanvas, usePlaying, useStay, useStore, useTime, Window } from "./kit.tsx";
import { ChordLane, Clock } from "./Timeline.tsx";

type Loaded = { readonly from: number; readonly x: Float32Array<ArrayBuffer>; readonly peaks: Float32Array<ArrayBuffer>; readonly powers: Float64Array<ArrayBuffer>; /** What it was read from, and where it lies: any other is read again. */ readonly key: string };
type Zone = { readonly z: "line" | "fade"; readonly at: number } | { readonly z: "gain" | "stretch"; readonly p: Stretch } | { readonly z: "backing" } | { readonly z: "none" };

/** Heights in pixels: the backing track's lane, the band a gain pill or crossfade is taken in. */
const UNDER = 60;
const BAND = 26;
const HINTS: Record<Zone["z"], string> = {
  none: "",
  stretch: "Click highlights, again lets go, ⇧ adds. ↑ ↓ change the take. Two fingers up or down change its gain. Double-click sets a splice line.",
  line: "Drag the splice line. ⌘ turns the magnet off. Double-click takes it away.",
  fade: "Drag away from the line for a longer crossfade, toward it for a shorter one, or press . and , ⌥-click sets 10 ms.",
  gain: "Drag up or down to change the gain, with ⌥ finer. ⌥-click sets 0 dB.",
  backing: "Drag to line the backing track up. ⌘ turns the magnet off.",
};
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
  const { t, bind, listen, fit } = useTime(end, c.id);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, Loaded>>(new Map());
  const [loop, setLoop] = useState(true);
  const [lit, setLit] = useState<ReadonlySet<number>>(new Set());
  const [zone, setZone] = useState<Zone>({ z: "none" });
  const [, tick] = useState(0);
  const playing = usePlaying();
  const set = s.categories[c.id];
  /** What a drag has changed so far; it becomes an edit when let go. */
  const [draft, setDraft] = useState<{ readonly line?: readonly [number, number]; readonly fade?: readonly [number, number]; readonly gains?: ReadonlyMap<number, number>; readonly backing?: number }>({});
  const kept = useMemo(() => compOf(c, set, end, s.rate), [c, set, end, s.rate]);
  const pieces = useMemo(() => {
    if (!draft.gains && !draft.fade) return kept;
    return kept.map((p) => ({ ...p, gain: draft.gains?.get(p.from) ?? p.gain, ...(draft.fade?.[0] === p.from ? { fadeIn: draft.fade[1] } : {}), ...(draft.fade?.[0] === p.to ? { fadeOut: draft.fade[1] } : {}) }));
  }, [kept, draft]);
  const names = useMemo(() => new Map(s.files.map((f) => [f.id, f.name])), [s.files]);
  const plan = st.plan(c);
  const firsts = useMemo(() => new Map(plan.files.map((f) => [f.id, f.first])), [plan]);
  const best = takesFor(c, false);
  const missing = best.filter((id) => !st.renders.has(firsts.get(id)!)).length;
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
          n.set(id, { ...r, key });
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
  const heard = useMemo(() => pieces.flatMap((p): Heard[] => {
    const l = loaded.get(p.file);
    return l ? [{ x: l.x, from: l.from, start: p.from, end: p.to, gain: matched.get(p.from)! + p.gain, fadeIn: p.fadeIn, fadeOut: p.fadeOut }] : [];
  }), [pieces, loaded, matched]);
  useEffect(() => sound.change(heard), [heard]);
  useEffect(() => () => sound.stop(), []);

  // The backing track and the two faders.
  const mix: Mix = useMemo(() => ({ backing: song.mix?.backing ?? FLAT, lead: song.mix?.lead ?? FLAT }), [song.mix]);
  useEffect(() => sound.mix(mix), [mix]);
  const [track, setTrack] = useState<BackingTrack | string | null>(null);
  const backing = song.backing ?? null;
  const under = draft.backing ?? backing?.at ?? 0;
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
  useEffect(() => {
    if (sound.playing) play();
  }, [bed, backing?.at]);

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
    if (!list.length) return st.say(others ? "There are no other tiers in this category." : "There are no tier 1 takes.", true);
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
    if (st.edit(addMark(s, c.id, x))) setLit(new Set());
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
      const nearest = () => pieces.slice(1).map((p) => p.from).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
      const none = () => st.say("There are no splice lines yet. M sets one at the playhead.", true);
      if (e.key === "ArrowUp" || e.key === "ArrowDown") swap(e.key === "ArrowDown" ? 1 : -1, e.altKey);
      else if (e.code === "KeyM") line(now);
      else if (e.code === "KeyL") setLoop(!loop);
      else if (e.key === "+" || e.key === "=") turn(e.altKey ? 0.1 : 0.5);
      else if (e.key === "-" || e.key === "−") turn(e.altKey ? -0.1 : -0.5);
      else if (e.key === "0") st.edit(setGains(s, c.id, new Map(aim.map((p) => [p.from, 0]))));
      else if (e.key === "Enter" && !el.closest?.("button, a, [role=slider]:not(.ruler)")) toggle(here, e.shiftKey);
      else if (e.key === "Delete" || e.key === "Backspace") {
        const near = nearest();
        if (near === undefined) none();
        else if (st.edit(removeMark(s, c.id, near))) setLit(new Set());
      } else if (e.code === "Comma" || e.code === "Period") {
        const p = pieces.find((x) => x.from === nearest());
        if (!p || !p.from) none();
        else st.edit(setFade(s, c.id, p.from, Math.min(longest(p.from), p.fadeIn + ((e.code === "Period" ? 1 : -1) * s.rate) / (e.altKey ? 1000 : 100))), `fade${p.from}`);
      } else if (side && e.altKey) {
        const near = nearest();
        if (near === undefined) none();
        else if (st.edit(moveMark(s, c.id, near, near + (side * s.rate) / 100), "mark") && lit.has(near)) setLit(new Set([...lit].map((x) => (x === near ? near + (side * s.rate) / 100 : x))));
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
  /** Where in a stretch its gain pill starts: clear of the crossfade, and in view. */
  const pill = (p: Stretch) => Math.max(6, xOf(p.from) + Math.max(8, p.fadeIn / 2 / t.per + 6));
  const low = backing ? UNDER : 0;
  const ref = useCanvas((g, w, all, col) => {
    const colour = col(`hue-${c.part.hue}`);
    const h = all - low;
    drawGrid(g, song, t, w, all, col);
    pieces.forEach((p, i) => {
      const [x0, x1] = [xOf(i ? marks[i - 1]! : 0), xOf(marks[i] ?? end)];
      if (x1 < 0 || x0 > w) return;
      g.globalAlpha = lit.has(p.from) ? 0.3 : p.from === here.from ? 0.17 : 0.09;
      g.fillStyle = colour;
      g.beginPath();
      g.roundRect(x0 + 1, 8, x1 - x0 - 2, h - 12, 7);
      g.fill();
      if (lit.has(p.from)) {
        g.globalAlpha = 1;
        g.strokeStyle = col("text");
        g.lineWidth = 2;
        g.stroke();
      }
    });
    // The part's notes behind the sound, to see where phrases begin.
    const keys = part.notes.map((n) => n.key);
    const [lo, hi] = [Math.min(...keys), Math.max(...keys)];
    const k = Math.min(26, (h - 70) / Math.max(1, hi - lo + 1));
    const top = 34 + (h - 66 - (hi - lo + 1) * k) / 2;
    g.fillStyle = col("text-3");
    g.globalAlpha = 0.6;
    for (const n of part.notes) {
      const x = xOf(n.start);
      if (x < w && x + n.length / t.per > 0) g.fillRect(x, top + (hi - n.key) * k, Math.max(2, n.length / t.per - 1), Math.max(2, k - 1));
    }
    const mid = 30 + (h - 60) / 2;
    const amp = (h - 60) / 2;
    const wave = (peaks: Float32Array, from: number, gain: number, x0: number, x1: number, y: number, a: number) => {
      g.beginPath();
      for (let x = Math.max(0, Math.ceil(x0)); x < Math.min(w, x1); x++) {
        const q = (t.from + x * t.per - from) / PEAK;
        let v = 0;
        for (let j = Math.max(0, Math.floor(q)); j <= q + t.per / PEAK && j < peaks.length; j++) v = Math.max(v, peaks[j]!);
        const r = Math.max(0.5, Math.min(1, v * gain) * a);
        g.rect(x, y - r, 1, 2 * r);
      }
      g.fill();
    };
    pieces.forEach((p, i) => {
      const [x0, x1] = [xOf(i ? marks[i - 1]! : 0), xOf(marks[i] ?? end)];
      if (x1 < 0 || x0 > w) return;
      const f = c.files.find((x) => x.id === p.file)!;
      const l = loaded.get(p.file);
      const auto = matched.get(p.from) ?? 0;
      g.globalAlpha = 0.6;
      g.fillStyle = colour;
      if (l) wave(l.peaks, l.from, 2 * 10 ** ((auto + p.gain) / 20), x0 + 2, x1 - 2, mid, amp);
      g.globalAlpha = 1;
      const left = Math.max(4, x0 + 9);
      g.save();
      g.beginPath();
      g.rect(Math.max(0, x0 + 4), 8, Math.max(0, x1 - Math.max(0, x0 + 4) - 4), h - 12);
      g.clip();
      g.fillStyle = col("text");
      g.font = "600 11.5px Manrope, sans-serif";
      g.textBaseline = "middle";
      g.fillText(`${f.tier} · ${names.get(p.file)}${l ? "" : " (reading)"}`, left, 21);
      // The gain pill, where Michael Dawson has it.
      const at = pill(p) + x0 - xOf(p.from);
      if (x1 - at > 48) {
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
        if (l && x1 - at > 142) {
          g.fillStyle = col("text-2");
          g.fillText(`matched ${db(auto)}`, at + 50, h - BAND + 9);
        }
      }
      g.restore();
    });
    pieces.slice(1).forEach((p, i) => {
      const x = Math.round(xOf(marks[i]!));
      g.fillStyle = g.strokeStyle = col("gold");
      g.fillRect(x - 1, 0, 2, h);
      g.beginPath();
      g.moveTo(x - 6, 0);
      g.lineTo(x + 6, 0);
      g.lineTo(x, 9);
      g.fill();
      // The crossfade: how long both are heard.
      const r = Math.max(4, p.fadeIn / 2 / t.per);
      g.lineWidth = 1.5;
      g.beginPath();
      g.rect(x - r, h - BAND + 2, 2 * r, BAND - 8);
      g.moveTo(x - r, h - BAND + 2);
      g.lineTo(x + r, h - 6);
      g.moveTo(x + r, h - BAND + 2);
      g.lineTo(x - r, h - 6);
      g.stroke();
    });
    if (backing) {
      g.fillStyle = col("surface-1");
      g.fillRect(0, h, w, low);
      g.fillStyle = col("line-2");
      g.fillRect(0, h, w, 1);
      g.fillStyle = col("text-3");
      if (bed) wave(bed.peaks, under, 1, xOf(under), xOf(under + bed.buffer.length), h + low / 2 + 4, low / 2 - 8);
      g.fillStyle = col("text");
      g.font = "600 11.5px Manrope, sans-serif";
      g.fillText(`${backing.name}${bed ? "" : track ? "" : " (reading)"}`, Math.max(8, xOf(under) + 8), h + 12);
    }
  }, [song, part, c, t, pieces, loaded, matched, here.from, lit, draft, names, bed, under, low, track]);
  useEffect(() => listen(ref.current!), [listen]);

  const zoneAt = (x: number, y: number): Zone => {
    const h = ref.current!.clientHeight - low;
    if (y > h) return { z: "backing" };
    if (y > h - BAND) {
      const m = pieces.slice(1).map((p) => ({ at: p.from, far: Math.min(Math.abs(xOf(p.from) - x), Math.abs(Math.abs(xOf(p.from) - x) - p.fadeIn / 2 / t.per)) })).sort((a, b) => a.far - b.far)[0];
      if (m && m.far <= 9) return { z: "fade", at: m.at };
    }
    const near = pieces.slice(1).map((p) => p.from).sort((a, b) => Math.abs(xOf(a) - x) - Math.abs(xOf(b) - x))[0];
    if (near !== undefined && Math.abs(xOf(near) - x) <= 6) return { z: "line", at: near };
    const p = pieces.find((q) => x >= xOf(q.from) && x < xOf(q.to));
    if (!p) return { z: "none" };
    const at = pill(p);
    return y > h - BAND && x >= at && x <= at + 44 && xOf(p.to) - at > 48 ? { z: "gain", p } : { z: "stretch", p };
  };
  /** Lines and tracks are drawn to beats and to the notes' starts when near. */
  const magnet = (x: number, off: boolean, notes: boolean) => {
    if (off) return Math.round(x);
    const near = [onBeat(song, x), ...(notes ? part.notes.map((n) => n.start) : [])].sort((a, b) => Math.abs(a - x) - Math.abs(b - x))[0]!;
    return Math.round(Math.abs(near - x) / t.per <= 7 ? near : x);
  };
  const drag = useRef<{ readonly zone: Zone; readonly x: number; readonly y: number; readonly list: readonly Stretch[]; readonly at: number; moved: boolean } | null>(null);
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [x, y] = [e.nativeEvent.offsetX, e.nativeEvent.offsetY];
    const d = drag.current;
    if (!d) {
      const z = zoneAt(x, y);
      e.currentTarget.style.cursor = { line: "ew-resize", fade: CURSORS.xfade, gain: CURSORS.gain, stretch: "pointer", backing: "grab", none: "default" }[z.z];
      if (z.z !== zone.z) setZone(z);
      return;
    }
    if (!d.moved && Math.hypot(x - d.x, y - d.y) < 3) return;
    d.moved = true;
    const z = d.zone;
    if (z.z === "line") setDraft({ line: [z.at, Math.max(0, magnet(d.at + (x - d.x) * t.per, cmd(e), true))] });
    else if (z.z === "fade") {
      setDraft({ fade: [z.at, Math.round(Math.min(longest(z.at), Math.max(s.rate / 500, 2 * Math.abs(x - xOf(z.at)) * t.per)))] });
    } else if (z.z === "gain") {
      const by = (d.y - y) * 0.12 * (e.altKey ? 0.25 : 1);
      setDraft({ gains: new Map([...gains(d.list, by)].map(([k, v]) => [k, Math.abs(v) < 0.5 && !e.altKey ? 0 : v])) });
    } else if (z.z === "backing") setDraft({ backing: magnet(d.at + (x - d.x) * t.per, cmd(e), false) });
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
    drag.current = { zone: z, x, y, moved: false, at: z.z === "line" ? z.at : under, list: p ? (lit.has(p.from) ? high : [p]) : [] };
  };
  const up = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const z = d.zone;
    if (d.moved) {
      if (draft.line && st.edit(moveMark(s, c.id, ...draft.line)) && lit.has(draft.line[0])) setLit(new Set([...lit].map((v) => (v === draft.line![0] ? draft.line![1] : v))));
      if (draft.fade) st.edit(setFade(s, c.id, ...draft.fade));
      if (draft.gains) st.edit(setGains(s, c.id, draft.gains));
      if (draft.backing !== undefined && backing) st.edit(setSong(s, song.id, { backing: { ...backing, at: draft.backing } }, "Move backing track"));
      setDraft({});
    } else if (z.z === "stretch") {
      toggle(z.p, e.shiftKey);
      if (!sound.playing) sound.seek(t.from + d.x * t.per);
      tick((n) => n + 1);
    } else if (z.z === "gain" && e.altKey) st.edit(setGains(s, c.id, new Map(d.list.map((p) => [p.from, 0]))));
    else if (z.z === "fade" && e.altKey) st.edit(setFade(s, c.id, z.at, FADE * s.rate));
  };
  // Two fingers up or down over a stretch turn it up or down while it plays: one step when they rest.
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
    if (cmd(e) || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    e.preventDefault();
    const z = zoneAt(e.offsetX, e.offsetY);
    if (z.z === "none" || z.z === "backing" || drag.current) return;
    const under = pieces.find((p) => e.offsetX >= xOf(p.from) && e.offsetX < xOf(p.to));
    if (!under) return;
    // Fingers moving up make it louder: on a trackpad the page's own direction, on a wheel the other.
    const by = (wheelKind(e) === "trackpad" ? e.deltaY : -Math.sign(e.deltaY) * 8) * 0.06 * (e.altKey ? 0.25 : 1);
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
    <Window title={`Lead: ${c.name}`} className="lead" onClose={() => st.show({ lead: null })}>
      <div className="bar" style={{ "--hue": hue(c.part.hue) } as React.CSSProperties}>
        <button type="button" className="btn" aria-pressed={playing} onClick={() => (sound.playing ? sound.stop() : play())}>{playing ? "Stop" : "Play"} <kbd>Space</kbd></button>
        <button type="button" className="btn" onClick={() => line(sound.now())}>Splice here <kbd>M</kbd></button>
        <button type="button" className="btn" aria-pressed={loop} title="Goes round the highlighted stretches" onClick={() => setLoop(!loop)}>Loop highlight <kbd>L</kbd></button>
        <button type="button" className="btn" onClick={fit}>Fit</button>
        <Clock />
        <span className="grow" />
        {stale && <span className="stale"><FlagIcon /> Out of date: the notes have changed <button type="button" className="btn small" disabled={!!st.task} onClick={() => void st.analyse()}>Read again</button></span>}
        {missing > 0 && <button type="button" className="btn primary" disabled={!!st.task} title="Until then you hear the recordings as they are, at one loudness" onClick={() => void st.renderLead(c)}>{missing === 1 ? "Render the best take" : `Render the ${missing} best takes`}</button>}
      </div>
      <div className="lead-main">
        <div className="lead-body">
          <div ref={bind}><Ruler song={song} t={t} /></div>
          {!!song.chords?.length && <ChordLane song={written} groove={groove} t={t} still />}
          <div className="lead-canvas">
            <canvas ref={ref} data-testid="lead" role="img" aria-label={`${pieces.length} stretches, ${high.length || "none"} highlighted; ${names.get(first.file)}, gain ${db(first.gain)} dB`}
              onPointerDown={down} onPointerMove={move} onPointerUp={up}
              onPointerLeave={() => setZone({ z: "none" })}
              onPointerCancel={() => {
                drag.current = null;
                setDraft({});
              }}
              onDoubleClick={(e) => {
                const z = zoneAt(e.nativeEvent.offsetX, e.nativeEvent.offsetY);
                // At its foot too, right on the line, where the crossfade is dragged.
                if (z.z === "line" || (z.z === "fade" && Math.abs(xOf(z.at) - e.nativeEvent.offsetX) <= 6)) {
                  if (st.edit(removeMark(s, c.id, z.at))) setLit(new Set());
                } else if (z.z === "stretch") line(magnet(t.from + e.nativeEvent.offsetX * t.per, cmd(e), true));
              }} />
            <Playhead t={t} />
          </div>
        </div>
        <aside className="mixer" aria-label="Listening">
          <Strip name="Backing" f={mix.backing} set={(f, k) => put("backing", f, k)} off={!bed} />
          <Strip name="Lead" f={mix.lead} set={(f, k) => put("lead", f, k)} />
          <div ref={bedside} className="bed">
            {backing ? (
              <>
                {typeof track === "string" && <p>{track}</p>}
                <Num label="Starts at, s" value={backing.at / s.rate} min={-3600} max={3600} digits={3} step={0.01} onChange={(v) => st.edit(setSong(s, song.id, { backing: { ...backing, at: Math.round(v * s.rate) } }, "Move backing track"))} />
                <div className="row"><button type="button" className="btn small" onClick={() => void st.addBacking(song.id)}>Change</button><button type="button" className="btn small" onClick={() => st.edit(setSong(s, song.id, { backing: null }, "Remove backing track"))}>Remove</button></div>
              </>
            ) : <button type="button" className="btn small" onClick={() => void st.addBacking(song.id)}>Add backing track</button>}
          </div>
        </aside>
      </div>
      <p className="lead-hint">{HINTS[zone.z] || "For listening only: the faders, their EQ and the backing track never reach a stem."}</p>
      <div className="lead-now" aria-live="polite">
        <span className="tier" data-tier={file.tier}>{file.tier}</span>
        <b data-testid="take">{names.get(first.file)}</b>
        <span className="n">score {file.score.toFixed(2)}</span>
        <span>{high.length > 1 ? `${high.length} stretches highlighted` : `${placeName(song, first.from, s.rate)} to ${placeName(song, first.to, s.rate)}`}</span>
        <span className="n" data-testid="gain">matched {db(matched.get(first.from) ?? 0)}, gain {db(first.gain)} dB</span>
        <span className="grow" />
        <button type="button" className="btn small" onClick={() => swap(-1, false)}>↑ Tier 1</button>
        <button type="button" className="btn small" onClick={() => swap(1, false)}>↓ Tier 1 <kbd>{best.length}</kbd></button>
        <button type="button" className="btn small" onClick={() => swap(-1, true)}>⌥↑ Others</button>
        <button type="button" className="btn small" onClick={() => swap(1, true)}>⌥↓ Others <kbd>{c.files.length - best.length}</kbd></button>
      </div>
    </Window>
  );
}

/** One fader with three EQ dials. */
function Strip({ name, f, set, off = false }: { name: string; f: Fader; set: (f: Partial<Fader>, k: string) => void; off?: boolean }) {
  const level = f.level <= -60 ? "off" : `${db(f.level)} dB`;
  return (
    <div className="fader" role="group" aria-label={name} data-off={off || undefined}>
      <h3>{name}</h3>
      {(["high", "mid", "low"] as const).map((k) => <Dial key={k} small label={`${k[0]!.toUpperCase()}${k.slice(1)}`} value={f[k]} min={-15} max={15} step={0.5} rest={0} text={db(f[k])} onChange={(v) => set({ [k]: v }, k)} />)}
      <input type="range" aria-label={`${name} level`} aria-valuetext={level} min={-60} max={12} step={0.5} value={f.level} onDoubleClick={() => set({ level: 0 }, "level")} onChange={(e) => set({ level: Number(e.target.value) }, "level")} />
      <output>{level}</output>
    </div>
  );
}
