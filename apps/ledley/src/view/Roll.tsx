// The notes of one part, on the grammar of Michael Dawson's Pitch window: one smart tool whose zone
// decides the drag. Inside a note moves it, its ends stretch it, the strip below sets velocity, a
// glide has its own handles, and empty space selects. The other parts lie behind as ghosts.
import { useEffect, useMemo, useRef, useState } from "react";
import { changePart, nextOf, tuned, withGlide, type Glide, type Note, type Part, type Song } from "@md/ledley";
import { ease } from "../work/sound.ts";
import { cmd, drawGrid, Num, Playhead, Slider, snap, sound, typing, useCanvas, useStore, type Time, type useTime } from "./kit.tsx";

const KEYS_W = 220;
const VEL_H = 54;
const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
export const keyName = (k: number) => `${NAMES[k % 12]}${Math.floor(k / 12) - 1}`;
const GRIDS = [[0, "Off"], [1, "1/4"], [2, "1/8"], [3, "1/8 T"], [4, "1/16"], [6, "1/16 T"], [8, "1/32"]] as const;

type Zone = { readonly z: "body" | "left" | "right" | "velocity"; readonly id: number } | { readonly z: "g0" | "g1" | "h1" | "h2"; readonly id: number } | { readonly z: "empty" };
interface Drag {
  readonly zone: Zone;
  readonly x: number;
  readonly y: number;
  readonly notes: readonly Note[];
  readonly picked: ReadonlySet<number>;
  readonly copy: boolean;
}

export function Roll({ song, part, others, t, time }: { song: Song; part: Part; others: readonly Part[]; t: Time; time: ReturnType<typeof useTime> }) {
  const st = useStore();
  const rate = st.s.rate;
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [ghost, setGhost] = useState(0.35);
  const [div, setDiv] = useState(4);
  const [tonic, setTonic] = useState(0);
  const [draft, setDraft] = useState<readonly Note[] | null>(null);
  const [box, setBox] = useState<readonly [number, number, number, number] | null>(null);
  const middle = useMemo(() => {
    const k = part.notes.map((n) => n.key).sort((a, b) => a - b);
    return k.length ? (k[0]! + k[k.length - 1]!) / 2 : 60;
  }, [part.id]);
  const [view, setView] = useState({ mid: middle, h: 13 });
  const drag = useRef<Drag | null>(null);
  const notes = draft ?? part.notes;
  const sel = picked.size ? notes.filter((n) => picked.has(n.id)) : [];
  const one = sel.length === 1 ? sel[0]! : null;

  const yOf = (pitch: number, h: number) => (h - VEL_H) / 2 - (pitch - view.mid) * view.h;
  const pitchAt = (y: number, h: number) => view.mid - (y - (h - VEL_H) / 2) / view.h;
  const xOf = (s: number) => (s - t.from) / t.per;
  const pitch = (n: Note) => n.key + n.fine / 100;
  const glideAt = (n: Note, list: readonly Note[]) => {
    const next = list[list.indexOf(n) + 1];
    if (!n.glide || !next) return null;
    const g = n.glide;
    const [a, b, s0] = [pitch(n), pitch(next), next.start + g.offset];
    return { g, next, a, b, s0, s1: s0 + g.length, h1: [s0 + g.x1 * g.length, a + g.y1 * (b - a)] as const, h2: [s0 + g.x2 * g.length, a + g.y2 * (b - a)] as const };
  };

  const ref = useCanvas((g, w, h, c) => {
    const top = h - VEL_H;
    g.save();
    g.beginPath();
    g.rect(0, 0, w, top);
    g.clip();
    for (let k = Math.max(0, Math.floor(pitchAt(top, h) - 1)); k <= Math.min(127, pitchAt(0, h) + 1); k++) {
      const y = yOf(k + 0.5, h);
      g.fillStyle = c([1, 3, 6, 8, 10].includes(k % 12) ? "roll-dark" : "roll");
      g.fillRect(0, y, w, view.h);
      if (k % 12 === 0) {
        g.fillStyle = c("line-2");
        g.fillRect(0, y + view.h - 1, w, 1);
      }
    }
    drawGrid(g, song, t, w, top, c, false, div || 1);
    if (ghost > 0) for (const p of others) if (p.id !== part.id) {
      g.fillStyle = c(`hue-${p.hue}`);
      g.globalAlpha = ghost * 0.7;
      for (const n of p.notes) {
        const x = xOf(n.start);
        const l = n.length / t.per;
        if (x < w && x + l > 0) g.fillRect(x, yOf(pitch(n) + 0.35, h), Math.max(2, l), view.h * 0.7);
      }
    }
    g.globalAlpha = 1;
    const colour = c(`hue-${part.hue}`);
    g.font = "600 10px 'DM Mono', monospace";
    g.textBaseline = "middle";
    for (const n of notes) {
      const x = xOf(n.start);
      const l = Math.max(3, n.length / t.per);
      if (x > w || x + l < 0) continue;
      const on = picked.has(n.id);
      const y = yOf(pitch(n) + 0.5, h) + 1;
      g.fillStyle = colour;
      g.globalAlpha = 0.35 + 0.6 * n.velocity;
      g.beginPath();
      g.roundRect(x, y, l, view.h - 2, 3);
      g.fill();
      g.globalAlpha = 1;
      if (on) {
        g.strokeStyle = c("text");
        g.lineWidth = 1.5;
        g.stroke();
      }
      if (n.fine && l > 34 && view.h > 10) {
        g.fillStyle = c("bg");
        g.fillText(`${n.fine > 0 ? "+" : "−"}${Math.abs(n.fine).toFixed(n.fine % 1 ? 1 : 0)}¢`, x + 5, y + view.h / 2 - 0.5);
      }
    }
    for (const n of notes) {
      const q = glideAt(n, notes);
      if (!q) continue;
      const on = picked.has(n.id);
      g.strokeStyle = c(on ? "text" : "gold");
      g.lineWidth = 2;
      g.beginPath();
      for (let i = 0; i <= 24; i++) g.lineTo(xOf(q.s0 + (i / 24) * q.g.length), yOf(q.a + (q.b - q.a) * ease(i / 24, q.g), h));
      g.stroke();
      if (!on) continue;
      const pts = [[q.s0, q.a], [q.h1[0], q.h1[1]], [q.h2[0], q.h2[1]], [q.s1, q.b]] as const;
      g.lineWidth = 1;
      pts.forEach(([s, p], i) => {
        g.fillStyle = c(i === 1 || i === 2 ? "gold" : "text");
        g.beginPath();
        if (i === 1 || i === 2) g.arc(xOf(s), yOf(p, h), 4.5, 0, 7);
        else g.rect(xOf(s) - 4, yOf(p, h) - 4, 8, 8);
        g.fill();
      });
    }
    g.restore();
    // Velocity.
    g.fillStyle = c("surface-1");
    g.fillRect(0, top, w, VEL_H);
    g.fillStyle = c("line-2");
    g.fillRect(0, top, w, 1);
    for (const n of notes) {
      const x = xOf(n.start);
      if (x < -4 || x > w) continue;
      const v = n.velocity * (VEL_H - 10);
      g.fillStyle = picked.has(n.id) ? c("text") : colour;
      g.fillRect(x, h - 2 - v, 2, v);
      g.beginPath();
      g.arc(x + 1, h - 2 - v, 3, 0, 7);
      g.fill();
    }
    if (box) {
      g.strokeStyle = c("text-2");
      g.setLineDash([4, 3]);
      g.strokeRect(Math.min(box[0], box[2]), Math.min(box[1], box[3]), Math.abs(box[2] - box[0]), Math.abs(box[3] - box[1]));
      g.setLineDash([]);
    }
  }, [song, part, others, t, notes, picked, ghost, view, div, box]);

  const zoneAt = (x: number, y: number): Zone => {
    const h = ref.current!.clientHeight;
    if (y > h - VEL_H) {
      let [best, far] = [-1, 9];
      for (const n of notes) {
        const d = Math.abs(xOf(n.start) + 1 - x) + (picked.has(n.id) ? 0 : 0.5);
        if (d < far) [best, far] = [n.id, d];
      }
      return best < 0 ? { z: "empty" } : { z: "velocity", id: best };
    }
    for (const n of sel) {
      const q = glideAt(n, notes);
      if (!q) continue;
      // The nearest one; the ends win where a short glide has them all together.
      const [z, d] = ([["g0", q.s0, q.a], ["g1", q.s1, q.b], ["h1", ...q.h1], ["h2", ...q.h2]] as const)
        .map(([z, s, p]) => [z, Math.hypot(xOf(s) - x, yOf(p, h) - y) + (z[0] === "h" ? 2 : 0)] as const).sort((a, b) => a[1] - b[1])[0]!;
      if (d < 8) return { z, id: n.id };
    }
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i]!;
      const [a, l, yy] = [xOf(n.start), Math.max(3, n.length / t.per), yOf(pitch(n) + 0.5, h)];
      if (x < a - 2 || x > a + l + 2 || y < yy || y > yy + view.h) continue;
      const edge = Math.min(6, l / 3);
      return { z: x < a + edge ? "left" : x > a + l - edge ? "right" : "body", id: n.id };
    }
    return { z: "empty" };
  };
  const put = (list: readonly Note[], name: string, same = "") => st.edit(changePart(st.s, part.id, { notes: list }, name), same);

  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [x, y] = [e.nativeEvent.offsetX, e.nativeEvent.offsetY];
    const d = drag.current;
    const h = ref.current!.clientHeight;
    if (!d) {
      const z = zoneAt(x, y).z;
      ref.current!.style.cursor = z === "empty" ? "crosshair" : z === "left" || z === "right" ? "ew-resize" : z === "velocity" ? "ns-resize" : z === "body" ? "grab" : "pointer";
      return;
    }
    const z = d.zone;
    if (z.z === "empty") {
      setBox([d.x, d.y, x, y]);
      const [a, b] = [t.from + Math.min(d.x, x) * t.per, t.from + Math.max(d.x, x) * t.per];
      const [lo, hi] = [pitchAt(Math.max(d.y, y), h) - 0.5, pitchAt(Math.min(d.y, y), h) + 0.5];
      setPicked(new Set([...(e.shiftKey ? d.picked : []), ...d.notes.filter((n) => n.start < b && n.start + n.length > a && pitch(n) > lo && pitch(n) < hi).map((n) => n.id)]));
      return;
    }
    const lead = d.notes.find((n) => n.id === z.id)!;
    const grid = cmd(e) ? 0 : div;
    const by = (x - d.x) * t.per;
    const some = (f: (n: Note) => Note) => d.notes.map((n) => (d.picked.has(n.id) ? f(n) : n));
    if (z.z === "body") {
      const ds = Math.abs(x - d.x) < 3 ? 0 : snap(song, lead.start + by, grid) - lead.start;
      const dk = Math.round((d.y - y) / view.h);
      const moved = some((n) => ({ ...n, start: Math.max(0, n.start + ds), key: Math.min(127, Math.max(0, n.key + dk)) }));
      if (draft && dk !== Math.round(draft.find((n) => n.id === lead.id)!.key - lead.key)) sound.try(part, moved.find((n) => n.id === lead.id)!, rate);
      let id = -1;
      setDraft(d.copy ? [...d.notes, ...moved.filter((n) => d.picked.has(n.id)).map((n) => ({ ...n, id: id-- }))] : moved);
    } else if (z.z === "left" || z.z === "right") {
      const at = snap(song, (z.z === "left" ? lead.start : lead.start + lead.length) + by, grid);
      const ds = at - (z.z === "left" ? lead.start : lead.start + lead.length);
      const least = Math.round(rate * 0.01);
      setDraft(some((n) => {
        if (z.z === "right") return { ...n, length: Math.max(least, n.length + ds) };
        const start = Math.min(n.start + n.length - least, Math.max(0, n.start + ds));
        return { ...n, start, length: n.start + n.length - start };
      }));
    } else if (z.z === "velocity") {
      const v = Math.round(Math.min(1, Math.max(0.01, (h - 2 - y) / (VEL_H - 10))) * 100) / 100;
      const dv = v - lead.velocity;
      setDraft(some((n) => ({ ...n, velocity: Math.round(Math.min(1, Math.max(0.01, n.velocity + dv)) * 100) / 100 })));
    } else {
      const q = glideAt(lead, d.notes)!;
      const at = t.from + x * t.per;
      const within = (s: number) => Math.min(q.next.start + q.next.length, Math.max(lead.start, s));
      let g: Glide = q.g;
      const least = rate * 0.01;
      if (z.z === "g0") {
        const s0 = Math.min(within(at), q.s1 - least);
        g = { ...g, offset: Math.round(s0 - q.next.start), length: Math.round(q.s1 - s0) };
      } else if (z.z === "g1") g = { ...g, length: Math.round(Math.max(least, within(at) - q.s0)) };
      else {
        const px = Math.min(1, Math.max(0, (at - q.s0) / q.g.length));
        const py = Math.min(1.5, Math.max(-0.5, (pitchAt(y, h) - q.a) / (q.b - q.a || 1)));
        g = z.z === "h1" ? { ...g, x1: px, y1: py } : { ...g, x2: px, y2: py };
      }
      setDraft(d.notes.map((n) => (n.id === lead.id ? { ...n, glide: g } : n)));
    }
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    const [x, y] = [e.nativeEvent.offsetX, e.nativeEvent.offsetY];
    const zone = zoneAt(x, y);
    let now = picked;
    if (zone.z !== "empty") {
      if (e.shiftKey) {
        const n = new Set(picked);
        if (!n.delete(zone.id)) n.add(zone.id);
        now = n;
      } else if (!picked.has(zone.id)) now = new Set([zone.id]);
      if (zone.z === "body") sound.try(part, notes.find((n) => n.id === zone.id)!, rate);
    } else if (!e.shiftKey) {
      now = new Set();
      sound.seek(t.from + x * t.per);
    }
    setPicked(now);
    // Taking the focus may just have taken in a number typed beside the notes.
    drag.current = { zone, x, y, notes: st.s.parts.find((p) => p.id === part.id)!.notes, picked: now, copy: e.altKey && zone.z === "body" };
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    setBox(null);
    if (d && draft) {
      let next = st.s.next;
      const fresh = draft.map((n) => (n.id < 0 ? { ...n, id: next++ } : n));
      const names = { body: d.copy ? "Copy notes" : "Move notes", left: "Stretch notes", right: "Stretch notes", velocity: "Set velocity", g0: "Shape glide", g1: "Shape glide", h1: "Shape glide", h2: "Shape glide", empty: "" };
      const e = changePart({ ...st.s, next }, part.id, { notes: fresh }, names[d.zone.z]);
      if (JSON.stringify(fresh) !== JSON.stringify(part.notes)) st.edit(e);
      if (d.copy) setPicked(new Set(fresh.filter((n) => !part.notes.some((o) => o.id === n.id)).map((n) => n.id)));
    }
    setDraft(null);
  };
  const add = (x: number, y: number, off: boolean) => {
    const h = ref.current!.clientHeight;
    if (y > h - VEL_H) return;
    const start = snap(song, t.from + x * t.per, off ? 0 : div);
    const length = Math.max(Math.round(rate * 0.05), snap(song, start + rate * 0.3, div || 4) - start);
    const n: Note = { id: st.s.next, start, length, key: Math.min(127, Math.max(0, Math.round(pitchAt(y, h)))), fine: 0, velocity: 0.8 };
    if (st.edit(changePart({ ...st.s, next: st.s.next + 1 }, part.id, { notes: [...part.notes, n] }, "Add note"))) {
      setPicked(new Set([n.id]));
      sound.try(part, n, rate);
    }
  };
  const each = (f: (n: Note) => Note, name: string, same = "") => put(part.notes.map((n) => (picked.has(n.id) ? f(n) : n)), name, same && `${same}${[...picked].join()}`);
  const key = (e: React.KeyboardEvent) => {
    if (typing(e.nativeEvent)) return;
    const k = e.key;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (k === "a" && cmd(e)) {
      setPicked(new Set(part.notes.map((n) => n.id)));
      return done();
    }
    if (k === "Enter" && !picked.size) {
      add((sound.at - t.from) / t.per, yOf(Math.round(view.mid), ref.current!.clientHeight), false);
      return done();
    }
    if ((k === "ArrowRight" || k === "ArrowLeft") && (!picked.size || cmd(e))) {
      // From note to note.
      const i = part.notes.findIndex((n) => picked.has(n.id));
      const n = part.notes[i < 0 ? 0 : Math.min(part.notes.length - 1, Math.max(0, i + (k === "ArrowRight" ? 1 : -1)))];
      if (n) {
        setPicked(new Set([n.id]));
        sound.try(part, n, rate);
      }
      return done();
    }
    if (!picked.size) return;
    if (k === "Delete" || k === "Backspace") {
      put(part.notes.filter((n) => !picked.has(n.id)), picked.size === 1 ? "Delete note" : "Delete notes");
      setPicked(new Set());
      done();
    } else if (k === "ArrowUp" || k === "ArrowDown") {
      const d = k === "ArrowUp" ? 1 : -1;
      if (e.altKey) each((n) => ({ ...n, fine: Math.min(99, Math.max(-99, Math.round((n.fine + d) * 10) / 10)) }), "Fine-tune", "fine");
      else each((n) => ({ ...n, key: Math.min(127, Math.max(0, n.key + d * (e.shiftKey ? 12 : 1))) }), "Transpose", "key");
      done();
    } else if (k === "ArrowLeft" || k === "ArrowRight") {
      const first = part.notes.find((n) => picked.has(n.id))!;
      const d = k === "ArrowRight" ? 1 : -1;
      const beat = 1 / (div || 4);
      const to = e.altKey ? first.start + d * Math.round(rate / 1000) : snap(song, first.start + d * beat * (song.beats[1]! - song.beats[0]! || rate / 2), div || 4);
      each((n) => ({ ...n, start: Math.max(0, n.start + to - first.start) }), "Move notes", "move");
      done();
    } else if (k === "Escape") {
      setPicked(new Set());
      done();
    }
  };
  useEffect(() => {
    const el = ref.current!;
    const off = time.listen(el);
    const f = (e: WheelEvent) => {
      if (cmd(e) || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      if (e.altKey) setView((v) => ({ ...v, h: Math.min(32, Math.max(5, v.h * Math.exp(-e.deltaY * 0.004))) }));
      else setView((v) => ({ ...v, mid: Math.min(120, Math.max(8, v.mid - e.deltaY / v.h / 2)) }));
    };
    el.addEventListener("wheel", f, { passive: false });
    return () => {
      off();
      el.removeEventListener("wheel", f);
    };
  }, [time.listen]);

  const same = <T,>(f: (n: Note) => T): T | null => (sel.length && sel.every((n) => f(n) === f(sel[0]!)) ? f(sel[0]!) : null);
  const glides = part.kind === "mono";
  return (
    <section className="roll" aria-label={`Notes of ${part.label}`} onKeyDown={key} style={{ "--hue": `var(--kl-hue-${part.hue})` } as React.CSSProperties}>
      <div className="tools" style={{ width: KEYS_W }}>
        <h3>{part.label}</h3>
        <p className="count" aria-live="polite">{sel.length ? (one ? `${keyName(one.key)}, ${(one.start / rate).toFixed(2)} s` : `${sel.length} notes chosen`) : `${part.notes.length} notes`}</p>
        <div className="pair">
          <Num label="Cents" value={same((n) => n.fine)} min={-99} max={99} digits={1} disabled={!sel.length || part.kind === "percussion"} onChange={(v) => each((n) => ({ ...n, fine: Math.round(v * 10) / 10 }), "Fine-tune")} />
          <Num label="Velocity" value={same((n) => Math.round(n.velocity * 100))} min={1} max={100} disabled={!sel.length} onChange={(v) => each((n) => ({ ...n, velocity: v / 100 }), "Set velocity")} />
        </div>
        {glides && (
          <div className="row">
            <button type="button" className="btn small" disabled={!one || (!one.glide && !nextOf(part.notes, one.id, rate))} onClick={() => {
              if (!one) return;
              if (one.glide) return void put(part.notes.map((n) => (n.id === one.id ? { ...n, glide: null } : n)), "Remove glide");
              const r = withGlide(part.notes, one.id, 120, rate);
              if (typeof r === "string") st.say(r, true);
              else put(r, "Add glide");
            }}>{one?.glide ? "Remove glide" : "Glide to next"}</button>
            {one?.glide && <Num label="Glide length, ms" value={Math.round((one.glide.length / rate) * 1000)} min={10} max={2000} step={5} onChange={(v) => {
              const r = withGlide(part.notes, one.id, v, rate);
              if (typeof r === "string") st.say(r, true);
              else put(r, "Set glide length");
            }} />}
          </div>
        )}
        {part.kind !== "percussion" && (
          <div className="row">
            <select aria-label="Tonic for just intonation" value={tonic} onChange={(e) => setTonic(Number(e.target.value))}>{NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}</select>
            <button type="button" className="btn small" title="Tune the chosen notes, or all, to pure ratios over this tonic" onClick={() => put(tuned(part.notes, tonic, picked), `Just intonation in ${NAMES[tonic]}`)}>Just</button>
            <button type="button" className="btn small" title="Back to equal temperament" onClick={() => put(tuned(part.notes, null, picked), "Equal temperament")}>Equal</button>
          </div>
        )}
        <label className="row">Grid <select value={div} onChange={(e) => setDiv(Number(e.target.value))}>{GRIDS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
        <Slider label="Other parts" value={ghost} min={0} max={1} step={0.01} text={`${Math.round(ghost * 100)} %`} onChange={setGhost} />
      </div>
      <div className="roll-canvas">
        <canvas ref={ref} tabIndex={0} role="application" aria-label={`${part.notes.length} notes. Command and arrows go from note to note, arrows move it, Option and up or down fine-tunes it, Enter adds one, Delete removes it.`} data-testid="roll"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setDraft(null); setBox(null); }}
          onDoubleClick={(e) => zoneAt(e.nativeEvent.offsetX, e.nativeEvent.offsetY).z === "empty" && add(e.nativeEvent.offsetX, e.nativeEvent.offsetY, cmd(e))} />
        <Playhead t={t} />
      </div>
    </section>
  );
}
