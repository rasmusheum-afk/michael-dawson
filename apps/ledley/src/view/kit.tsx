// Small shared pieces: the canvas that redraws itself, the time axis, sliders, windows.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { beatAt, lineAt, meterOf, onBeat, pulse, sampleAt, type Timed } from "@md/ledley";
import { Sound } from "../work/sound.ts";
import { Store } from "../work/store.ts";

export const store = new Store();
export const sound = new Sound();
export function useStore(): Store {
  useSyncExternalStore(store.subscribe, store.snapshot);
  return store;
}
export const usePlaying = () => useSyncExternalStore(sound.subscribe, sound.snapshot);

/** ⌘ on a Mac, Ctrl elsewhere. */
export const cmd = (e: { metaKey: boolean; ctrlKey: boolean }) => e.metaKey || e.ctrlKey;
export const typing = (e: Event) => {
  const t = e.target as HTMLElement | null;
  return !!t?.closest?.("input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable]");
};

/** Escape lets go of what is being dragged, before it means anything else. */
export function useCancel(busy: () => boolean, cancel: () => void): void {
  const f = useRef({ busy, cancel });
  f.current = { busy, cancel };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !f.current.busy()) return;
      f.current.cancel();
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    addEventListener("keydown", k, true);
    return () => removeEventListener("keydown", k, true);
  }, []);
}
let keyed = false;
addEventListener("keydown", () => (keyed = true), true);
addEventListener("pointerdown", () => (keyed = false), true);
/** When what had the focus is gone, the first control beside it has it, not the page. After a click
 *  nothing takes it: Space and the letters then go on meaning what they mean in the room. */
export function useStay(ref: RefObject<HTMLElement | null>, on: unknown): void {
  const inside = useRef(false);
  useEffect(() => {
    const f = (e: FocusEvent) => (inside.current = !!ref.current?.contains(e.target as Node));
    addEventListener("focusin", f);
    return () => removeEventListener("focusin", f);
  }, [ref]);
  useLayoutEffect(() => {
    if (keyed && inside.current && document.activeElement === document.body) ref.current?.querySelector<HTMLElement>("button:not(:disabled), input")?.focus();
  }, [on, ref]);
}

/** Colours are read from the page's variables on every redraw. */
export function ink(el: Element): (name: string) => string {
  const s = getComputedStyle(el);
  return (n) => s.getPropertyValue(`--kl-${n}`).trim();
}
export const hue = (h: number) => `var(--kl-hue-${h % 8})`;

/** A canvas as sharp as the screen, drawn again when anything in `on` changes or its size does. */
export function useCanvas(draw: (g: CanvasRenderingContext2D, w: number, h: number, c: (n: string) => string) => void, on: readonly unknown[]): RefObject<HTMLCanvasElement | null> {
  const ref = useRef<HTMLCanvasElement>(null);
  const last = useRef(draw);
  last.current = draw;
  const paint = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const [w, h, d] = [el.clientWidth, el.clientHeight, devicePixelRatio || 1];
    if (!w || !h) return;
    if (el.width !== Math.round(w * d) || el.height !== Math.round(h * d)) {
      el.width = Math.round(w * d);
      el.height = Math.round(h * d);
    }
    const g = el.getContext("2d")!;
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, w, h);
    last.current(g, w, h, ink(el));
  }, []);
  useLayoutEffect(paint, on);
  useEffect(() => {
    const o = new ResizeObserver(paint);
    if (ref.current) o.observe(ref.current);
    void document.fonts.ready.then(paint);
    return () => o.disconnect();
  }, [paint]);
  return ref;
}

export interface Time {
  /** Song sample at the left edge, and samples in a pixel. */
  readonly from: number;
  readonly per: number;
}
/** The time axis: ⌘ and the wheel zoom at the pointer, the wheel sideways (or ⇧) moves. */
export function useTime(end: number, key: unknown): { t: Time; set: (t: Time) => void; bind: (el: HTMLElement | null) => void; listen: (el: HTMLElement) => () => void; fit: () => void; zoom: (by: number, clientX: number) => void } {
  const [t, setT] = useState<Time>({ from: 0, per: 1000 });
  const el = useRef<HTMLElement | null>(null);
  const live = useRef({ t, end });
  live.current = { t, end };
  const set = useCallback((n: Time) => {
    const w = el.current?.clientWidth ?? 800;
    const most = Math.max(20, live.current.end / w);
    const per = Math.min(Math.max(20, n.per), most);
    setT({ per, from: Math.min(Math.max(0, n.from), Math.max(0, live.current.end - per * w)) });
  }, []);
  const fit = useCallback(() => set({ from: 0, per: Infinity }), [set]);
  /** In (below zero) or out round the pointer, by as much as a wheel turned. */
  const zoom = useCallback((by: number, clientX: number) => {
    const { t } = live.current;
    const x = clientX - el.current!.getBoundingClientRect().left;
    const most = Math.max(20, live.current.end / el.current!.clientWidth);
    const p = Math.min(Math.max(20, t.per * Math.exp(Math.max(-60, Math.min(60, by)) * 0.006)), most);
    set({ per: p, from: t.from + x * (t.per - p) });
  }, [set]);
  const wheel = useCallback((e: WheelEvent) => {
    const { t } = live.current;
    if (cmd(e)) {
      e.preventDefault();
      zoom(e.deltaY, e.clientX);
    } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
      e.preventDefault();
      set({ ...t, from: t.from + (e.deltaX || e.deltaY) * t.per });
    }
  }, [set, zoom]);
  const listen = useCallback((n: HTMLElement) => {
    n.addEventListener("wheel", wheel, { passive: false });
    return () => n.removeEventListener("wheel", wheel);
  }, [wheel]);
  const off = useRef<(() => void) | null>(null);
  const bind = useCallback((n: HTMLElement | null) => {
    off.current?.();
    el.current = n;
    off.current = n && listen(n);
    if (n) fit();
  }, [listen, fit]);
  useLayoutEffect(fit, [key, end === 0, fit]);
  // Shown whole, it stays whole as the song grows longer or shorter.
  const before = useRef(end);
  useLayoutEffect(() => {
    const whole = live.current.t.per * (el.current?.clientWidth ?? 800) >= before.current * 0.995;
    before.current = end;
    if (whole) fit();
  }, [end, fit]);
  return { t, set, bind, listen, fit, zoom };
}

/** The playhead: a line moved without drawing anything else again. */
export function Playhead({ t, left = 0 }: { t: Time; left?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const playing = usePlaying();
  useLayoutEffect(() => {
    let id = 0;
    const move = () => {
      const x = (sound.now() - t.from) / t.per;
      if (ref.current) {
        ref.current.style.transform = `translateX(${left + x}px)`;
        ref.current.style.visibility = x < 0 ? "hidden" : "visible";
      }
      if (sound.playing) id = requestAnimationFrame(move);
    };
    move();
    const off = sound.subscribe(move);
    return () => {
      cancelAnimationFrame(id);
      off();
    };
  }, [t, left, playing]);
  return <div ref={ref} className="playhead" aria-hidden="true" />;
}

// ---- Bars ----

/** A red flag: something here needs the user's own look. */
export const FlagIcon = () => <svg className="flagicon" viewBox="0 0 12 14" width="10" height="12" aria-hidden="true"><path d="M1.5 0.5v13" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /><path d="M2 1h9l-2.4 3.2L11 7.5H2z" fill="currentColor" /></svg>;

export function placeName(song: Timed, at: number, rate: number, only: "both" | "bars" = "both"): string {
  const b = beatAt(song, at) + 1e-6;
  const sec = at / rate;
  // Counted as the signature counts: eighths in 7/8.
  const bar = `Bar ${Math.floor(b / song.perBar) + 1}.${Math.floor((b % song.perBar) * pulse(song)) + 1}`;
  return only === "bars" ? bar : `${bar} · ${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, "0")}`;
}

/** Bar and beat lines, fewer as they crowd, `div` finer ones to a quarter; `numbers` for a ruler. */
export function drawGrid(g: CanvasRenderingContext2D, song: Timed, t: Time, w: number, h: number, c: (n: string) => string, numbers = false, div = 0): void {
  if (song.beats.length < 2) return;
  const [a, b] = [Math.max(0, beatAt(song, t.from)), beatAt(song, t.from + w * t.per)];
  const quarter = w / Math.max(1e-6, b - a);
  const line = (beat: number, kind: "bar" | "beat" | "fine") => {
    const x = Math.round((sampleAt(song, beat) - t.from) / t.per) + 0.5;
    g.strokeStyle = c(kind === "bar" ? "line-2" : "line");
    g.globalAlpha = kind === "fine" ? 0.4 : kind === "beat" ? 0.75 : 1;
    g.beginPath();
    g.moveTo(x, numbers && kind !== "bar" ? h - 5 : 0);
    g.lineTo(x, h);
    g.stroke();
    g.globalAlpha = 1;
    return x;
  };
  g.lineWidth = 1;
  g.font = "500 10.5px 'DM Mono', monospace";
  g.textBaseline = "middle";
  if (div && quarter / div > 9) for (let k = Math.ceil(a * div); k <= b * div; k++) line(lineAt(song, k, div), "fine");
  const m = meterOf(song);
  const step = song.perBar / m.beats;
  let every = 1;
  let told = false;
  while (quarter * song.perBar * every < (numbers ? 44 : 14)) every *= 2;
  for (let bar = Math.floor(a / song.perBar / every) * every; bar * song.perBar <= b; bar += every) {
    if (every === 1 && quarter * step > 9) for (let k = 1; k < m.beats; k++) line(bar * song.perBar + k * step, "beat");
    const x = line(bar * song.perBar, "bar");
    if (numbers) {
      g.fillStyle = c("text-2");
      g.fillText(String(bar + 1), x + 5, h / 2);
      told ||= x > -12;
    }
  }
  if (numbers && !told) g.fillText(`${Math.floor(a / song.perBar + 1e-6) + 1}`, 5, h / 2);
}

const clock = (sec: number, fine: boolean) => `${Math.floor(sec / 60)}:${fine ? (sec % 60).toFixed(1).padStart(4, "0") : String(Math.round(sec % 60)).padStart(2, "0")}`;
/** Minutes and seconds along a ruler. */
function drawClock(g: CanvasRenderingContext2D, t: Time, w: number, h: number, rate: number, c: (n: string) => string): void {
  const px = rate / t.per;
  const step = [0.1, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * px >= 52) ?? 600;
  const small = step / (step === 0.5 || step === 5 || step === 10 || step === 15 ? 5 : 4);
  g.lineWidth = 1;
  g.font = "500 10.5px 'DM Mono', monospace";
  g.textBaseline = "middle";
  for (let k = Math.floor(t.from / rate / small); (k * small * rate - t.from) / t.per <= w; k++) {
    const x = Math.round((k * small * rate - t.from) / t.per) + 0.5;
    const big = Math.abs((k * small) / step - Math.round((k * small) / step)) < 1e-6;
    g.strokeStyle = c(big ? "line-2" : "line");
    g.beginPath();
    g.moveTo(x, big ? 0 : h - 5);
    g.lineTo(x, h);
    g.stroke();
    if (big) {
      g.fillStyle = c("text-2");
      g.fillText(clock(k * small, step < 1), x + 5, h / 2);
    }
  }
}

export function Ruler({ song, t }: { song: Timed; t: Time }) {
  const st = useStore();
  const time = st.view.clock === "time";
  const ref = useCanvas((g, w, h, c) => (time ? drawClock(g, t, w, h, st.s.rate, c) : drawGrid(g, song, t, w, h, c, true)), [song, t, time, st.s.rate]);
  return (
    <canvas ref={ref} className="ruler" data-guide="ruler" role="slider" aria-label="Playhead" aria-valuemin={0} aria-valuenow={Math.round(sound.at)} tabIndex={0}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        sound.seek(t.from + e.nativeEvent.offsetX * t.per);
      }}
      onPointerMove={(e) => e.buttons && !sound.playing && sound.seek(t.from + e.nativeEvent.offsetX * t.per)}
      onKeyDown={(e) => {
        const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        sound.seek(onBeat(song, sound.now(), d));
      }}
    />
  );
}

// ---- Controls ----

export function Slider({ label, value, min, max, step = 1, text, onChange, disabled = false, title, guide }: { label: string; value: number; min: number; max: number; step?: number; text: string; onChange: (v: number) => void; disabled?: boolean; title?: string; guide?: string }) {
  return (
    <label className="slider" title={title} data-guide={guide}>
      <span>{label}</span>
      <output>{text}</output>
      <input type="range" aria-label={label} aria-valuetext={text} min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} style={{ "--at": `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} />
    </label>
  );
}

/** A dial: dragged up and down (⌥ for finer), by keys, and back to `rest` by a double-click. */
export function Dial({ label, value, min, max, step, text, rest, onChange, small = false, guide }: { label: string; value: number; min: number; max: number; step: number; text: string; rest: number; onChange: (v: number) => void; small?: boolean; guide?: string }) {
  const drag = useRef<{ y: number; v: number } | null>(null);
  const put = (v: number) => onChange(Math.min(max, Math.max(min, Math.round(v / step) * step)));
  const at = (value - min) / (max - min);
  const [turn, zero] = [-135 + 270 * at, -135 + 270 * ((rest - min) / (max - min))];
  const p = (deg: number, r: number) => `${20 + r * Math.sin((deg * Math.PI) / 180)} ${20 - r * Math.cos((deg * Math.PI) / 180)}`;
  const arc = (a: number, b: number) => `M${p(Math.min(a, b), 16)}A16 16 0 ${Math.abs(b - a) > 180 ? 1 : 0} 1 ${p(Math.max(a, b), 16)}`;
  return (
    <div className={`dial${small ? " small" : ""}`} data-guide={guide}>
      <div role="slider" tabIndex={0} aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={text} title="Drag up or down. ⌥ is finer, a double-click sets it back."
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, v: value };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const v = d.v + ((d.y - e.clientY) / (e.altKey ? 800 : 160)) * (max - min);
          drag.current = { y: e.clientY, v: Math.min(max, Math.max(min, v)) };
          put(v);
        }}
        onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => put(rest)}
        onKeyDown={(e) => {
          const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[e.key];
          if (!d) return;
          e.preventDefault();
          e.stopPropagation();
          put(value + d * step);
        }}>
        <svg viewBox="0 0 40 40" aria-hidden="true"><path d={arc(-135, 135)} className="track" /><path d={arc(zero, turn)} className="arc" /><line x1="20" y1="20" x2={p(turn, 12).split(" ")[0]} y2={p(turn, 12).split(" ")[1]} /></svg>
      </div>
      <span>{label}</span>
      <output>{text}</output>
    </div>
  );
}

/** A number that is typed: taken when left or on Enter, put back when it is none. */
export function Num({ label, value, min, max, step = 1, digits = 0, unit = "", onChange, disabled = false, guide }: { label: string; value: number | null; min: number; max: number; step?: number; digits?: number; unit?: string; onChange: (v: number) => boolean | void; disabled?: boolean; guide?: string }) {
  const shown = value === null ? "" : value.toFixed(digits);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const take = (raw: string) => {
    const v = Number(raw.replace(",", ".").replace("−", "-"));
    if (raw.trim() === "" || !Number.isFinite(v)) return setText(shown);
    const n = Math.min(max, Math.max(min, v));
    setText(n.toFixed(digits));
    // What is shown is rounded: left as it was, it changes nothing.
    if ((value === null || n.toFixed(digits) !== shown) && onChange(n) === false) setText(shown);
  };
  return (
    <label className="num" data-guide={guide}>
      <span>{label}</span>
      <input aria-label={label} inputMode="decimal" value={text} data-clean={text === shown || undefined} disabled={disabled} placeholder="mixed" onChange={(e) => setText(e.target.value)} onBlur={(e) => take(e.target.value)}
        onKeyDown={(e) => {
          // The keyboard is the room's again: Q after a typed swing quantizes.
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape" && text !== shown) {
            setText(shown);
            e.stopPropagation();
          }
          // No number has a space in it: it plays, as everywhere else.
          if (e.key === " ") {
            e.preventDefault();
            e.currentTarget.blur();
            dispatchEvent(new Event("kl-play"));
          }
          const d = { ArrowUp: 1, ArrowDown: -1 }[e.key];
          if (d) {
            e.preventDefault();
            take(String((Number(e.currentTarget.value) || 0) + d * step * (e.shiftKey ? 10 : 1)));
          }
        }}
      />
      {unit && <i>{unit}</i>}
    </label>
  );
}

/** A name edited in place. `empty`: clearing it means something, such as the name it had by itself. */
export function Name({ value, label, onChange, className = "", guide, empty = false }: { value: string; label: string; onChange: (v: string) => void; className?: string; guide?: string; empty?: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const take = () => {
    // What was typed can come to another name, or to the same one: it shows what it is called now.
    setText(value);
    if ((text.trim() || empty) && text.trim() !== value) onChange(text.trim());
  };
  return <input data-guide={guide} className={`name ${className}`} aria-label={label} title={value} data-clean={text === value || undefined} value={text} onChange={(e) => setText(e.target.value)} onBlur={take} onKeyDown={(e) => {
    if (e.key === "Enter") e.currentTarget.blur();
    if (e.key === "Escape" && text !== value) {
      setText(value);
      e.stopPropagation();
    }
  }} />;
}

export function Switch({ on, label, onChange, guide }: { guide?: string; on: boolean; label: string; onChange: (v: boolean) => void }) {
  return <button type="button" role="switch" data-guide={guide} className="switch" aria-checked={on} aria-label={label} title={label} onClick={() => onChange(!on)} />;
}

/** The windows open now, the last one on top: Esc closes that one, wherever the focus is. */
const open: { close: () => void }[] = [];
export const closeTop = (): boolean => {
  const w = open[open.length - 1];
  w?.close();
  return !!w;
};
/** A floating window. Focus returns to what opened it. */
export function Window({ title, onClose, children, className = "", actions, guide }: { title: string; guide?: string; onClose: () => void; children: ReactNode; className?: string; actions?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const before = useRef<HTMLElement | null>(null);
  // Before the page behind is put out of reach, which takes its focus away.
  useLayoutEffect(() => {
    before.current = document.activeElement as HTMLElement | null;
    ref.current?.focus();
  }, []);
  useEffect(() => {
    const me = { close: () => close.current() };
    open.push(me);
    return () => {
      open.splice(open.indexOf(me), 1);
      if (before.current?.isConnected) before.current.focus();
    };
  }, []);
  return (
    <div ref={ref} className={`window glass ${className}`} role="dialog" aria-label={title} tabIndex={-1} data-guide={guide}>
      <header>
        <h2>{title}</h2>
        {actions}
        <button type="button" className="close" data-guide="window-close" aria-label="Close" onClick={onClose}>×</button>
      </header>
      {children}
    </div>
  );
}
