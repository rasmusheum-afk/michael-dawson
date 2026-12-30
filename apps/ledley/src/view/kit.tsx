// Small shared pieces: the canvas that redraws itself, the time axis, sliders, windows.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import type { Song } from "@md/ledley";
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
export function useTime(end: number, key: unknown): { t: Time; set: (t: Time) => void; bind: (el: HTMLElement | null) => void; listen: (el: HTMLElement) => () => void; fit: () => void } {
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
  const wheel = useCallback((e: WheelEvent) => {
    const { t } = live.current;
    const x = e.clientX - el.current!.getBoundingClientRect().left;
    if (cmd(e)) {
      e.preventDefault();
      const per = t.per * Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.006);
      const most = Math.max(20, live.current.end / el.current!.clientWidth);
      const p = Math.min(Math.max(20, per), most);
      set({ per: p, from: t.from + x * (t.per - p) });
    } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
      e.preventDefault();
      set({ ...t, from: t.from + (e.deltaX || e.deltaY) * t.per });
    }
  }, [set]);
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
  return { t, set, bind, listen, fit };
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

/** The beat, with its fraction, at a sample; beats past the last go on at its pace. */
export function beatAt(song: Song, at: number): number {
  const b = song.beats;
  if (b.length < 2) return 0;
  let [lo, hi] = [0, b.length - 1];
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (b[m]! <= at) lo = m;
    else hi = m;
  }
  return lo + (at - b[lo]!) / Math.max(1, b[hi]! - b[lo]!);
}
export function sampleAt(song: Song, beat: number): number {
  const b = song.beats;
  if (b.length < 2) return 0;
  const i = Math.min(b.length - 2, Math.max(0, Math.floor(beat)));
  return b[i]! + (beat - i) * (b[i + 1]! - b[i]!);
}
export const snap = (song: Song, at: number, div: number) => (div ? Math.max(0, Math.round(sampleAt(song, Math.round(beatAt(song, at) * div) / div))) : Math.max(0, Math.round(at)));
export function placeName(song: Song, at: number, rate: number): string {
  const b = beatAt(song, at);
  const sec = at / rate;
  return `Bar ${Math.floor(b / song.perBar) + 1}.${Math.floor(b % song.perBar) + 1} · ${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, "0")}`;
}

/** Bar and beat lines, fewer as they crowd; `numbers` for a ruler. */
export function drawGrid(g: CanvasRenderingContext2D, song: Song, t: Time, w: number, h: number, c: (n: string) => string, numbers = false, div = 1): void {
  const [a, b] = [Math.max(0, Math.floor(beatAt(song, t.from))), Math.ceil(beatAt(song, t.from + w * t.per))];
  const beat = (sampleAt(song, a + 1) - sampleAt(song, a)) / t.per;
  let every: number = song.perBar;
  while (beat * every < (numbers ? 44 : 14)) every *= 2;
  const step = beat / div > 9 ? 1 / div : beat > 9 ? 1 : every;
  g.lineWidth = 1;
  g.font = "500 10.5px 'DM Mono', monospace";
  g.textBaseline = "middle";
  for (let i = Math.floor(a / every) * every; i <= b; i += step) {
    const bar = Math.abs(i / song.perBar - Math.round(i / song.perBar)) < 1e-6;
    const x = Math.round((sampleAt(song, i) - t.from) / t.per) + 0.5;
    g.strokeStyle = c(bar ? "line-2" : "line");
    g.globalAlpha = bar ? 1 : Number.isInteger(i) ? 0.75 : 0.4;
    g.beginPath();
    g.moveTo(x, numbers && !bar ? h - 5 : 0);
    g.lineTo(x, h);
    g.stroke();
    g.globalAlpha = 1;
    if (numbers && bar && Math.abs(i / every - Math.round(i / every)) < 1e-6) {
      g.fillStyle = c("text-2");
      g.fillText(String(Math.round(i / song.perBar) + 1), x + 5, h / 2);
    }
  }
}

export function Ruler({ song, t }: { song: Song; t: Time }) {
  const ref = useCanvas((g, w, h, c) => drawGrid(g, song, t, w, h, c, true), [song, t]);
  return (
    <canvas ref={ref} className="ruler" role="slider" aria-label="Playhead" aria-valuemin={0} aria-valuenow={Math.round(sound.at)} tabIndex={0}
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
        sound.seek(sampleAt(song, Math.max(0, Math.round(beatAt(song, sound.now())) + d)));
      }}
    />
  );
}

// ---- Controls ----

export function Slider({ label, value, min, max, step = 1, text, onChange, disabled = false, title }: { label: string; value: number; min: number; max: number; step?: number; text: string; onChange: (v: number) => void; disabled?: boolean; title?: string }) {
  return (
    <label className="slider" title={title}>
      <span>{label}</span>
      <output>{text}</output>
      <input type="range" aria-label={label} aria-valuetext={text} min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} style={{ "--at": `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} />
    </label>
  );
}

/** A number that is typed: taken when left or on Enter, put back when it is none. */
export function Num({ label, value, min, max, step = 1, digits = 0, unit = "", onChange, disabled = false }: { label: string; value: number | null; min: number; max: number; step?: number; digits?: number; unit?: string; onChange: (v: number) => void; disabled?: boolean }) {
  const shown = value === null ? "" : value.toFixed(digits);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const take = (raw: string) => {
    const v = Number(raw.replace(",", ".").replace("−", "-"));
    if (raw.trim() === "" || !Number.isFinite(v)) return setText(shown);
    const n = Math.min(max, Math.max(min, v));
    setText(n.toFixed(digits));
    if (value === null || Math.abs(n - value) > 1e-9) onChange(n);
  };
  return (
    <label className="num">
      <span>{label}</span>
      <input aria-label={label} inputMode="decimal" value={text} data-clean={text === shown || undefined} disabled={disabled} placeholder="mixed" onChange={(e) => setText(e.target.value)} onBlur={(e) => take(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") take(e.currentTarget.value);
          if (e.key === "Escape" && text !== shown) {
            setText(shown);
            e.stopPropagation();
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

/** A name edited in place. */
export function Name({ value, label, onChange, className = "" }: { value: string; label: string; onChange: (v: string) => void; className?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const take = () => {
    if (text.trim() && text.trim() !== value) onChange(text.trim());
    else setText(value);
  };
  return <input className={`name ${className}`} aria-label={label} title={value} data-clean={text === value || undefined} value={text} onChange={(e) => setText(e.target.value)} onBlur={take} onKeyDown={(e) => {
    if (e.key === "Enter") e.currentTarget.blur();
    if (e.key === "Escape" && text !== value) {
      setText(value);
      e.stopPropagation();
    }
  }} />;
}

export function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return <button type="button" role="switch" className="switch" aria-checked={on} aria-label={label} title={label} onClick={() => onChange(!on)} />;
}

/** The windows open now, the last one on top: Esc closes that one, wherever the focus is. */
const open: { close: () => void }[] = [];
export const closeTop = (): boolean => {
  const w = open[open.length - 1];
  w?.close();
  return !!w;
};
/** A floating window. Focus returns to what opened it. */
export function Window({ title, onClose, children, className = "", actions }: { title: string; onClose: () => void; children: ReactNode; className?: string; actions?: ReactNode }) {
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
    <div ref={ref} className={`window glass ${className}`} role="dialog" aria-label={title} tabIndex={-1}>
      <header>
        <h2>{title}</h2>
        {actions}
        <button type="button" className="close" aria-label="Close" onClick={onClose}>×</button>
      </header>
      {children}
    </div>
  );
}
