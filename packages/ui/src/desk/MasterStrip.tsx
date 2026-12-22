// The master strip (build prompt, The Desk; draft pp. 12–13): the final sum, between the channels
// and the auxes. Its own module list on a graphite-and-amber plate, in the master order (Master
// EQ, Master Compressor, Maximizer, Metering; provisional), then the fader with an amber knob and
// larger meters. No Send tile and no Pan+. Its modules render over the whole song (rendered
// path): the strip says whether the render is out of date, rendering or ready.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import {
  addMasterModule, formatOf, gainToDb, masterModulesFor, masterOf, setFormat, type OutFormat, MASTER_ID, MASTER_NAMES, MASTER_ORDER, removeModule, setModuleBypass, MAXIMIZER_RANGES, removeMasterModule, setMasterGainDb, setMaximizer, setMasterBypass, useLoudnessMaximizer,
  FADER_MIN_DB, MODULE_NAMES, type Edit, type Module, type MasterEqModule, type MaximizerModule, type MetricsModule, type MaxTiming, type MasterModule, type Project,
} from "@md/project";
import { useChainMore } from "./chainMore.ts";
import { Meter } from "./Meter.tsx";
import { DESK_FADER, Slider } from "./Slider.tsx";
import { fmtDb, MASTER_SCALE, masterDbAt, masterPosOf } from "./taper.ts";
import { NumberField } from "./windows.tsx";
import { LinkButton } from "./LinkButton.tsx";
import { MasterEqWindow, type MasterEqReadout } from "./MasterEqWindow.tsx";
import { MeqWindow, type MeqHear, type MeqRefAction, type MeqView } from "./MeqWindow.tsx";
import { MaxWindow, type MaxHear } from "./MaxWindow.tsx";
import type { MaxReadout } from "./max.ts";
import { MetricsWindow } from "./MetricsWindow.tsx";
import type { MetricsHear, MetricsRefAction, MetricsView } from "./metrics.ts";
import { besideStrip, frameFor, useMovable } from "./movable.ts";
import { LOGO, Logo, PLUS, SETUP_LOGO, SETUP_NAMES, liveryOf, type LogoKey, type Setup } from "./logos.tsx";
import { menuKeyDown, useDismiss, useMenuFocus, useMenuPlace } from "./menuPlace.ts";

/** What you listen through (the monitoring block, p. 13; the owner's monitoring notes,
 *  2026-12-19): Flat, two speakers' curves and three rooms. Listening only, never exported. */
export const SETUP_WHAT: Record<Setup, string> = {
  flat: "the mix as it is, with no speaker or room colouring",
  cubes: "a small full-range cube: little below 90 Hz, a forward middle; judge vocals, guitars and snare",
  ns10: "a sealed near-field: bass down 3 dB at 70 Hz, forward low-mids and mids, a harsh top",
  bedroom: "a dull small bedroom on headphones: crossfeed, a short dull room (0.3 s), a boom near 57 Hz and a dip near 170 Hz",
  kitchen: "a medium kitchen on headphones: crossfeed, a bright room (0.7 s) with flutter echo",
  stairwell: "a metal stairwell on headphones: crossfeed, a long ringing room (3 s) that smears the image",
};
const FORMAT_WORDS: Record<OutFormat, string> = { mono: "Mono", stereo: "Stereo", binaural: "Binaural" };
/** The master's M and S rest (the Desk artifact and p. 13 draw them): why. */
export const MASTER_MS_WHY = "The master has no mute or solo in this version: what they would do to the final sum and to Export is not specified.";

export type { MasterEqReadout };

/** The artifact's master menu lists Main and Extra above Master. Here the master holds only its
 *  own four, so those are dim and say where they go instead. */
// Version 8 (owner's list: "Don't show unavailable options"): the master's menu lists only its own.
const CHANNEL_LISTS: readonly (readonly [string, readonly Module["kind"][]])[] = [];
function masterWhere(k: Module["kind"]): { note: string; why: string } {
  if (k === "eq") return { note: "channels", why: "On the master, use the Master EQ (in Master, below). The EQ goes on channels and group buses." };
  if (k === "comp") return { note: "channels", why: "On the master, use the Master Compressor (in Master, below). The Compressor goes on channels and group buses." };
  if (k === "rider") return { note: "channels", why: "Smart-rider rides a channel's fader: put it on a channel." };
  if (k === "sat") return { note: "channels", why: "Saturation goes on channels, clips and sets in this version, not on the master." };
  if (k === "reverb") return { note: "aux", why: "Reverb goes on an aux: add one with the green + and send to it." };
  return { note: "clips", why: `${MODULE_NAMES[k]} goes on a clip or a set, from its Effects chip (F on the Deck).` };
}

export type MasterState = "none" | "hatched" | "progress" | "solid";

/** What the Maximizer reports after a master render (p. 76, Readouts). */
export interface MaximizerReadout {
  readonly inLufs: number;
  readonly outLufs: number;
  readonly inTp: number;
  readonly outTp: number;
  readonly limitMaxDb: number;
  readonly limitAvgDb: number;
}

export interface MasterProps {
  readonly project: Project;
  readonly meters: ReadonlyMap<string, readonly [number, number]>;
  readonly masterState: MasterState;
  /** The Maximizer's report: version one's readouts, or the Maximizer artifact's (with the
   *  input's analysis for its window). */
  readonly masterReport: MaximizerReadout | MaxReadout | null;
  readonly masterEqReport?: MasterEqReadout | null;
  /** Each bounce's render state, for the format switch's dots. */
  readonly bounceStates?: Readonly<Record<OutFormat, MasterState>>;
  onEdit(label: string, edit: (p: Project) => Edit): unknown;
  onPreview(p: Project | null): void;
  /** The Desk's own module windows, for the modules that share a channel module's window. */
  isOpen(key: string): boolean;
  toggle(key: string): void;
  /** The transport, for the Master EQ's window (after the owner's artifact). */
  readonly playing?: boolean;
  readonly playhead?: number;
  onTogglePlay?(): void;
  onSeek?(at: number): void;
  /** The Master EQ window's references, the span the render read and its failures (view state). */
  readonly meqView?: MeqView | null;
  onMeqRef?(a: MeqRefAction): void;
  /** What the Master EQ's window lets you hear: the original, or only what it changes. */
  onMeqAudition?(mode: MeqHear | null): void;
  /** What the Maximizer's window lets you hear: the original, the maximized mix matched to the
   *  input's loudness, or only what the master changes. */
  onMaxAudition?(h: MaxHear | null): void;
  /** Master Metrics' readings, its reference and what its window lets you hear (view state). */
  readonly metricsView?: MetricsView | null;
  onMetricsRef?(a: MetricsRefAction): void;
  onMetricsHear?(h: MetricsHear): void;
  /** The master is the selected strip (the arrows, ↑ ↓ and 0 work on it). */
  readonly selected?: boolean;
  onSelect?(): void;
  /** Say why something cannot be done, as a refusal (a listening setup that is not built). */
  onRefuse?(why: string): void;
  /** The listening setup and how to change it (view state, never in the project). */
  readonly monitor?: Setup;
  onMonitor?(k: Setup): void;
}

const STATE_WORDS: Record<MasterState, string> = { none: "", hatched: "Out of date: playing without the master's modules", progress: "Rendering the master…", solid: "Master render ready" };
const MASTER_FADER_MAX_DB = 12;
const BOUNCE_WORDS: Record<MasterState, string> = { none: "", hatched: "out of date", progress: "rendering", solid: "bounce ready" };
/** Each master tile's logo and Guide entry, on the graphite-and-amber plate (p. 12; the Desk
 *  artifact's MEQ, MAXI and METR; the Master Compressor wears the Compressor's logo there). */
const TILE: Record<MasterModule["kind"], { logo: LogoKey; guide: string }> = {
  meq: { logo: "meq", guide: "tile:meq" },
  comp: { logo: "mcomp", guide: "tile:mcomp" },
  maximizer: { logo: "maximizer", guide: "tile:maximizer" },
  metrics: { logo: "metrics", guide: "tile:metrics" },
};

/** The format switch draws its three choices (owner's notes, 2026-12-10): one speaker for Mono,
 *  two for Stereo, headphones for Binaural. Their names stay on the buttons for screen readers. */
const SPEAKER = (x: number) => <><path d={`M${x} 9h3l4-3.5v13L${x + 3} 15h-3z`} /></>;
export const FORMAT_ICON: Record<OutFormat, ReactNode> = {
  mono: <>{SPEAKER(5)}<path d="M15.5 9.2a4 4 0 0 1 0 5.6M18 7a7 7 0 0 1 0 10" /></>,
  stereo: <><path d="M1.5 9.5h2.5l3.5-3v11l-3.5-3H1.5z" /><path d="M22.5 9.5H20l-3.5-3v11l3.5-3h2.5z" /><path d="M10.2 10.2a2.6 2.6 0 0 1 0 3.6M13.8 10.2a2.6 2.6 0 0 0 0 3.6" /></>,
  binaural: <><path d="M4 15v-3a8 8 0 0 1 16 0v3" /><rect x="3" y="14" width="4" height="6.5" rx="1.6" /><rect x="17" y="14" width="4" height="6.5" rx="1.6" /></>,
};

export function MasterStrip(p: MasterProps) {
  const m = masterOf(p.project);
  const mods = masterModulesFor(p.project);
  const fmt = formatOf(p.project);
  const setup: Setup = p.monitor ?? "flat";
  const [menu, setMenu] = useState(false);
  const chain = useRef<HTMLDivElement>(null);
  useChainMore(chain);
  const slot = useRef<HTMLButtonElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const menuStyle = useMenuPlace(menu, slot, menuBox);
  useDismiss(menu, () => setMenu(false), [slot, menuBox]);
  useMenuFocus(menu, menuBox);
  const [preview, setPreview] = useState<number | null>(null);
  const db = preview ?? gainToDb(m.gain);
  const max = mods.find((x): x is MaximizerModule => x.kind === "maximizer") ?? null;
  const meq = mods.find((x): x is MasterEqModule => x.kind === "meq") ?? null;
  const met = mods.find((x): x is MetricsModule => x.kind === "metrics") ?? null;
  const busy = p.masterState === "hatched" || p.masterState === "progress";
  // The master's windows are the Desk's windows too, so one menu is open at a time. Closing one
  // gives focus back to its tile.
  const close = (id: string, guide: string) => {
    document.querySelector<HTMLElement>(`[data-strip="${MASTER_ID}"] [data-guide="${guide}"]`)?.focus();
    if (p.isOpen(id)) p.toggle(id);
  };
  return (
    <section className={`md-strip md-master${p.selected ? " md-sel" : ""}`} role="listitem" aria-label="Master" data-strip={MASTER_ID} data-guide="master" onPointerDown={() => { if (!p.selected) p.onSelect?.(); }} onFocus={() => { if (!p.selected) p.onSelect?.(); }}>
      <div className="md-head"><span>M</span></div>
      <div className="md-chain" ref={chain}>
        {mods.map((mod) => {
          // The Master EQ and the Maximizer have windows of their own; the Master Compressor
          // shares the Compressor's.
          const isMax = mod.kind !== "comp";
          const shown = p.isOpen(mod.id);
          const name = MASTER_NAMES[mod.kind];
          const flip = () => p.onEdit(`${mod.bypass ? "Unbypass" : "Bypass"} · ${name} · Master`, (q) => (isMax ? setMasterBypass(q, mod.id, !mod.bypass) : setModuleBypass(q, MASTER_ID, mod.id, !mod.bypass)));
          const remove = () => {
            p.onEdit(`Remove · ${name} · Master`, (q) => (isMax ? removeMasterModule(q, mod.id) : removeModule(q, MASTER_ID, mod.id)));
            if (isMax && p.isOpen(mod.id)) p.toggle(mod.id);
          };
          const show = () => p.toggle(mod.id);
          return (
            <button
              key={mod.id}
              className={`md-mod ${liveryOf(TILE[mod.kind].logo).className}${mod.bypass ? " md-off" : ""}${shown ? " md-open" : ""}${busy ? ` md-${p.masterState}` : ""}`}
              style={liveryOf(TILE[mod.kind].logo).style}
              data-guide={TILE[mod.kind].guide}
              data-key={mod.id}
              aria-label={`${name}${mod.bypass ? ", bypassed" : ""}${busy ? `, ${p.masterState === "progress" ? "rendering" : "out of date"}` : ""}, Master`}
              aria-pressed={shown}
              title={`${name}: click opens, ⌥-click bypasses, Delete removes`}
              onPointerUp={(e) => (e.altKey ? flip() : show())}
              onKeyDown={(e) => {
                if (e.key === "Delete" || e.key === "Backspace") {
                  e.preventDefault();
                  e.stopPropagation();
                  remove();
                } else if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.altKey) flip();
                  else show();
                }
              }}
            >
              <Logo>{LOGO[TILE[mod.kind].logo]}</Logo>
            </button>
          );
        })}
        <div className="md-slot-wrap">
          <button ref={slot} className="md-slot" data-guide="add-master-module" aria-label="Add module to the master" aria-expanded={menu} aria-haspopup="menu" title="Add module" onClick={() => setMenu(!menu)}><Logo>{PLUS}</Logo></button>
          {menu && (
            <div ref={menuBox} className="md-menu md-glass md-addmenu" style={menuStyle} role="menu" tabIndex={-1} aria-label="Add master module" data-guide="add-menu" onKeyDown={menuKeyDown(() => setMenu(false), slot)}>
              {CHANNEL_LISTS.map(([head, kinds]) => (
                <div key={head} role="group" aria-label={head}>
                  <div className="md-menu-head" aria-hidden="true">{head}</div>
                  {kinds.map((k) => {
                    const where = masterWhere(k);
                    const lv = liveryOf(k);
                    return (
                      <button key={k} role="menuitem" data-kind={k} disabled aria-label={`${MODULE_NAMES[k]}, goes on ${where.note === "aux" ? "an aux" : where.note}`} title={where.why}>
                        <span className={`md-mtile ${lv.className}`} style={lv.style}><Logo>{LOGO[k]}</Logo></span>
                        <span>{MODULE_NAMES[k]}</span>
                        <span className="md-tick" aria-hidden="true">{where.note}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
              <div role="group" aria-label="Master">
                <div className="md-menu-head" aria-hidden="true">Master</div>
                {MASTER_ORDER.map((k) => {
                  const on = m.modules.some((x) => x.kind === k);
                  const lv = liveryOf(TILE[k].logo);
                  return (
                    <button key={k} role="menuitem" data-kind={k} disabled={on} aria-label={`${MASTER_NAMES[k]}${on ? ", already on the master" : ""}`} title={on ? `${MASTER_NAMES[k]} is already on the master.` : `Add ${MASTER_NAMES[k]} to the master`} onClick={() => {
                      setMenu(false);
                      slot.current?.focus();
                      p.onEdit(`Add ${MASTER_NAMES[k]} · Master`, (q) => addMasterModule(q, k));
                    }}>
                      <span className={`md-mtile ${lv.className}`} style={lv.style}><Logo>{LOGO[TILE[k].logo]}</Logo></span>
                      <span>{MASTER_NAMES[k]}</span>
                      {on && <span className="md-tick" aria-hidden="true">on</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <div className="md-grow" />
        {p.masterState !== "none" && <div className="md-master-state" role="status" data-testid="master-state">{STATE_WORDS[p.masterState]}</div>}
        <div className="md-mon" data-guide="monitor">
          <div className="md-lcd" data-guide="monitor-display" data-testid="monitor-display" role="status" aria-label={`Monitoring: ${FORMAT_WORDS[fmt]}, ${SETUP_NAMES[setup]}`}>
            <span>{FORMAT_WORDS[fmt]}</span>
            <span>{SETUP_NAMES[setup]}</span>
          </div>
          <FormatSwitch project={p.project} {...(p.bounceStates ? { bounceStates: p.bounceStates } : {})} onEdit={p.onEdit} />
          <div className="md-setups" role="radiogroup" aria-label="Listening setup: what you listen through, never part of the mix or an export" data-guide="monitor-setups" onKeyDown={(e) => {
            const list = Object.keys(SETUP_LOGO) as Setup[];
            const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
            if (!by) return;
            e.preventDefault();
            e.stopPropagation();
            const next = list[(list.indexOf(setup) + by + list.length) % list.length]!;
            p.onMonitor?.(next);
            (e.currentTarget.querySelector(`[data-testid="setup-${next}"]`) as HTMLElement | null)?.focus();
          }}>
            {(Object.keys(SETUP_LOGO) as Setup[]).map((k) => (
              <button
                key={k}
                role="radio"
                aria-checked={k === setup}
                tabIndex={k === setup ? 0 : -1}
                className={k === setup ? "md-on" : undefined}
                data-testid={`setup-${k}`}
                aria-label={`${SETUP_NAMES[k]}: ${SETUP_WHAT[k]}`}
                title={`${SETUP_NAMES[k]}: ${SETUP_WHAT[k]}. Listening only: exports stay as the mix is.`}
                onClick={() => p.onMonitor?.(k)}
              >
                <Logo>{SETUP_LOGO[k]}</Logo>
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="md-fbox">
        <div className="md-read" aria-hidden="true" data-guide="fader-read" title="Double-click: 0 dB" onDoubleClick={() => { if (db !== 0) p.onEdit("Fader · Master", (q) => setMasterGainDb(q, 0)); }}>{fmtDb(db)}</div>
        <div className="md-fx">
          <div className="md-scale" aria-hidden="true">{MASTER_SCALE.map(([d, l]) => <span key={d} style={{ bottom: `${masterPosOf(d) * 100}%` }}>{l}</span>)}</div>
          <Slider
            className="md-track"
            guide="fader"
            label="Fader, Master"
            value={db}
            min={FADER_MIN_DB}
            max={MASTER_FADER_MAX_DB}
            toPos={masterPosOf}
            fromPos={masterDbAt}
            step={1}
            fine={0.1}
            neutral={0}
            vertical
            fader={DESK_FADER}
            text={(v) => `${fmtDb(v)} dB`}
            onPreview={(v) => {
              setPreview(v);
              if (v === null) p.onPreview(null);
              else {
                const r = setMasterGainDb(p.project, v);
                if (r.ok) p.onPreview(r.project);
              }
            }}
            onCommit={(v) => p.onEdit("Fader · Master", (q) => setMasterGainDb(q, v))}
          >
            <div className="md-cap" />
          </Slider>
          <Meter peaks={p.meters.get(MASTER_ID) ?? [0, 0]} label="Master" playing={p.playing ?? false} pos={masterPosOf} />
        </div>
      </div>
      <div className="md-ms">
        <button className="md-m md-ms-rest" data-guide="master-ms" aria-disabled="true" aria-label="Mute the master, not built" title={MASTER_MS_WHY} onClick={() => p.onRefuse?.(MASTER_MS_WHY)}>M</button>
        <button className="md-s md-ms-rest" data-guide="master-ms" aria-disabled="true" aria-label="Solo the master, not built" title={MASTER_MS_WHY} onClick={() => p.onRefuse?.(MASTER_MS_WHY)}>S</button>
      </div>
      <div className="md-name md-name-master" aria-hidden="true">Master</div>
      {max && p.isOpen(max.id) && (max.loudness ? (
        <MaxWindow
          project={p.project}
          mod={max}
          report={p.masterReport && "loudness" in p.masterReport ? p.masterReport : null}
          masterState={p.masterState}
          playing={p.playing ?? false}
          playhead={p.playhead ?? 0}
          {...(p.onTogglePlay ? { onTogglePlay: p.onTogglePlay } : {})}
          {...(p.onSeek ? { onSeek: p.onSeek } : {})}
          span={p.meqView?.span ?? null}
          failed={p.meqView?.failed ?? null}
          {...(p.onMaxAudition ? { onAudition: p.onMaxAudition } : {})}
          onEdit={p.onEdit}
          onPreview={p.onPreview}
          onClose={() => close(max.id, "tile:maximizer")}
          formats={<FormatSwitch project={p.project} {...(p.bounceStates ? { bounceStates: p.bounceStates } : {})} onEdit={p.onEdit} inHeader />}
        />
      ) : (
        <MaximizerWindow {...p} mod={max} onClose={() => close(max.id, "tile:maximizer")} />
      ))}
      {met && p.isOpen(met.id) && (
        <MetricsWindow
          project={p.project}
          mod={met}
          view={p.metricsView ?? null}
          masterState={p.masterState}
          playing={p.playing ?? false}
          playhead={p.playhead ?? 0}
          {...(p.onTogglePlay ? { onTogglePlay: p.onTogglePlay } : {})}
          {...(p.onSeek ? { onSeek: p.onSeek } : {})}
          {...(p.onMetricsRef ? { onRef: p.onMetricsRef } : {})}
          {...(p.onMetricsHear ? { onHear: p.onMetricsHear } : {})}
          onEdit={p.onEdit}
          onClose={() => close(met.id, "tile:metrics")}
          formats={<FormatSwitch project={p.project} {...(p.bounceStates ? { bounceStates: p.bounceStates } : {})} onEdit={p.onEdit} inHeader />}
        />
      )}
      {meq && p.isOpen(meq.id) && (meq.linear ? (
        <MeqWindow
          project={p.project}
          mod={meq}
          report={p.masterEqReport && "linear" in p.masterEqReport ? p.masterEqReport : null}
          masterState={p.masterState}
          playing={p.playing ?? false}
          playhead={p.playhead ?? 0}
          {...(p.onTogglePlay ? { onTogglePlay: p.onTogglePlay } : {})}
          {...(p.onSeek ? { onSeek: p.onSeek } : {})}
          view={p.meqView ?? null}
          {...(p.onMeqRef ? { onRef: p.onMeqRef } : {})}
          {...(p.onMeqAudition ? { onAudition: p.onMeqAudition } : {})}
          onEdit={p.onEdit}
          onPreview={p.onPreview}
          onClose={() => close(meq.id, "tile:meq")}
          formats={<FormatSwitch project={p.project} {...(p.bounceStates ? { bounceStates: p.bounceStates } : {})} onEdit={p.onEdit} inHeader />}
        />
      ) : (
        <MasterEqWindow project={p.project} mod={meq} report={p.masterEqReport ?? null} rendering={busy} onEdit={p.onEdit} onPreview={p.onPreview} onClose={() => close(meq.id, "tile:meq")} formats={<FormatSwitch project={p.project} {...(p.bounceStates ? { bounceStates: p.bounceStates } : {})} onEdit={p.onEdit} inHeader />} />
      ))}
    </section>
  );
}

const fmt = (v: number, d = 1) => (v <= -199 ? "—" : `${v >= 0 ? "" : "−"}${Math.abs(v).toFixed(d)}`);

/** The format switch (Mono, Stereo, Bin): what is heard and what Export bounces, each choice one
 *  step. It sits above the master fader, and again in the Master EQ's header, since that window
 *  covers the strip (owner's notes, 2026-12-10). */
export function FormatSwitch(p: { project: Project; bounceStates?: Readonly<Record<OutFormat, MasterState>>; onEdit: MasterProps["onEdit"]; inHeader?: boolean }) {
  const fmt = formatOf(p.project);
  return (
    <div
        className={p.inHeader ? "md-formats md-formats-head" : "md-formats"}
        role="radiogroup"
        aria-label="Format: what is heard and what Export bounces"
        data-guide="master-format"
        onKeyDown={(e) => {
          // The radio pattern: Enter picks the focused one (Space only plays), arrows move and pick.
          const list = ["mono", "stereo", "binaural"] as const;
          const at = list.indexOf(((e.target as HTMLElement).dataset.testid ?? "").replace(/^(win-)?bounce-/, "") as OutFormat);
          if (at < 0) return;
          let to = -1;
          if (e.key === " " || e.key === "Enter") to = at;
          else if (e.key === "ArrowRight" || e.key === "ArrowDown") to = (at + 1) % 3;
          else if (e.key === "ArrowLeft" || e.key === "ArrowUp") to = (at + 2) % 3;
          else return;
          e.preventDefault();
          e.stopPropagation();
          const f = list[to]!;
          if (f !== fmt) p.onEdit(`Format · ${f[0]!.toUpperCase()}${f.slice(1)}`, (q) => setFormat(q, f));
          (e.currentTarget.querySelector(`[data-testid="${p.inHeader ? "win-" : ""}bounce-${f}"]`) as HTMLElement | null)?.focus();
        }}
      >
        {(["mono", "stereo", "binaural"] as const).map((f) => {
          const st = p.bounceStates?.[f] ?? "none";
          const word = f[0]!.toUpperCase() + f.slice(1);
          return (
            <button
              key={f}
              role="radio"
              aria-checked={fmt === f}
              tabIndex={fmt === f ? 0 : -1}
              className={`md-fmt${fmt === f ? " md-on" : ""}`}
              data-testid={`${p.inHeader ? "win-" : ""}bounce-${f}`}
              data-state={st}
              aria-label={`${word}${st === "none" ? "" : `, ${BOUNCE_WORDS[st]}`}`}
              title={`${word}${st === "none" ? "" : `: ${BOUNCE_WORDS[st]}`}`}
              onClick={() => fmt !== f && p.onEdit(`Format · ${word}`, (q) => setFormat(q, f))}
            >
              {st !== "none" && <span className={`md-dot md-dot-${st}`} aria-hidden="true">{st === "solid" ? "●" : st === "progress" ? "◐" : "○"}</span>}
              <svg viewBox="0 0 24 24" aria-hidden="true">{FORMAT_ICON[f]}</svg>
            </button>
          );
        })}
      </div>
  );
}

/** Version one's Maximizer window (pp. 75–76): the curve, the three stage panels and the
 *  readouts, for a Maximizer from before the Maximizer artifact, with the button that brings it
 *  over. */
function MaximizerWindow(p: MasterProps & { mod: MaximizerModule; onClose(): void }) {
  const mod = p.mod;
  const box = useRef<HTMLDivElement>(null);
  const [frame] = useState(() => besideStrip(MASTER_ID, { ...frameFor("module"), w: Math.max(660, frameFor("module").w) }));
  const mv = useMovable(() => ({ x: frame.x, y: frame.y }));
  useEffect(() => box.current?.focus(), []);
  const set = (label: string, patch: Partial<MaximizerModule>) => p.onEdit(`Maximizer · ${label}`, (q) => setMaximizer(q, mod.id, patch));
  const num = (k: keyof typeof MAXIMIZER_RANGES, unit: string) => {
    const [lo, hi, name] = MAXIMIZER_RANGES[k];
    return <NumberField label={name} unit={unit} value={mod[k]} min={lo} max={hi} refuse onCommit={(v) => set(name, { [k]: v })} />;
  };
  const sw = (k: "liftOn" | "squeezeOn" | "limitOn", name: string) => (
    <button className="md-wb" aria-pressed={mod[k]} aria-label={`${name} ${mod[k] ? "on" : "off"}`} onClick={() => set(`${name} ${mod[k] ? "off" : "on"}`, { [k]: !mod[k] })}>{mod[k] ? "On" : "Off"}</button>
  );
  const r = p.masterReport;
  return (
    <div
      ref={box}
      className={`md-win md-lv md-glass md-mwin md-maxwin${mod.bypass ? " md-off" : ""}`}
      style={{ left: mv.pos.x, top: mv.pos.y, ["--h" as string]: 40, ["--s" as string]: 70, minWidth: frame.w, maxWidth: "calc(100vw - 16px)", maxHeight: `calc(100vh - ${Math.max(8, Math.round(mv.pos.y) + 8)}px)` }}
      role="dialog"
      aria-label="Maximizer, Master"
      tabIndex={-1}
      onKeyDownCapture={mv.moveKey}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          p.onClose();
        }
        const field = (e.target as HTMLElement).closest("button, input, select, textarea") !== null;
        if (!e.metaKey && !e.ctrlKey && (["Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) || ["Equal", "Minus", "Digit0"].includes(e.code) || (field && (e.key === " " || e.key === "Enter")))) e.stopPropagation();
      }}
    >
      <header {...mv.header} title="Drag to move the window (⌥⇧ and the arrows move it too)" data-guide="window">
        <b>Maximizer</b>
        <span className="md-chip">Master</span>
        <span style={{ flex: 1 }} />
        <LinkButton project={p.project} id={mod.id} name="Maximizer" onEdit={p.onEdit} />
        <button className="md-wb" aria-pressed={mod.bypass} aria-label={mod.bypass ? "Switch Maximizer back on" : "Bypass Maximizer"} onClick={() => set(mod.bypass ? "on" : "bypass", { bypass: !mod.bypass })}>{mod.bypass ? "Bypassed" : "On"}</button>
        <button className="md-wb" aria-label="Remove Maximizer" onClick={() => { p.onEdit("Remove · Maximizer · Master", (q) => removeMasterModule(q, mod.id)); p.onClose(); }}>Remove</button>
        <button className="md-wb" aria-label="Close Maximizer" onClick={p.onClose}>×</button>
      </header>
      <div className="md-wbody">
        <p className="md-max-old" data-guide="max-use-artifact">
          This Maximizer was made before the Maximizer artifact, so the project sounds as it did.{" "}
          <button type="button" className="md-wb" data-testid="max-use-artifact" onClick={() => p.onEdit("Maximizer · use the artifact's Maximizer", (q) => useLoudnessMaximizer(q, mod.id))}>Use the artifact's Maximizer</button>
        </p>
        <MaxCurve mod={mod} />
        <div className="md-max-stages">
          <fieldset><legend>Lift {sw("liftOn", "Lift")}</legend>{num("liftDb", "dB")}{num("liftAtDb", "dB")}{num("floorDb", "dB")}</fieldset>
          <fieldset><legend>Squeeze {sw("squeezeOn", "Squeeze")}</legend>{num("squeezeDb", "dB")}{num("squeezeAtDb", "dB")}{num("ratio", ": 1")}</fieldset>
          <fieldset><legend>Limit {sw("limitOn", "Limit")}</legend>{num("pushDb", "dB")}{num("ceilingDb", "dBTP")}{num("softness", "")}{num("lookaheadMs", "ms")}</fieldset>
        </div>
        <div role="radiogroup" aria-label="Timing" className="md-tabs">
          {(["tight", "natural", "slow"] as MaxTiming[]).map((t) => (
            <label key={t}><input type="radio" name={`max-timing-${mod.id}`} checked={mod.timing === t} onChange={() => set(`Timing ${t}`, { timing: t })} /> {t[0]!.toUpperCase() + t.slice(1)}</label>
          ))}
        </div>
        <dl className="md-readout" data-testid="max-readout" aria-label="Maximizer readouts">
          {r ? (
            <>
              <dt>Loudness</dt><dd>{fmt(r.inLufs)} → {fmt(r.outLufs)} LUFS ({r.outLufs - r.inLufs >= 0 ? "+" : "−"}{Math.abs(r.outLufs - r.inLufs).toFixed(1)} LU)</dd>
              <dt>True peak</dt><dd>{fmt(r.inTp)} → {fmt(r.outTp)} dBTP, ceiling {fmt(mod.ceilingDb)}</dd>
              <dt>Peak to loudness</dt><dd>{fmt(r.inTp - r.inLufs)} → {fmt(r.outTp - r.outLufs)} dB</dd>
              <dt>Limiter</dt><dd>most {r.limitMaxDb.toFixed(1)} dB, mean {r.limitAvgDb.toFixed(1)} dB</dd>
            </>
          ) : (
            <dd>{p.masterState === "progress" ? "Rendering the master…" : "The readouts appear when the master has rendered."}</dd>
          )}
        </dl>
      </div>
    </div>
  );
}

/** The one curve (p. 75): input level along the bottom, output up the side, the unity diagonal;
 *  Lift bends quiet material up, Squeeze flattens loud material, the ceiling caps it. Each zone is
 *  named in text as well as colour. */
function MaxCurve({ mod }: { mod: MaximizerModule }) {
  const W = 300;
  const H = 180;
  const lo = -70;
  const hi = 6;
  const x = (d: number) => ((d - lo) / (hi - lo)) * W;
  const y = (d: number) => H - ((d - lo) / (hi - lo)) * H;
  const curve = (d: number) => {
    let g = 0;
    if (mod.liftOn && mod.liftDb > 0 && d < mod.liftAtDb) g += Math.min(mod.liftDb, (mod.liftAtDb - d) * 0.5) * Math.min(1, Math.max(0, (d - mod.floorDb) / 6));
    if (mod.squeezeOn && mod.squeezeDb > 0 && d > mod.squeezeAtDb) g -= Math.min(mod.squeezeDb, (d - mod.squeezeAtDb) * (1 - 1 / mod.ratio));
    return Math.min(mod.ceilingDb, d + g + (mod.limitOn ? mod.pushDb : 0));
  };
  const pts: string[] = [];
  for (let d = lo; d <= hi; d += 1) pts.push(`${x(d).toFixed(1)},${y(curve(d)).toFixed(1)}`);
  return (
    <svg className="md-max-curve" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`Curve: Lift ${mod.liftDb} dB below ${mod.liftAtDb} dB, Squeeze ${mod.squeezeDb} dB above ${mod.squeezeAtDb} dB, Push ${mod.pushDb} dB, ceiling ${mod.ceilingDb} dBTP`}>
      <line x1={0} y1={H} x2={W} y2={0} stroke="var(--md-line)" strokeDasharray="3 3" />
      <line x1={0} y1={y(mod.ceilingDb)} x2={W} y2={y(mod.ceilingDb)} stroke="var(--md-amber)" strokeDasharray="2 4" />
      <polyline points={pts.join(" ")} fill="none" stroke="var(--md-amber)" strokeWidth={2} />
      <text x={4} y={H - 6} fill="var(--md-text-3)" fontSize={10}>Lift</text>
      <text x={x((mod.liftAtDb + mod.squeezeAtDb) / 2) - 18} y={H - 6} fill="var(--md-text-3)" fontSize={10}>Untouched</text>
      <text x={W - 52} y={H - 6} fill="var(--md-text-3)" fontSize={10}>Squeeze</text>
      <text x={4} y={y(mod.ceilingDb) - 4} fill="var(--md-text-3)" fontSize={10}>Ceiling {mod.ceilingDb} dBTP</text>
    </svg>
  );
}
