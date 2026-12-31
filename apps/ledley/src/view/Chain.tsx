// Chain: strips as on Michael Dawson's Desk, with every step of the processing in order: one for each
// part, whose recordings are summed, and one for each part's lead. A step's switch turns it off; its
// name opens its settings. The first strip sets all.
import { useState } from "react";
import { chainOf, feedOf, followAll, LEAD_STEPS, lowCutHz, masterOf, ROLL_HZ, setCategory, setChain, setKeyOf, STEP_NAMES, STEPS, stepsFor, wallOf, type Category, type Chain as Steps, type PitchMode, type Role, type Session, type Step } from "@md/ledley";
import { count } from "../work/store.ts";
import { hue, Num, Slider, Switch, useStore, Window } from "./kit.tsx";
import { GrooveLeads } from "./Timeline.tsx";

const MODES: Record<PitchMode, string> = { wow: "Auto-wow", pivot: "Pivot", dip: "Auto-dip" };
const ABOUT: Record<Step, string> = {
  cut: "Removes what lies below the part's lowest note, or below 20 Hz for percussion.",
  top: "Only on recordings whose highs end at a wall, as in a small MP3. A short slope lets them down to it, so that the edges do not pile up where many files are summed. All other recordings are left as they are.",
  noise: "Learns the noise from the pauses in the part and takes it out of the whole recording.",
  pitch: "Follows the MIDI's pitch, with its tuning and glides. Auto-wow turns the pitch smoothly, pivot turns each note around its centre, and auto-dip lowers notes that are off. Summed parts pivot in every tier and leads auto-wow, unless you choose otherwise. Chords only dip.",
  time: "Moves each phrase as one to where the groove has its notes. Hits move one by one.",
  ride: "The Smart-rider: rides a single line to an even loudness.",
  shape: "Medium and wide bells that only cut, gliding every 10 ms, bring each recording's spectrum toward that of the lead sent to it.",
  phase: "Nudges each phrase a little so that its waves line up with its own lead's instead of cancelling. Another part's lead plays other notes, so toward that one nothing is nudged.",
  gate: "Reads the MIDI. It opens over the 20 ms before each note in an S-shaped curve, or earlier where the player came in early, and falls shut slowly where the part rests. Hits ring out first.",
};
const say = (k: Step, c: Steps, cat: Category | null): string => {
  switch (k) {
    case "cut": return c.cut.hz !== null ? `below ${Math.round(c.cut.hz)} Hz` : cat ? `below ${Math.round(lowCutHz(cat.part))} Hz` : "by lowest note";
    case "top": return `−${c.top.depth} dB at hard cut-offs`;
    case "noise": return `−${c.noise.reduction} dB`;
    case "pitch": return cat && cat.part.kind !== "mono" ? `dip ${Math.round(c.pitch.intensity * 100)} %` : `${Math.round(c.pitch.intensity * 100)} %`;
    case "time": return `${Math.round(c.time.strength * 100)} %`;
    case "ride": return `depth ${Math.round(c.ride.depth * 100)} %`;
    case "shape": return `${c.shape.bells} bells`;
    case "phase": return `±${c.phase.most} ms`;
    case "gate": return `falls in ${c.gate.fall} ms`;
  }
};

export function Chain() {
  const st = useStore();
  const s = st.s;
  const role = st.view.strips;
  const [open, setOpen] = useState<{ readonly cat: string | null; readonly step: Step } | null>(null);
  const cats = st.sorted.categories;
  const shown = open && (open.cat === null || cats.some((c) => c.id === open.cat)) && (role === "sum" || LEAD_STEPS.includes(open.step)) ? open : null;
  return (
    <div className="chain">
      <div className="all-side">
        <div className="tabs" role="group" aria-label="Strips">
          <button type="button" data-guide="chain-parts" aria-pressed={role === "sum"} onClick={() => st.show({ strips: "sum" })}>Summed parts</button>
          <button type="button" data-guide="chain-leads" aria-pressed={role === "lead"} onClick={() => st.show({ strips: "lead" })}>Leads</button>
        </div>
        <Strip c={null} role={role} onOpen={(step) => setOpen({ cat: null, step })} />
      </div>
      <div className="strips">
        {s.songs.map((song) => {
          const here = cats.filter((c) => c.song === song.id);
          return here.length > 0 && (
            <section key={song.id} aria-label={song.name}>
              <header>
                <h2 data-guide="song-title">{song.name}</h2>
                <GrooveLeads song={song} />
              </header>
              <div>{here.map((c) => <Strip key={c.id} c={c} role={role} onOpen={(step) => setOpen({ cat: c.id, step })} />)}</div>
            </section>
          );
        })}
        {!cats.length && <div className="empty" data-guide="chain-empty"><p className="big">No parts yet</p><p>Analyse the recordings in Sort, and every part gets a strip here, and one for its lead. What is set on the left holds for all of them.</p></div>}
      </div>
      {shown && <StepWindow key={`${role}${shown.cat}${shown.step}`} c={cats.find((c) => c.id === shown.cat) ?? null} role={role} step={shown.step} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** The recordings a strip works on: all of a part's, or those its lead is made of. */
const usedBy = (st: ReturnType<typeof useStore>, c: Category, role: Role) => (role === "lead" ? st.plan(c).leads : c.files);
/** Where the highs of those that need Top roll-off end, in Hz. */
const wallsOf = (st: ReturnType<typeof useStore>, cats: readonly Category[], role: Role): number[] => cats.flatMap((c) => usedBy(st, c, role).flatMap((f) => wallOf(st.analyses.get(f.id) ?? {}) ?? []));

/** What a step did on average, from the renders there are. */
function did(st: ReturnType<typeof useStore>, c: Category, role: Role, step: Step): string | null {
  if (step === "top") {
    const n = wallsOf(st, [c], role).length;
    return n ? `on ${n} of ${usedBy(st, c, role).length}` : "none needs it";
  }
  const r = st.plan(c)[role === "lead" ? "takes" : "files"].flatMap((f) => st.reports.get(f.out) ?? []);
  const mean = (f: (x: (typeof r)[number]) => number | null | undefined) => {
    const v = r.map(f).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const two = (a: number | null, b: number | null, unit: string, d = 0) => (a !== null && b !== null ? `${a.toFixed(d)} → ${b.toFixed(d)} ${unit}` : null);
  if (step === "pitch") return two(mean((x) => x.first?.before), mean((x) => x.first?.after), "¢ off");
  if (step === "time") {
    const v = mean((x) => x.first?.moved);
    return v === null ? null : `moved ${v.toFixed(0)} ms`;
  }
  if (step === "shape") return two(mean((x) => x.second?.before), mean((x) => x.second?.after), "dB apart", 1);
  if (step === "phase") {
    const v = mean((x) => x.second?.nudged);
    return v === null ? null : `moved ${v.toFixed(1)} ms`;
  }
  return null;
}

function Strip({ c, role, onOpen }: { c: Category | null; role: Role; onOpen: (s: Step) => void }) {
  const st = useStore();
  const s = st.s;
  const lead = role === "lead";
  const chain = chainOf(s, c?.id ?? "", c?.part.kind ?? "mono", role);
  const own = c && s.categories[c.id]?.[lead ? "leadChain" : "chain"];
  const list = lead ? LEAD_STEPS : STEPS;
  const steps = c ? stepsFor(c.part.kind, role) : list;
  const name = c ? (lead ? `${c.name}, lead` : c.name) : lead ? "All leads" : "All parts";
  return (
    <article className={`strip${c ? "" : " all"}`} data-guide={c ? (lead ? "strip-lead" : "strip-part") : "strip-all"} aria-label={name} style={c ? ({ "--hue": hue(c.part.hue) } as React.CSSProperties) : undefined}>
      <h3 title={name}>{name}</h3>
      <p>{!c ? "Settings every strip follows" : !lead ? count(c.files.length, "recording") : "comp" in masterOf(s, c) ? "Put together in the splicer" : "One recording"}</p>
      <ol>
        {list.map((k, i) => steps.includes(k) ? (
          <li key={k} data-off={!chain[k].on || undefined}>
            <Switch guide={`step-${k}`} on={chain[k].on} label={`${STEP_NAMES[k]} for ${c ? name : lead ? "all leads" : "all parts"}`} onChange={(on) => st.edit(setChain(s, c?.id ?? null, role, k, { on }, `${on ? "Turn on" : "Turn off"} ${STEP_NAMES[k].toLowerCase()}`))} />
            <button type="button" data-guide={`step-${k}`} onClick={() => onOpen(k)}>
              <b>{i + 1} {STEP_NAMES[k]}{own?.[k] && Object.keys(own[k]).length > 0 && <i className="own" title="Has its own settings">●</i>}</b>
              <span>{chain[k].on ? ((c && did(st, c, role, k)) ?? say(k, chain, c)) : "off"}</span>
            </button>
          </li>
        ) : <li key={k} className="skip" aria-hidden="true"><span>{i + 1} {STEP_NAMES[k]}: not for {c!.part.kind === "percussion" ? "percussion" : "chords"}</span></li>)}
        <li className="fixed" data-guide="step-level"><span>{list.length + 1} Level: −23 LUFS, soft limit</span></li>
      </ol>
      {c && (lead ? <LeadFoot c={c} /> : <PartFoot c={c} />)}
    </article>
  );
}

/** Whose lead a part's recordings are matched to. */
function PartFoot({ c }: { c: Category }) {
  const st = useStore();
  const s = st.s;
  const cats = st.sorted.categories.filter((x) => x.song === c.song);
  const feed = feedOf(s, c, cats);
  const off = !chainOf(s, c.id, c.part.kind).shape.on;
  return (
    <label className="master" data-guide="side-from">Side-chain from
      <select value={feed?.id ?? ""} onChange={(e) => st.edit(setKeyOf(s, c.id, e.target.value || null, "Set side-chain"))}>
        <option value={c.id}>Its own lead</option>
        {cats.filter((x) => x.id !== c.id).map((x) => <option key={x.id} value={x.id}>{x.name}, lead</option>)}
        <option value="">Nothing</option>
      </select>
      {off && feed && <span>Match lead is off, so its spectrum is left as it is.</span>}
    </label>
  );
}

/** What a part's lead is, and which parts it is sent to. */
function LeadFoot({ c }: { c: Category }) {
  const st = useStore();
  const s = st.s;
  const m = masterOf(s, c);
  const names = new Map(s.files.map((f) => [f.id, f.name]));
  const cats = st.sorted.categories.filter((x) => x.song === c.song);
  return (
    <div className="master">
      <label data-guide="lead-choice">Lead
        <select value={"comp" in m ? "comp" : s.categories[c.id]?.master ? m.file : ""} onChange={(e) => {
          const v = e.target.value;
          st.edit(setCategory(s, c.id, { master: v === "comp" ? { comp: true } : v ? { file: v } : null }, "Choose the lead"));
        }}>
          <option value="">Best: {names.get(c.files[0]!.id)}</option>
          {s.categories[c.id]?.lead && <option value="comp">From the splicer</option>}
          {c.files.slice(0, 200).map((f) => <option key={f.id} value={f.id}>{f.tier} · {names.get(f.id)}</option>)}
        </select>
      </label>
      <fieldset data-guide="side-to">
        <legend>Side-chain to</legend>
        {[c, ...cats.filter((x) => x.id !== c.id)].map((x) => {
          const feed = feedOf(s, x, cats);
          const on = feed?.id === c.id;
          return (
            <label key={x.id} className="check" title={on ? undefined : `Now from ${feed ? (feed.id === x.id ? "its own lead" : `${feed.name}, lead`) : "nothing"}`}>
              <input type="checkbox" checked={on} onChange={(e) => st.edit(setKeyOf(s, x.id, e.target.checked ? c.id : x.id === c.id ? null : undefined, `${e.target.checked ? "Send" : "Do not send"} ${c.name} to ${x.name}`))} />
              <span title={x.name}>{x.id === c.id ? "Its own part" : x.name}</span>
            </label>
          );
        })}
      </fieldset>
    </div>
  );
}

/** Which recordings Top roll-off works on. */
function Walls({ cats, role }: { cats: readonly Category[]; role: Role }) {
  const st = useStore();
  const at = wallsOf(st, cats, role).map((w) => (w / 1000).toFixed(1)).sort((a, b) => +a - +b);
  const all = cats.reduce((n, c) => n + usedBy(st, c, role).length, 0);
  const under = `at a wall under ${ROLL_HZ / 1000} kHz.`;
  return <p data-guide="step-top">{!all ? "No recording is in a part yet." : !at.length ? (all === 1 ? `The one recording here does not end ${under}` : `None of the ${count(all, "recording")} here ends ${under}`) : `${at.length} of ${count(all, "recording")} ${at.length === 1 ? "ends" : "end"} at a wall${at[0] === at[at.length - 1] ? `, at ${at[0]} kHz` : `, from ${at[0]} to ${at[at.length - 1]} kHz`}.`}</p>;
}

function StepWindow({ c, role, step, onClose }: { c: Category | null; role: Role; step: Step; onClose: () => void }) {
  const st = useStore();
  const s: Session = st.s;
  const lead = role === "lead";
  const chain = chainOf(s, c?.id ?? "", c?.part.kind ?? "mono", role);
  const put = <K extends Step>(k: K, change: Partial<Steps[K]>) => st.edit(setChain(s, c?.id ?? null, role, k, change, `Set ${STEP_NAMES[k].toLowerCase()}`), `${role}${c?.id}${k}${Object.keys(change).join()}`);
  const own = c && s.categories[c.id]?.[lead ? "leadChain" : "chain"]?.[step];
  const pc = (v: number) => `${Math.round(v * 100)} %`;
  return (
    <Window title={`${STEP_NAMES[step]}: ${c ? c.name + (lead ? ", lead" : "") : lead ? "all leads" : "all parts"}`} className="step" guide={`step-${step}`} onClose={onClose}>
      <p>{ABOUT[step]}</p>
      {step === "cut" && <>
        <label className="check" data-guide="cut-auto"><input type="checkbox" checked={chain.cut.hz === null} onChange={(e) => put("cut", { hz: e.target.checked ? null : Math.round(c ? lowCutHz(c.part) : 40) })} /> From the part's lowest note</label>
        <Num guide="cut-hz" label="Cut below" unit="Hz" min={10} max={2000} value={chain.cut.hz ?? (c ? Math.round(lowCutHz(c.part)) : null)} disabled={chain.cut.hz === null} onChange={(hz) => put("cut", { hz })} />
      </>}
      {step === "top" && <>
        <Slider guide="top-depth" label="Depth" value={chain.top.depth} min={6} max={48} text={`−${chain.top.depth} dB`} onChange={(depth) => put("top", { depth })} />
        <Walls cats={c ? [c] : st.sorted.categories} role={role} />
      </>}
      {step === "noise" && <Slider guide="noise-amount" label="Reduction" value={chain.noise.reduction} min={3} max={40} text={`−${chain.noise.reduction} dB`} onChange={(reduction) => put("noise", { reduction })} />}
      {step === "pitch" && <>
        <Slider guide="pitch-intensity" label="Intensity" value={chain.pitch.intensity} min={0} max={1} step={0.01} text={pc(chain.pitch.intensity)} onChange={(intensity) => put("pitch", { intensity })} />
        <Slider guide="pitch-speed" label="Speed" value={chain.pitch.speed} min={0} max={1} step={0.01} text={pc(chain.pitch.speed)} onChange={(speed) => put("pitch", { speed })} />
        {(!c || c.part.kind === "mono") && <label className="field" data-guide="pitch-mode">Mode<select value={chain.pitch.mode} onChange={(e) => put("pitch", { mode: e.target.value as PitchMode })}>{Object.entries(MODES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>}
      </>}
      {step === "time" && <>
        <Slider guide="time-strength" label="Strength" value={chain.time.strength} min={0} max={1} step={0.01} text={pc(chain.time.strength)} onChange={(strength) => put("time", { strength })} />
        <Slider guide="time-most" label="Furthest move" value={chain.time.most} min={5} max={300} step={5} text={`${chain.time.most} ms`} onChange={(most) => put("time", { most })} />
      </>}
      {step === "ride" && <>
        <Slider guide="ride-level" label="Level" value={chain.ride.level} min={0} max={1} step={0.01} text={pc(chain.ride.level)} onChange={(level) => put("ride", { level })} />
        <Slider guide="ride-depth" label="Depth" value={chain.ride.depth} min={0} max={1} step={0.01} text={pc(chain.ride.depth)} onChange={(depth) => put("ride", { depth })} />
        <Slider guide="ride-threshold" label="Threshold" value={chain.ride.threshold} min={0} max={1} step={0.01} text={pc(chain.ride.threshold)} onChange={(threshold) => put("ride", { threshold })} />
      </>}
      {step === "shape" && <>
        <Slider guide="shape-bells" label="Bells" value={chain.shape.bells} min={3} max={10} text={String(chain.shape.bells)} onChange={(bells) => put("shape", { bells })} />
        <Slider guide="shape-depth" label="Deepest cut" value={chain.shape.depth} min={1} max={18} step={0.5} text={`−${chain.shape.depth} dB`} onChange={(depth) => put("shape", { depth })} />
        <Slider guide="shape-glide" label="Glide" value={chain.shape.glide} min={20} max={500} step={10} text={`${chain.shape.glide} ms`} title="Longer is smoother; shorter follows the lead closer" onChange={(glide) => put("shape", { glide })} />
      </>}
      {step === "phase" && <Slider guide="phase-most" label="Furthest nudge" value={chain.phase.most} min={0.5} max={15} step={0.5} text={`±${chain.phase.most} ms`} onChange={(most) => put("phase", { most })} />}
      {step === "gate" && <>
        <Slider guide="gate-fall" label="Fades out over" value={chain.gate.fall} min={50} max={2000} step={10} text={`${chain.gate.fall} ms`} onChange={(fall) => put("gate", { fall })} />
        <Slider guide="gate-rest" label="Shortest rest" value={chain.gate.rest} min={50} max={2000} step={10} text={`${chain.gate.rest} ms`} title="Shorter pauses, such as a breath between two notes, stay open" onChange={(rest) => put("gate", { rest })} />
      </>}
      {own && Object.keys(own).length > 0 && <button type="button" className="btn small" data-guide="follow-all" onClick={() => st.edit(followAll(s, c!.id, role, step))}>Follow the settings for all</button>}
    </Window>
  );
}
