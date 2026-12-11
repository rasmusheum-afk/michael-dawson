// PAN+'s window for a strip with the older panner (docs/spec/modules/pan-plus.md; draft pp. 71–72):
// a channel from a project before format 30, a group bus or an aux. A channel can take the
// artifact's panner from here ("Use PAN+'s panner"). The Mono / Stereo / Binaural
// tabs choose what is heard (the global format) and which panner is shown. The panner header has
// Link and Reset and a line saying what Link ties together. Mono: a sentence, since pan does not
// apply. Stereo: the pan. Binaural: the top-down scene (a 360° ring, distance rings and the puck
// for angle and distance), the height strip beside it, and Motion: while playing, the puck follows
// the hand and writes a path, thinned into breakpoints when the hand lets go. The path shows a dot
// at every beat. Until the channel's binaural render is ready it plays a stand-in, a plain
// ear-difference preview with head shadow, and the window says so.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import {
  beatAt, beatTime, DEFAULT_DIST, formatOf, linkMode, placeAt, placeOf, positionOf, PLACE_RANGES, resetPosition, setFormat, setMotionPass, setPan, setPlace, setPlaceLinked, usePanPlus, PAN,
  type OutFormat, type Place, type PlacePoint,
} from "@md/project";
import { Slider } from "./Slider.tsx";
import { automated } from "./automated.ts";
import { paintSetup, type WinProps } from "./windows.tsx";

const FORMATS: readonly { key: OutFormat; name: string; what: string }[] = [
  { key: "mono", name: "Mono", what: "Everything folded to one channel: what a phone speaker or a mono system plays." },
  { key: "stereo", name: "Stereo", what: "Two speakers: each channel sits between them by its pan." },
  { key: "binaural", name: "Binaural", what: "For headphones: each channel is placed around the head by angle, height and distance." },
];

const STATE_TEXT = {
  hatched: "Out of date: this channel plays the stand-in, a preview of the time and level differences between the ears, until its render is ready.",
  progress: "Rendering binaural… the stand-in plays meanwhile.",
  outlined: "Draft binaural render playing; the final is on its way.",
  solid: "Binaural render ready.",
} as const;

const SCENE = 248;
const [DMIN, DMAX] = PLACE_RANGES.dist;
/** Distance to the scene's radius (0 to 1): logarithmic, so near distances get room. */
const rOf = (d: number) => 0.12 + 0.88 * (Math.log(d / DMIN) / Math.log(DMAX / DMIN));
const dOf = (r: number) => DMIN * Math.exp(((Math.min(1, Math.max(0.12, r)) - 0.12) / 0.88) * Math.log(DMAX / DMIN));
const RINGS = [0.5, 1, 2, 5, 10];

const fmtAz = (az: number) => (Math.abs(az) < 0.5 ? "ahead" : Math.abs(Math.abs(az) - 180) < 0.5 ? "behind" : `${Math.round(Math.abs(az))}° ${az < 0 ? "left" : "right"}`);
const fmtEl = (el: number) => (Math.abs(el) < 0.5 ? "level" : `${Math.round(Math.abs(el))}° ${el < 0 ? "below" : "above"}`);
const fmtDist = (d: number) => `${d.toFixed(d < 1 ? 2 : 1)} m`;
const round1 = (x: number) => Math.round(x * 10) / 10;

export function OlderPanBody(p: WinProps) {
  const t = p.track;
  const format = formatOf(p.project);
  const pos = positionOf(t);
  // A PAN+ channel's angle follows its pan under Link (the artifact's); an older one's under its
  // own link.
  const linked = t.panPlus ? linkMode(p.project, t, "pos") !== 0 : pos.linked;
  const view = p.panView?.(t.id) ?? null;
  const tab = (f: OutFormat) => {
    if (f !== format) p.onEdit(`Format · ${FORMATS.find((x) => x.key === f)!.name}`, (q) => setFormat(q, f));
  };
  const tabs = useRef<HTMLDivElement>(null);
  const tabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = FORMATS.findIndex((x) => x.key === format);
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const j = (i + step + FORMATS.length) % FORMATS.length;
    tab(FORMATS[j]!.key);
    // Focus follows the selected tab.
    tabs.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[j]?.focus();
  };
  const f = FORMATS.find((x) => x.key === format)!;
  return (
    <div className="md-pan" data-guide="pan-plus-older">
      {p.project.tracks.some((x) => x.id === t.id) && (
        <div className="md-row" data-guide="pan-older">
          <p className="md-note" style={{ flex: 1 }}>{t.name} keeps the older panner it was made with. PAN+'s panner adds the Mono fold, the left and right gains, mid/side and the binaural blend.</p>
          <button className="md-wb" data-testid="pan-use" onClick={() => p.onEdit(`Use PAN+'s panner · ${t.name}`, (q) => usePanPlus(q, t.id))}>Use PAN+'s panner</button>
        </div>
      )}
      <div ref={tabs} className="md-tabs" role="tablist" aria-label="Format: what you hear and what Export bounces" onKeyDown={tabKey}>
        {FORMATS.map((x) => (
          <button key={x.key} role="tab" aria-selected={x.key === format} tabIndex={x.key === format ? 0 : -1} className="md-tab" onClick={() => tab(x.key)} title={`${x.what} The format is the whole project's.`}>{x.name}</button>
        ))}
      </div>
      <div>
        <b>{f.name}</b>
        <p className="md-note">{f.what}</p>
      </div>
      <div className="md-row">
        <button className="md-wb" role="switch" aria-checked={linked} aria-label="Link the binaural angle to the pan" title="Link: the pan and the binaural angle move together" onClick={() => p.onEdit(`${linked ? "Unlink" : "Link"} · Pan+ · ${t.name}`, (q) => setPlaceLinked(q, t.id, !linked))}>
          Link {linked ? "on" : "off"}
        </button>
        <button className="md-wb" aria-label={`Reset Pan+ on ${t.name}`} title="Reset: linked, level, at the default distance, no recorded pass playing" onClick={() => p.onEdit(`Reset · Pan+ · ${t.name}`, (q) => resetPosition(q, t.id))}>Reset</button>
      </div>
      <p className="md-note" data-testid="pan-link-line">{linked ? "Pan and the binaural angle move together." : "The binaural angle is set on its own; the pan sets Mono and Stereo."}</p>
      {format === "mono" && <p className="md-note" data-testid="pan-mono">In Mono every channel is folded to the centre, so pan does not apply. The pan and the binaural place are kept for the other formats.</p>}
      {format === "stereo" && <StereoPan {...p} />}
      {format === "binaural" && <Binaural {...p} view={view} />}
    </div>
  );
}

function StereoPan(p: WinProps) {
  const t = p.track;
  const [live, setLive] = useState<number | null>(null);
  const a = automated(p, t, PAN, live);
  const v = a.value;
  return (
    <div className="md-row" onPointerDownCapture={a.capture}>
      <span className="md-lbl">Pan</span>
      <Slider
        className={`md-hbar md-centred${a.className}`}
        label={`Pan, ${t.name}${a.words}`}
        value={v}
        min={-1}
        max={1}
        step={0.05}
        fine={0.01}
        neutral={0}
        text={panText}
        onPreview={(x) => {
          setLive(x);
          // Armed and playing, the move rides the pan lane; letting go glides back to it.
          if (a.riding) return p.onRide(a.key, x);
          if (x === null) p.onPreview(null);
          else { const r = setPan(p.project, t.id, x); if (r.ok) p.onPreview(r.project); }
        }}
        onCommit={(x) => { if (!a.riding) p.onEdit(`Pan · ${t.name}`, (q) => setPan(q, t.id, x)); }}
      >
        {a.ghost !== null && <b className="md-ghost-h" style={{ ["--g" as string]: String((a.ghost + 1) / 2) }} aria-hidden="true" />}
        <i />
      </Slider>
      <output className="md-val">{panText(v)}</output>
    </div>
  );
}

const panText = (x: number) => (Math.abs(x) < 0.005 ? "Centre" : `${Math.round(Math.abs(x) * 100)} ${x < 0 ? "left" : "right"}`);

function Binaural(p: WinProps & { view: ReturnType<NonNullable<WinProps["panView"]>> | null }) {
  const t = p.track;
  const v = p.view;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [live, setLive] = useState<Place | null>(null);
  const [motion, setMotion] = useState(false);
  const drag = useRef<{ recording: boolean } | null>(null);
  const pos = positionOf(t);
  const path = v?.path ?? [];
  const moving = pos.active >= 0;
  // The puck: the live drag, else the path at the playhead (it follows a recorded pass).
  const at = v?.playhead ?? 0;
  const here: Place = live ?? (moving ? placeAt(path, at) : placeOf(t));

  const previewPlace = (pl: Place) => {
    // A preview plays the resting place, no pass, so the stand-in follows the hand.
    const q = pos.active >= 0 ? setMotionPass(p.project, t.id, -1) : null;
    const base = q && q.ok ? q.project : p.project;
    const r = setPlace(base, t.id, pl);
    if (r.ok) p.onPreview(r.project);
  };

  const fromPointer = (e: RPointerEvent<HTMLCanvasElement>): Place => {
    const b = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - b.left) / b.width - 0.5;
    const y = (e.clientY - b.top) / b.height - 0.5;
    const r = Math.hypot(x, y) * 2;
    // Whole degrees; ⌥ fine-tunes to tenths.
    const raw = (Math.atan2(x, -y) * 180) / Math.PI;
    const az = e.altKey ? round1(raw) : Math.round(raw);
    return { az: Math.max(-180, Math.min(180, az)), el: here.el, dist: round1(Math.max(DMIN, Math.min(DMAX, dOf(r)))) };
  };

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    const recording = motion && !!v?.playing;
    drag.current = { recording };
    const pl = fromPointer(e);
    setLive(pl);
    previewPlace(pl);
    if (recording) p.onMotion?.(t.id, pl);
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!drag.current) return;
    const pl = fromPointer(e);
    setLive(pl);
    previewPlace(pl);
    if (drag.current.recording) p.onMotion?.(t.id, pl);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    const pl = live;
    setLive(null);
    if (!d) return;
    if (d.recording) {
      p.onMotion?.(t.id, null);
      return;
    }
    p.onPreview(null);
    if (pl) p.onEdit(`Place · Pan+ · ${t.name}`, (q) => setPlace(q, t.id, { az: pl.az, dist: pl.dist }));
  };

  // Arrows: ←/→ turn the angle 5° (⌥ 1°), ↑/↓ move the distance 0.1 m; each press is one step.
  const key = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const fine = e.altKey;
    const base = placeOf(t);
    let patch: Partial<Place> | null = null;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      let az = base.az + (e.key === "ArrowRight" ? 1 : -1) * (fine ? 1 : 5);
      if (az > 180) az -= 360;
      if (az < -180) az += 360;
      patch = { az };
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      patch = { dist: round1(Math.max(DMIN, Math.min(DMAX, base.dist + (e.key === "ArrowUp" ? 1 : -1) * (fine ? 0.01 : 0.1)))) };
    } else if (e.key === "Home") patch = { az: 0, dist: DEFAULT_DIST };
    if (!patch) return;
    e.preventDefault();
    e.stopPropagation();
    p.onEdit(`Place · Pan+ · ${t.name}`, (q) => setPlace(q, t.id, patch));
  };

  // Paint only when what is drawn changed (a theme change re-renders the window too).
  const rec = v?.recording ?? null;
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const s = paintSetup(c);
    if (!s) return;
    const { g, w, h, v: css } = s;
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) / 2 - 16;
    const xy = (pl: Place): [number, number] => {
      const r = rOf(pl.dist) * R;
      const a = (pl.az * Math.PI) / 180;
      return [cx + r * Math.sin(a), cy - r * Math.cos(a)];
    };
    g.lineWidth = 1;
    g.strokeStyle = css("--md-line");
    g.fillStyle = css("--md-text-3");
    g.font = `10px ${css("--md-mono")}`;
    for (const d of RINGS) {
      g.beginPath();
      g.arc(cx, cy, rOf(d) * R, 0, Math.PI * 2);
      g.stroke();
      // Labelled behind-right, away from the default place ahead.
      g.fillText(`${d} m`, cx + 0.5 * rOf(d) * R + 2, cy + 0.866 * rOf(d) * R);
    }
    // The 360° ring's marks every 30°.
    for (let a = 0; a < 360; a += 30) {
      const r = (a * Math.PI) / 180;
      g.beginPath();
      g.moveTo(cx + R * Math.sin(r), cy - R * Math.cos(r));
      g.lineTo(cx + (R + 6) * Math.sin(r), cy - (R + 6) * Math.cos(r));
      g.stroke();
    }
    // Ahead, behind, left and right written at the ring.
    g.fillStyle = css("--md-text-2");
    g.textAlign = "center";
    g.fillText("ahead", cx, cy - R - 5);
    g.fillText("behind", cx, cy + R + 13);
    g.textAlign = "left";
    g.fillText("L", 2, cy + 3);
    g.textAlign = "right";
    g.fillText("R", w - 2, cy + 3);
    g.textAlign = "left";
    // The head, nose ahead.
    g.strokeStyle = css("--md-text-2");
    g.beginPath();
    g.arc(cx, cy, 9, 0, Math.PI * 2);
    g.moveTo(cx - 4, cy - 8);
    g.lineTo(cx, cy - 14);
    g.lineTo(cx + 4, cy - 8);
    g.stroke();
    // The path playing (a recorded pass), with a dot at every beat; the take in progress on top.
    const drawPath = (pts: readonly PlacePoint[], colour: string, dash: number[]) => {
      if (pts.length < 2) return;
      g.strokeStyle = colour;
      g.setLineDash(dash);
      g.beginPath();
      const a0 = pts[0]!.at;
      const a1 = pts[pts.length - 1]!.at;
      const steps = Math.min(400, Math.max(2, pts.length * 4));
      for (let i = 0; i <= steps; i++) {
        const [x, y] = xy(placeAt(pts, a0 + ((a1 - a0) * i) / steps));
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = colour;
      const b0 = Math.ceil(beatAt(p.project, a0));
      for (let b = b0; b < b0 + 2000; b++) {
        const tb = beatTime(p.project, b);
        if (tb > a1) break;
        const [x, y] = xy(placeAt(pts, tb));
        g.beginPath();
        g.arc(x, y, 1.8, 0, Math.PI * 2);
        g.fill();
      }
    };
    if (moving) drawPath(path, css("--md-text-3"), [4, 3]);
    if (rec && rec.length) drawPath(rec, css("--md-amber"), []);
    // The puck, filled; a ring around it while Motion is armed.
    const [px, py] = xy(here);
    g.fillStyle = css("--md-blue");
    g.beginPath();
    g.arc(px, py, 7, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = css("--md-text");
    g.stroke();
    if (motion) {
      g.strokeStyle = css("--md-amber");
      g.beginPath();
      g.arc(px, py, 11, 0, Math.PI * 2);
      g.stroke();
    }
    // The recording grows in place, so its length is part of what is drawn.
  }, [here.az, here.el, here.dist, path, rec, rec?.length, motion, moving, p.project]);

  const [liveEl, setLiveEl] = useState<number | null>(null);
  const el = liveEl ?? here.el;
  const state = v?.state ?? null;
  return (
    <div className="md-binaural">
      <div className="md-row" style={{ alignItems: "stretch", gap: 12 }}>
        <canvas
          ref={canvas}
          className="md-scene"
          width={SCENE}
          height={SCENE}
          style={{ width: SCENE, height: SCENE }}
          tabIndex={0}
          role="application"
          aria-label={`Binaural scene, ${t.name}: ${fmtAz(here.az)}, ${fmtEl(here.el)}, ${fmtDist(here.dist)}. Left and right arrows turn 5 degrees, with Option 1 degree; up moves further, down nearer; Home puts it ahead at the default distance.`}
          data-testid="pan-scene"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onKeyDown={key}
        />
        <div className="md-col" style={{ alignItems: "center" }}>
          <span className="md-lbl">Height</span>
          <Slider
            className="md-vbar"
            vertical
            label={`Height, ${t.name}`}
            value={el}
            min={PLACE_RANGES.el[0]}
            max={PLACE_RANGES.el[1]}
            step={5}
            fine={1}
            neutral={0}
            text={fmtEl}
            onPreview={(x) => { setLiveEl(x); if (x === null) p.onPreview(null); else previewPlace({ ...here, el: x }); }}
            onCommit={(x) => p.onEdit(`Height · Pan+ · ${t.name}`, (q) => setPlace(q, t.id, { el: x }))}
          ><i /></Slider>
          <span className="md-val" aria-hidden="true">{fmtEl(el)}</span>
        </div>
      </div>
      <p className="md-note" data-testid="pan-place">{fmtAz(here.az)} · {fmtEl(here.el)} · {fmtDist(here.dist)}</p>
      <div className="md-row">
        <button className="md-wb" aria-pressed={motion} aria-label="Motion" data-testid="pan-motion" title="Motion: while playing, the puck follows your hand and writes a path" onClick={() => setMotion(!motion)}>
          {motion ? <><span aria-hidden="true">● </span>Motion armed</> : "Motion"}
        </button>
        <label className="md-lbl" htmlFor={`pass-${t.id}`}>Pass</label>
        <select
          id={`pass-${t.id}`}
          value={pos.active}
          aria-label={`Recorded pass playing, ${t.name}`}
          onChange={(e) => {
            const n = Number(e.target.value);
            p.onEdit(`Pass · Pan+ · ${t.name}`, (q) => setMotionPass(q, t.id, n));
          }}
        >
          <option value={-1}>None: rests in place</option>
          {pos.passes.map((x, i) => <option key={i} value={i}>Pass {i + 1} ({x.length} points)</option>)}
        </select>
      </div>
      {motion && !v?.playing && <p className="md-note">Play, then drag the puck to record. Letting go glides back to the path over half a second.</p>}
      {state && (live || rec) ? (
        <p className="md-note" role="status" data-testid="pan-state" data-state="hatched">While you move the puck the stand-in plays, a preview of the time and level differences between the ears; the binaural render follows when you let go.</p>
      ) : state ? (
        <p className="md-note" role="status" data-testid="pan-state" data-state={state}>{STATE_TEXT[state]}</p>
      ) : null}
    </div>
  );
}
