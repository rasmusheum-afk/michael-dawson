// PAN+'s window (docs/spec/modules/pan-plus.md; draft pp. 71–72), laid out after the owner's PAN+
// artifact: a format bar (Play; Mono, Stereo and Binaural, which is what is heard and what Export
// bounces, for the whole project; Hold for mono; Match loudness; what is heard; a status), the
// timeline (the heard bounce's waveform and its fold-down row), the channels as chips, the panner
// of the channel shown (Link, its position and width links, the pan range, and the three cards),
// the master bridge (each bounce's figures, the Stereo width and the loudness around the head)
// and a line of keys. A strip with the older panner keeps its older window (PanOlder.tsx).
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import {
  balOf, formatOf, setPanPlus, FADER, FADER_MIN_DB, isStereoChannel, panPlusMixOf, placeOf, projectLength, resetPosition, setFaderDb, setFormat, setPanPlusLink, setPanPlusMix, PAIR_SPREAD,
  type Edit, type LinkMode, type OutFormat, type Project, type Track,
} from "@md/project";
import { foldWindow, type BounceFigures, type PanOverview } from "@md/graph";
import { automated } from "./automated.ts";
import { PanKnob } from "./PanKnob.tsx";
import { paintPolar, paintTimeline } from "./panPaint.ts";
import { BinauralCard, MonoCard, resting, StereoCard, StereoInMono, type PanCtx } from "./PanCards.tsx";
import { OlderPanBody } from "./PanOlder.tsx";
import { angFmt, binW, clamp, dB, fmtT, lossDb, lufs, pct, posFmt, sgn, useCanvas, FORMAT_NAME } from "./panKit.ts";
import type { PanView } from "./Desk.tsx";
import type { WinProps } from "./windows.tsx";

const FORMATS: readonly { key: OutFormat; name: string; what: string }[] = [
  { key: "mono", name: "Mono", what: "Everything folded to one channel: what a phone speaker or a mono system plays." },
  { key: "stereo", name: "Stereo", what: "Two speakers: each channel sits between them by its pan." },
  { key: "binaural", name: "Binaural", what: "For headphones: each channel is placed around the head by angle, height and distance." },
];
const LINK_WORDS = ["Off", "Linked", "Offset"] as const;

export function PanPlusBody(p: WinProps) {
  return p.track.panPlus ? <PanPage {...p} /> : <OlderPanBody {...p} />;
}

/** Loudness by direction around the head and in it (the artifact's polar): each channel's
 *  binaural part at its angle (a stereo channel's at its two speakers), the rest in the head. */
function polarOf(q: Project, o: PanOverview | null): { sectors: Float64Array; inHead: number } {
  const sectors = new Float64Array(24);
  let inHead = 0;
  const soloed = q.tracks.some((x) => x.solo);
  for (const x of q.tracks) {
    if (x.mute || (soloed && !x.solo)) continue;
    const g2 = x.gain * x.gain;
    const own = o?.channels.get(x.id)?.energy ?? 0;
    const e = own * g2;
    const eb = (o?.binEnergy.get(x.id) ?? own) * g2;
    const stereo = isStereoChannel(q, x);
    const pp = x.panPlus;
    const w = pp ? binW(stereo, pp.t, pp.blend) : { m: 0, p: 0, b: 1 };
    inHead += e * (w.m * w.m + w.p * w.p);
    const eB = eb * w.b * w.b;
    const az = placeOf(x).az;
    const at = (a: number) => Math.floor((((a % 360) + 360) % 360) / 15) % 24;
    if (stereo) {
      const s = pp?.spread ?? PAIR_SPREAD;
      sectors[at(az - s / 2)]! += eB / 2;
      sectors[at(az + s / 2)]! += eB / 2;
    } else sectors[at(az)]! += eB;
  }
  return { sectors, inHead };
}

/** Which bounce is heard: Mono while held; Binaural falls back to Stereo's figures until it has
 *  been measured. */
function heardOf(view: PanView | null, format: OutFormat): OutFormat {
  if (view?.hold) return "mono";
  return format === "binaural" && !view?.overview?.binaural ? "stereo" : format;
}

function PanPage(p: WinProps) {
  const t = p.track;
  const [shown, setShown] = useState<Project | null>(null);
  const q = shown ?? p.project;
  const tq = q.tracks.find((x) => x.id === t.id) ?? t;
  const pp = tq.panPlus ?? t.panPlus!;
  const stereo = isStereoChannel(q, tq);
  const format = formatOf(p.project);
  const mix = panPlusMixOf(q);
  const view = p.panView?.(t.id) ?? null;
  const o = view?.overview ?? null;
  const hue = `--md-hue-${t.hue % 8}`;
  const { sectors, inHead } = useMemo(() => polarOf(q, o), [q, o]);
  const show = (x: Project | null) => {
    setShown(x);
    p.onPreview(x);
  };
  const select = (id: string) => {
    if (id === t.id) return;
    p.onSelect(id);
    p.onWindows(p.windows.map((w) => (w === p.win ? { strip: id, key: "pan" } : w)));
  };
  const ctx: PanCtx = {
    p, t, q, tq, pp, stereo, format, view, hue, sectors,
    show,
    select,
    dial: (name, make, rest) => ({
      onPreview: (v, alone) => {
        if (v === null) return show(null);
        const r = make(rest ? resting(p.project, t.id) : p.project, v, alone);
        if (r.ok) show(r.project);
      },
      onCommit: (v, alone) => p.onEdit(`${name} · Pan+ · ${t.name}`, (x) => make(x, v, alone)),
    }),
  };
  // ⌘ held: Link is passed over for the dial that moves (its button says so).
  const [alone, setAlone] = useState(false);
  const holdKey = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const setFmt = (f: OutFormat) => {
    if (f !== format) p.onEdit(`Format · ${FORMAT_NAME[f]}`, (x) => setFormat(x, f));
  };
  const toggleLink = () => p.onEdit(`Link ${mix.link ? "off" : "on"} · Pan+`, (x) => setPanPlusMix(x, { link: !mix.link }));
  // The window's keys (the artifact's): 1 2 3 the format, M held for mono, [ ] the channel, L
  // Link, ← → move the playhead a second (⇧ five) where a control does not use them. Listened for
  // on the window itself, so they work wherever its focus is.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const el = e.target as HTMLElement;
    if (el.closest("input, select, textarea")) return;
    const bare = !e.metaKey && !e.ctrlKey && !e.altKey;
    const k = e.key;
    if (bare && (k === "1" || k === "2" || k === "3")) setFmt(FORMATS[Number(k) - 1]!.key);
    else if (bare && (k === "m" || k === "M")) {
      if (!e.repeat && !holdKey.current) {
        holdKey.current = true;
        p.onPanHold?.(true);
      }
    } else if (bare && (k === "l" || k === "L")) {
      if (!e.repeat) toggleLink();
    } else if (bare && (k === "[" || k === "]")) {
      const ids = p.project.tracks.map((x) => x.id);
      const i = ids.indexOf(t.id);
      if (ids.length > 1) select(ids[(i + (k === "]" ? 1 : ids.length - 1)) % ids.length]!);
    } else if (bare && (k === "ArrowLeft" || k === "ArrowRight") && !el.closest(".md-pp-knob, [data-pp-ctl], [role=tab]")) {
      // Before the figures are in, the song's own length.
      const end = o?.length ?? projectLength(p.project);
      const step = p.project.rate * (e.shiftKey ? 5 : 1);
      p.onSeek?.(Math.round(clamp(p.playhead + (k === "ArrowRight" ? step : -step), 0, Math.max(0, end))));
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  useEffect(() => {
    const win = root.current?.closest<HTMLElement>(".md-win");
    if (!win) return;
    const down = (e: KeyboardEvent) => keys.current(e);
    const release = () => {
      if (!holdKey.current) return;
      holdKey.current = false;
      p.onPanHold?.(false);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "m" || e.key === "M") release();
    };
    const mod = (e: KeyboardEvent) => setAlone(e.metaKey || e.ctrlKey);
    win.addEventListener("keydown", down);
    document.addEventListener("keyup", up);
    document.addEventListener("keydown", mod, true);
    document.addEventListener("keyup", mod, true);
    window.addEventListener("blur", release);
    return () => {
      win.removeEventListener("keydown", down);
      document.removeEventListener("keyup", up);
      document.removeEventListener("keydown", mod, true);
      document.removeEventListener("keyup", mod, true);
      window.removeEventListener("blur", release);
      release();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const cycle = (k: "pos" | "wid") => {
    const prev = pp.link[k];
    const next: LinkMode = prev === 1 ? 2 : prev === 2 ? 0 : 1;
    p.onEdit(`${k === "pos" ? "Position" : "Width"} link ${LINK_WORDS[next].toLowerCase()} · Pan+ · ${t.name}`, (x) => setPanPlusLink(x, t.id, k, next));
  };
  return (
    <div className="md-pp" ref={root} data-guide="pan-plus" style={{ ["--c" as string]: `var(${hue})` }}>
      <FormatBar p={p} view={view} format={format} match={mix.match} setFmt={setFmt} />
      <Timeline p={p} view={view} format={format} />
      <section className="md-pp-strip" aria-label="Channels" data-guide="pan-chips">
        {p.project.tracks.map((x) => <Chip key={x.id} p={p} x={x} sel={x.id === t.id} format={format} view={view} select={select} />)}
      </section>
      <section className={`md-pp-panner md-pp-k-${stereo ? "s" : "m"}`} aria-label={`Panner for ${tq.name}`}>
        <div className="md-pp-ph">
          <h2><span className="md-pp-pdot" aria-hidden="true" />{tq.name}</h2>
          <span className="md-pp-sub">{stereo ? "stereo source" : "mono source"}</span>
          <div className="md-pp-lk" role="group" aria-label="Linking" data-guide="pan-link">
            <button className={`md-pp-btn${alone ? " md-pp-bypass" : ""}`} aria-pressed={mix.link} title="Keeps pan, balance, fold and the binaural angle moving together. Hold ⌘ while moving a dial to move it alone." onClick={toggleLink}>
              Link {mix.link ? "on" : "off"}{alone && mix.link ? <span className="md-pp-cnote"> (⌘: this dial alone)</span> : null}
            </button>
            <button className="md-pp-btn" data-s={pp.link.pos} title="Position link for this channel: linked (same position everywhere), offset (moves together, keeps differences) or off" onClick={() => cycle("pos")}>Position: {LINK_WORDS[pp.link.pos]}</button>
            {stereo && <button className="md-pp-btn" data-s={pp.link.wid} title="Width link: mid/side balance and binaural spread" onClick={() => cycle("wid")}>Width: {LINK_WORDS[pp.link.wid]}</button>}
            <span className="md-pp-lab" aria-hidden="true">Range</span>
            <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Pan range that matches the binaural angle" data-guide="pan-range">
              {([30, 60, 90] as const).map((r) => (
                <button key={r} aria-pressed={mix.range === r} onClick={() => mix.range !== r && p.onEdit(`Range ±${r}° · Pan+`, (x) => setPanPlusMix(x, { range: r }))}>±{r}°</button>
              ))}
            </div>
            <button className="md-pp-btn" title="Reset: linked, level, ahead at the default distance, no recorded pass playing" onClick={() => p.onEdit(`Reset · Pan+ · ${t.name}`, (x) => resetPosition(x, t.id))}>Reset</button>
          </div>
        </div>
        <Matrix c={ctx} format={format} setFmt={setFmt} />
        <div className="md-pp-cards md-pp-cell" data-testid="pan-cell" data-cell={`${stereo ? "stereo" : "mono"}-${format}`}>
          <Cell c={ctx} format={format} />
        </div>
      </section>
      <Bridge p={p} view={view} format={format} width={mix.width} sectors={sectors} inHead={inHead} />
      <div className="md-pp-help" data-guide="pan-keys">
        <span><kbd>Space</kbd> play</span>
        <span><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> mono, stereo, binaural</span>
        <span><kbd>M</kbd> hold for mono</span>
        <span><kbd>[</kbd> <kbd>]</kbd> choose channel</span>
        <span><kbd>L</kbd> link</span>
        <span><kbd>⌘</kbd>+drag moves one dial alone</span>
        <span><kbd>⌥</kbd>+drag is fine control</span>
        <span>Double-click a dial to reset it</span>
        <span>Binaural needs headphones. MIT KEMAR measurements (Gardner and Martin, MIT Media Lab, 1994).</span>
      </div>
    </div>
  );
}

function FormatBar({ p, view, format, match, setFmt }: { p: WinProps; view: PanView | null; format: OutFormat; match: boolean; setFmt(f: OutFormat): void }) {
  const tabs = useRef<HTMLDivElement>(null);
  const tabKey = (e: RKeyboardEvent<HTMLDivElement>) => {
    const i = FORMATS.findIndex((x) => x.key === format);
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const j = (i + step + FORMATS.length) % FORMATS.length;
    setFmt(FORMATS[j]!.key);
    // Focus follows the selected tab.
    tabs.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[j]?.focus();
  };
  const hold = view?.hold ?? false;
  const holdOn = (on: boolean) => p.onPanHold?.(on);
  // The binaural renders: how many channels have one, how many are on the way.
  const states = format === "binaural" ? p.project.tracks.map((x) => view?.binState(x.id) ?? null).filter((s) => s !== null) : [];
  const busy = states.filter((s) => s === "progress" || s === "hatched").length;
  const o = view?.overview ?? null;
  const status = !o ? "Measuring…" : busy ? `Rendering binaural ${states.length - busy}/${states.length}…` : !view?.fresh ? "Updating…" : "Ready";
  return (
    <section className="md-pp-bar" aria-label="Transport and format" data-guide="pan-format">
      <button className="md-pp-btn md-pp-primary" aria-label={`${p.playing ? "Stop" : "Play"}, as Space does`} data-guide="comp-play" onClick={() => p.onTogglePlay?.()}>{p.playing ? "Stop" : "Play"}</button>
      <div ref={tabs} className="md-pp-seg" role="tablist" aria-label="Format: what you hear and what Export bounces" onKeyDown={tabKey}>
        {FORMATS.map((x, i) => (
          <button key={x.key} role="tab" aria-selected={x.key === format} tabIndex={x.key === format ? 0 : -1} onClick={() => setFmt(x.key)} title={`${x.what} The format is the whole project's. Key ${i + 1}.`}>
            <kbd aria-hidden="true">{i + 1}</kbd>{x.name}
          </button>
        ))}
      </div>
      <button
        className="md-pp-btn"
        aria-pressed={hold}
        data-guide="pan-hold"
        title="Hold to hear the mono bounce, whichever format you are in (or hold M)"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          holdOn(true);
          e.preventDefault();
        }}
        onPointerUp={() => holdOn(false)}
        onPointerCancel={() => holdOn(false)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) holdOn(true);
        }}
        onKeyUp={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          holdOn(false);
        }}
        onBlur={() => hold && holdOn(false)}
      >
        <kbd aria-hidden="true">M</kbd>Hold for mono
      </button>
      <label className="md-pp-chk" data-guide="pan-match">
        <input type="checkbox" checked={match} onChange={(e) => p.onEdit(`Match loudness ${e.currentTarget.checked ? "on" : "off"} · Pan+`, (x) => setPanPlusMix(x, { match: !match }))} />
        Match loudness
      </label>
      <span className="md-pp-heard" aria-live="polite">Hearing: {hold ? "Mono (held)" : FORMAT_NAME[format]}{format === "binaural" && !hold && busy ? " (stand-ins while binaural renders)" : ""}</span>
      <div className="md-pp-status" role="status" data-s={status === "Ready" ? "ok" : "busy"}>{status}</div>
    </section>
  );
}

function Timeline({ p, view, format }: { p: WinProps; view: PanView | null; format: OutFormat }) {
  const o = view?.overview ?? null;
  const heard = heardOf(view, format);
  const f: BounceFigures | null = o ? (heard === "mono" ? o.mono : heard === "binaural" ? o.binaural : o.stereo) : null;
  // Before the figures are in, the song's own length, so the playhead can still be moved.
  const length = o?.length ?? projectLength(p.project);
  const at = length > 0 ? clamp(p.playhead / length, 0, 1) : 0;
  const win = foldWindow(p.project.rate);
  const ref = useCanvas((g, w, h, v) => paintTimeline(g, w, h, v, { peaks: f?.peaks ?? null, flags: f?.flags ?? null, gain: f ? 10 ** (f.gainDb / 20) : 1, win, length, at, monoBounce: heard === "mono" && !!f }), [f, at, win, length, heard]);
  const rate = p.project.rate;
  return (
    <section className="md-pp-stage" aria-label="Timeline" data-guide="pan-timeline">
      <div className="md-pp-stagebar">
        <span>Waveform of the format you hear, then a fold-down row:</span>
        <span><i className="md-pp-key md-pp-lg-safe" aria-hidden="true" />safe (a thin line)</span>
        <span><i className="md-pp-key md-pp-lg-warn" aria-hidden="true" />some loss (half)</span>
        <span><i className="md-pp-key md-pp-lg-bad" aria-hidden="true" />heavy loss in mono (whole)</span>
        <span>Click to seek.</span>
        <div className="md-pp-time">{fmtT(p.playhead / rate)} / {fmtT(length / rate)}</div>
      </div>
      <canvas
        ref={ref}
        className="md-pp-tl"
        tabIndex={0}
        aria-label="Timeline: waveform of the format you hear and, below it, where the mix loses level when folded to mono. Click to move the playhead; the left and right arrows move it a second."
        onPointerDown={(e) => {
          if (e.button !== 0 || length <= 0) return;
          const r = e.currentTarget.getBoundingClientRect();
          p.onSeek?.(Math.round(clamp((e.clientX - r.left) / r.width, 0, 1) * length));
        }}
      />
    </section>
  );
}

const STEM = {
  hatched: { k: "stale", t: "Out of date: the stand-in plays until the new binaural render is ready" },
  progress: { k: "busy", t: "Rendering binaural…" },
  outlined: { k: "draft", t: "A draft binaural render plays; the final is on its way" },
  solid: { k: "fresh", t: "Binaural render is up to date" },
} as const;

function Chip({ p, x, sel, format, view, select }: { p: WinProps; x: Track; sel: boolean; format: OutFormat; view: PanView | null; select(id: string): void }) {
  const st = isStereoChannel(p.project, x);
  const pp = x.panPlus;
  const where = format === "binaural"
    ? `${angFmt(placeOf(x).az)}${st ? ` ±${Math.round((pp?.spread ?? PAIR_SPREAD) / 2)}°` : ""}`
    : format === "mono"
      ? st && pp ? `fold ${posFmt(pp.fold)}` : "level only"
      : posFmt(st && pp ? balOf(pp) : x.pan);
  const [live, setLive] = useState<number | null>(null);
  const a = automated(p, x, FADER, live);
  const [l, r] = p.meters.get(x.id) ?? [0, 0];
  const u = clamp((20 * Math.log10(Math.max(l, r) + 1e-5) + 54) / 48, 0, 1);
  const bs = format === "binaural" ? (view?.binState(x.id) ?? null) : null;
  const level = Number.isFinite(a.value) ? a.value : FADER_MIN_DB;
  return (
    <div className={`md-pp-chan${sel ? " md-pp-sel" : ""}${x.mute ? " md-pp-off" : ""}`} style={{ ["--c" as string]: `var(--md-hue-${x.hue % 8})` }} role="group" aria-label={`${x.name}, ${st ? "stereo" : "mono"}, ${where}`}>
      <button className="md-pp-cname" aria-pressed={sel} title={sel ? `${x.name} is shown` : `Show ${x.name} in PAN+`} onClick={() => select(x.id)}>
        <i className="md-pp-cdot" aria-hidden="true" />
        <span className="md-pp-nm">{x.name}</span>
        <span className="md-pp-kd">{st ? "stereo" : "mono"}</span>
      </button>
      <div className="md-pp-meter" aria-hidden="true"><i style={{ transform: `scaleX(${u.toFixed(3)})` }} /></div>
      <span className="md-pp-cpos">{where}</span>
      <div className="md-pp-ms">
        <button className="md-pp-mb" aria-pressed={x.mute} aria-label={`Mute ${x.name}`} title="Mute" onClick={() => p.onTrack(x.id, { mute: !x.mute })}>M</button>
        <button className="md-pp-mb" aria-pressed={x.solo} aria-label={`Solo ${x.name}`} title="Solo" onClick={() => p.onTrack(x.id, { solo: !x.solo })}>S</button>
      </div>
      {bs && <span className={`md-pp-stem md-pp-stem-${STEM[bs].k}`} role="img" aria-label={STEM[bs].t} title={STEM[bs].t} />}
      <PanKnob
        label="Level"
        mini
        value={level}
        min={-24}
        max={6}
        step={0.5}
        bi
        def={0}
        fmt={(v) => (v <= FADER_MIN_DB ? "−∞ dB" : `${sgn(v, 1)} dB`)}
        note={`, ${x.name}${a.words}`}
        className={a.className}
        onPointerDownCapture={a.capture}
        onPreview={(v) => {
          setLive(v);
          if (a.riding) return p.onRide(a.key, v);
          if (v === null) return p.onPreview(null);
          const e: Edit = setFaderDb(p.project, x.id, v);
          if (e.ok) p.onPreview(e.project);
        }}
        onCommit={(v) => {
          if (!a.riding) p.onEdit(`Fader · ${x.name}`, (y) => setFaderDb(y, x.id, v));
        }}
      />
    </div>
  );
}

/** The bridge's fold line: how much the bounce loses folded to mono, overall and at its worst
 *  half second, in words as well as in colour. */
function FoldLine({ f }: { f: BounceFigures | null }) {
  if (!f || !f.flags || !f.flags.length) return null;
  let worst = 1;
  for (const r of f.flags) if (r < worst) worst = r;
  const cls = worst < -0.5 ? "bad" : worst < 0 ? "warn" : "ok";
  return (
    <span className={`md-pp-${cls}`}>
      {worst < -0.5 ? "Check: " : worst < 0 ? "Some loss: " : "Safe: "}the mono sum is {dB(lossDb(f.rho))} dB against the power sum, worst half second {dB(lossDb(worst))} dB
    </span>
  );
}

function Bridge({ p, view, format, width, sectors, inHead }: { p: WinProps; view: PanView | null; format: OutFormat; width: number; sectors: Float64Array; inHead: number }) {
  const o = view?.overview ?? null;
  const m = o?.mono ?? null;
  const s = o?.stereo ?? null;
  const b = o?.binaural ?? null;
  const peak = (f: BounceFigures) => `${dB(20 * Math.log10(f.peak * 10 ** (f.gainDb / 20) + 1e-9))} dBFS`;
  const polar = useCanvas((g, w, h, v) => paintPolar(g, w, h, v, { sectors, inHead }), [sectors, inHead]);
  let total = inHead;
  for (const x of sectors) total += x;
  const waiting = format === "binaural" ? "rendering…" : "—";
  const binWhy = format === "binaural" ? "waiting for the binaural render" : "measured in the Binaural format";
  return (
    <section className="md-pp-bridge" aria-label="Master bridge" data-guide="pan-bridge">
      <h2>Master bridge</h2>
      <p className="md-pp-sub">One mix, three bounces. With Match loudness, Mono and Binaural play as loud as Stereo, so switching formats does not trick the ear.</p>
      <div className="md-pp-panels">
        <div className="md-pp-mp">
          <h3><b className="md-pp-ft" data-t="M" aria-hidden="true">M</b> Mono</h3>
          <dl>
            <dt>Loudness</dt><dd>{m ? lufs(m.lufs) : "—"}</dd>
            <dt>Peak</dt><dd>{m ? peak(m) : "—"}</dd>
            <dt>Gain</dt><dd>{m ? `${dB(m.gainDb)} dB match` : ""}</dd>
          </dl>
          <p className="md-pp-cnote">Each stereo channel uses its own fold dial. Mono sources only keep their level.</p>
        </div>
        <div className="md-pp-mp">
          <h3><b className="md-pp-ft" data-t="S" aria-hidden="true">S</b> Stereo</h3>
          <dl>
            <dt>Loudness</dt><dd>{s ? lufs(s.lufs) : "—"}</dd>
            <dt>Peak</dt><dd>{s ? peak(s) : "—"}</dd>
            <dt>Correlation</dt><dd>{s ? s.rho.toFixed(2) : "—"}</dd>
            <dt>Side vs mid</dt><dd>{s ? `${dB(s.side)} dB` : "—"}</dd>
            <dt>Left vs right</dt><dd>{s ? `${dB(s.bal)} dB` : "—"}</dd>
          </dl>
          <div className="md-pp-knobs" data-guide="pan-width">
            <PanKnob
              label="Width"
              tag="S"
              value={width}
              min={0}
              max={2}
              step={0.01}
              def={1}
              fmt={pct}
              onPreview={(v) => {
                if (v === null) return p.onPreview(null);
                const r = setPanPlusMix(p.project, { width: v });
                if (r.ok) p.onPreview(r.project);
              }}
              onCommit={(v) => p.onEdit("Width · Pan+", (x) => setPanPlusMix(x, { width: v }))}
            />
          </div>
          <p className="md-pp-ro"><FoldLine f={s} /></p>
        </div>
        <div className="md-pp-mp">
          <h3><b className="md-pp-ft" data-t="B" aria-hidden="true">B</b> Binaural</h3>
          <div className="md-pp-bm">
            <dl>
              <dt>Loudness</dt><dd>{b ? lufs(b.lufs) : waiting}</dd>
              <dt>Peak</dt><dd>{b ? peak(b) : "—"}</dd>
              <dt>Ears L / R</dt><dd>{b && b.earL !== undefined && b.earR !== undefined ? `${dB(b.earL)} / ${dB(b.earR)} LUFS` : "—"}</dd>
              <dt>Ear correlation</dt><dd>{b && b.iacc !== undefined ? b.iacc.toFixed(2) : "—"}</dd>
              <dt>Inside the head</dt><dd>{b && total > 0 ? `${Math.round((100 * inHead) / total)}%` : "—"}</dd>
              <dt>Gain</dt><dd>{b ? `${dB(b.gainDb)} dB match` : ""}</dd>
            </dl>
            <canvas ref={polar} className="md-pp-cv md-pp-polar" role="img" aria-label="Loudness by direction around the head, with the in-head share in the centre" data-guide="pan-polar" />
          </div>
          <p className="md-pp-ro"><FoldLine f={b} /></p>
        </div>
      </div>
      <div className="md-pp-compat">
        <h3>Compatibility</h3>
        <p className="md-pp-ro">
          {s && <>Stereo → mono: <FoldLine f={s} /><br /></>}
          Binaural → mono: {b ? <FoldLine f={b} /> : binWhy}
        </p>
      </div>
    </section>
  );
}

// ---- The format matrix (owner's list, 2026-12-19) ----
// A channel's source (mono or stereo) in the project's format (mono, stereo or binaural) is one of
// six cells. The matrix names all six; the cell this channel is in now opens below it with only
// the settings that count there.

const CELL_WORDS: Record<"mono" | "stereo", Record<OutFormat, string>> = {
  mono: { mono: "Level only", stereo: "Pan", binaural: "Mono or binaural" },
  stereo: { mono: "What the mono bounce keeps", stereo: "Balance and width", binaural: "Keep stereo or binaural" },
};

function Matrix({ c, format, setFmt }: { c: PanCtx; format: OutFormat; setFmt(f: OutFormat): void }) {
  const row = c.stereo ? "stereo" : "mono";
  return (
    <table className="md-pp-matrix" data-guide="pan-matrix" data-testid="pan-matrix" aria-label={`Source and format: ${c.tq.name} is a ${row} source in the ${FORMAT_NAME[format]} format`}>
      <thead>
        <tr>
          <th scope="col"><span className="md-sr">Source</span></th>
          {FORMATS.map((f) => <th key={f.key} scope="col">in {f.name}</th>)}
        </tr>
      </thead>
      <tbody>
        {(["mono", "stereo"] as const).map((r) => (
          <tr key={r} className={r === row ? "md-pp-mrow" : "md-pp-mother"}>
            <th scope="row">{r === "mono" ? "Mono source" : "Stereo source"}</th>
            {FORMATS.map((f) => {
              const here = r === row && f.key === format;
              return (
                <td key={f.key}>
                  <button
                    className={`md-pp-mcell${here ? " md-pp-here" : ""}`}
                    aria-current={here ? "true" : undefined}
                    disabled={r !== row}
                    title={r !== row ? `${c.tq.name} is a ${row} source, so this cell is for other channels.` : here ? "The cell this channel is in now." : `Switch the project to ${f.name} (key ${FORMATS.indexOf(f) + 1}).`}
                    onClick={() => setFmt(f.key)}
                  >
                    {here && <span aria-hidden="true">● </span>}{CELL_WORDS[r][f.key]}
                  </button>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The cell's choice in Binaural: a mono source stays mono (in the middle of the head) or is
 *  placed binaurally; a stereo source keeps its stereo or is placed binaurally. One step. */
function BinChoice({ c }: { c: PanCtx }) {
  const { p, t, pp, stereo } = c;
  const bin = stereo ? pp.blend.b >= Math.max(pp.blend.s, pp.blend.m) && pp.blend.b > 0 : pp.t >= 0.5;
  const mixed = stereo ? [pp.blend.m, pp.blend.s, pp.blend.b].filter((x) => x > 0.01).length > 1 : pp.t > 0.01 && pp.t < 0.99;
  const other = stereo ? "Keep stereo" : "Mono";
  const pick = (toBin: boolean) => {
    if (toBin === bin && !mixed) return;
    const patch = stereo ? { blend: toBin ? { m: 0, s: 0, b: 1 } : { m: 0, s: 1, b: 0 } } : { t: toBin ? 1 : 0 };
    p.onEdit(`${toBin ? "Binaural" : other} · Pan+ · ${t.name}`, (x) => setPanPlus(x, t.id, patch));
  };
  return (
    <div className="md-pp-choice" data-guide="pan-choice">
      <div className="md-pp-seg" role="radiogroup" aria-label={`In Binaural, ${t.name} is`}>
        <button role="radio" aria-checked={!bin} onClick={() => pick(false)}>{other}</button>
        <button role="radio" aria-checked={bin} onClick={() => pick(true)}>Binaural</button>
      </div>
      <span className="md-pp-cnote">
        {stereo
          ? bin ? "Placed around the head: angle, height, distance, spread and the ears' filtering." : "Plays as the stereo mix does, left and right in the two ears."
          : bin ? "Placed around the head: angle, height, distance and the ears' filtering." : "Stays in the middle of the head, as in a mono bounce: no placement."}
        {mixed ? " This channel had a blend from an older version; choosing sets it whole." : ""}
      </span>
    </div>
  );
}

function Cell({ c, format }: { c: PanCtx; format: OutFormat }) {
  const { stereo, pp } = c;
  const heard = "Heard now";
  if (format === "mono") return stereo ? <StereoInMono c={c} /> : <MonoCard c={c} active note={heard} />;
  if (format === "stereo") return <StereoCard c={c} active note={heard} />;
  const bin = stereo ? pp.blend.b >= Math.max(pp.blend.s, pp.blend.m) && pp.blend.b > 0 : pp.t >= 0.5;
  return (
    <>
      <BinChoice c={c} />
      {bin ? <BinauralCard c={c} active note={heard} zero={false} /> : stereo ? <StereoCard c={c} active note="Kept as stereo in Binaural" /> : null}
    </>
  );
}
