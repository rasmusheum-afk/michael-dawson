// Chain: a strip for each category, as on Michael Dawson's Desk, with every step of the processing
// in order. A step's switch turns it off; its name opens its settings. The first strip sets all.
import { useState } from "react";
import { chainOf, followAll, lowCutHz, masterOf, setCategory, setChain, STEP_NAMES, STEPS, stepsFor, rhythmOf, type Category, type Chain as Steps, type PitchMode, type Session, type Step } from "@md/ledley";
import { count } from "../work/store.ts";
import { hue, Num, Slider, Switch, useStore, Window } from "./kit.tsx";

const MODES: Record<PitchMode, string> = { wow: "Auto-wow", pivot: "Pivot", dip: "Auto-dip" };
const ABOUT: Record<Step, string> = {
  cut: "Removes what lies below the part's lowest note, or below 20 Hz for percussion.",
  noise: "Learns the noise from the pauses in the part and takes it out of the whole recording.",
  pitch: "Follows the MIDI's pitch, with its tuning and glides. Auto-wow turns the pitch smoothly, pivot around each note's centre, and auto-dip lowers notes that are off. Chords only dip.",
  time: "Moves each phrase as one to where the rhythm reference plays it. Hits move one by one.",
  ride: "The Smart-rider: rides a single line to an even loudness.",
  shape: "Medium and wide bells that only cut, gliding every 10 ms, bring each recording's spectrum toward the master lead's.",
  phase: "Nudges each phrase a little so that its waves line up with the master lead's instead of cancelling.",
};
const say = (k: Step, c: Steps, cat: Category | null): string => {
  switch (k) {
    case "cut": return c.cut.hz !== null ? `below ${Math.round(c.cut.hz)} Hz` : cat ? `below ${Math.round(lowCutHz(cat.part))} Hz` : "by lowest note";
    case "noise": return `−${c.noise.reduction} dB`;
    case "pitch": return cat && cat.part.kind !== "mono" ? `dip ${Math.round(c.pitch.intensity * 100)} %` : `${Math.round(c.pitch.intensity * 100)} %`;
    case "time": return `${Math.round(c.time.strength * 100)} %`;
    case "ride": return `depth ${Math.round(c.ride.depth * 100)} %`;
    case "shape": return `${c.shape.bells} bells`;
    case "phase": return `±${c.phase.most} ms`;
  }
};

export function Chain() {
  const st = useStore();
  const s = st.s;
  const [open, setOpen] = useState<{ readonly cat: string | null; readonly step: Step } | null>(null);
  const cats = st.sorted.categories;
  const shown = open && (open.cat === null || cats.some((c) => c.id === open.cat)) ? open : null;
  return (
    <div className="chain">
      <Strip c={null} onOpen={(step) => setOpen({ cat: null, step })} />
      <div className="strips">
        {s.songs.map((song) => {
          const here = cats.filter((c) => c.song === song.id);
          return here.length > 0 && (
            <section key={song.id} aria-label={song.name}>
              <header>
                <h2>{song.name}</h2>
                <label>Rhythm follows <select value={s.rhythm[song.id] ?? ""} onChange={(e) => {
                  const { [song.id]: _, ...rest } = s.rhythm;
                  st.edit({ ok: true, name: "Set rhythm reference", session: { ...s, rhythm: e.target.value ? { ...rest, [song.id]: e.target.value } : rest } });
                }}>
                  <option value="">{(() => {
                    const r = rhythmOf({ ...s, rhythm: {} }, song.id, cats);
                    return r ? `${r.name}: its master lead` : "the MIDI (no percussion yet)";
                  })()}</option>
                  {here.map((c) => <option key={c.id} value={c.id}>{c.name}: its master lead</option>)}
                  <option value="midi">the MIDI</option>
                </select></label>
              </header>
              <div>{here.map((c) => <Strip key={c.id} c={c} onOpen={(step) => setOpen({ cat: c.id, step })} />)}</div>
            </section>
          );
        })}
        {!cats.length && <div className="empty"><p className="big">No categories yet</p><p>Analyse the recordings in Sort, and every category gets a strip here. What is set on the left holds for all of them.</p></div>}
      </div>
      {shown && <StepWindow key={`${shown.cat}${shown.step}`} c={cats.find((c) => c.id === shown.cat) ?? null} step={shown.step} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** What a step did on average, from the renders there are. */
function did(st: ReturnType<typeof useStore>, c: Category, step: Step): string | null {
  const r = st.plan(c).files.flatMap((f) => st.reports.get(f.out) ?? []);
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

function Strip({ c, onOpen }: { c: Category | null; onOpen: (s: Step) => void }) {
  const st = useStore();
  const s = st.s;
  const chain = chainOf(s, c?.id ?? "", c?.part.kind ?? "mono");
  const own = c && s.categories[c.id]?.chain;
  const steps = c ? stepsFor(c.part.kind) : STEPS;
  const m = c && masterOf(s, c);
  const names = new Map(s.files.map((f) => [f.id, f.name]));
  return (
    <article className={`strip${c ? "" : " all"}`} aria-label={c?.name ?? "All categories"} style={c ? ({ "--hue": hue(c.part.hue) } as React.CSSProperties) : undefined}>
      <h3 title={c?.name}>{c?.name ?? "All categories"}</h3>
      <p>{c ? count(c.files.length, "recording") : "Settings every strip follows"}</p>
      <ol>
        {STEPS.map((k, i) => steps.includes(k) ? (
          <li key={k} data-off={!chain[k].on || undefined}>
            <Switch on={chain[k].on} label={`${STEP_NAMES[k]}${c ? ` for ${c.name}` : " for all"}`} onChange={(on) => st.edit(setChain(s, c?.id ?? null, k, { on }, `${on ? "Turn on" : "Turn off"} ${STEP_NAMES[k].toLowerCase()}`))} />
            <button type="button" onClick={() => onOpen(k)}>
              <b>{i + 1} {STEP_NAMES[k]}{own?.[k] && Object.keys(own[k]).length > 0 && <i className="own" title="Has its own settings">●</i>}</b>
              <span>{chain[k].on ? ((c && did(st, c, k)) ?? say(k, chain, c)) : "off"}</span>
            </button>
          </li>
        ) : <li key={k} className="skip" aria-hidden="true"><span>{i + 1} {STEP_NAMES[k]}: not for {c!.part.kind === "percussion" ? "percussion" : "chords"}</span></li>)}
        <li className="fixed"><span>8 Level: −23 LUFS, soft limit</span></li>
      </ol>
      {c && m && (
        <label className="master">Master lead
          <select value={"comp" in m ? "comp" : s.categories[c.id]?.master ? m.file : ""} onChange={(e) => {
            const v = e.target.value;
            st.edit(setCategory(s, c.id, { master: v === "comp" ? { comp: true } : v ? { file: v } : null }, "Set master lead"));
          }}>
            <option value="">Best: {names.get(c.files[0]!.id)}</option>
            {s.categories[c.id]?.lead && <option value="comp">Lead composite</option>}
            {c.files.slice(0, 200).map((f) => <option key={f.id} value={f.id}>{f.tier} · {names.get(f.id)}</option>)}
          </select>
        </label>
      )}
    </article>
  );
}

function StepWindow({ c, step, onClose }: { c: Category | null; step: Step; onClose: () => void }) {
  const st = useStore();
  const s: Session = st.s;
  const chain = chainOf(s, c?.id ?? "", c?.part.kind ?? "mono");
  const put = <K extends Step>(k: K, change: Partial<Steps[K]>) => st.edit(setChain(s, c?.id ?? null, k, change, `Set ${STEP_NAMES[k].toLowerCase()}`), `${c?.id}${k}${Object.keys(change).join()}`);
  const own = c && s.categories[c.id]?.chain?.[step];
  const pc = (v: number) => `${Math.round(v * 100)} %`;
  return (
    <Window title={`${STEP_NAMES[step]}: ${c?.name ?? "all categories"}`} className="step" onClose={onClose}>
      <p>{ABOUT[step]}</p>
      {step === "cut" && <>
        <label className="check"><input type="checkbox" checked={chain.cut.hz === null} onChange={(e) => put("cut", { hz: e.target.checked ? null : Math.round(c ? lowCutHz(c.part) : 40) })} /> From the part's lowest note</label>
        <Num label="Cut below" unit="Hz" min={10} max={2000} value={chain.cut.hz ?? (c ? Math.round(lowCutHz(c.part)) : null)} disabled={chain.cut.hz === null} onChange={(hz) => put("cut", { hz })} />
      </>}
      {step === "noise" && <Slider label="Reduction" value={chain.noise.reduction} min={3} max={40} text={`−${chain.noise.reduction} dB`} onChange={(reduction) => put("noise", { reduction })} />}
      {step === "pitch" && <>
        <Slider label="Intensity" value={chain.pitch.intensity} min={0} max={1} step={0.01} text={pc(chain.pitch.intensity)} onChange={(intensity) => put("pitch", { intensity })} />
        <Slider label="Speed" value={chain.pitch.speed} min={0} max={1} step={0.01} text={pc(chain.pitch.speed)} onChange={(speed) => put("pitch", { speed })} />
        {(!c || c.part.kind === "mono") && <div className="modes">{chain.pitch.modes.map((m, i) => (
          <label key={i}>Tier {i + 1}<select value={m} onChange={(e) => put("pitch", { modes: chain.pitch.modes.map((x, j) => (j === i ? (e.target.value as PitchMode) : x)) })}>{Object.entries(MODES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        ))}</div>}
      </>}
      {step === "time" && <>
        <Slider label="Strength" value={chain.time.strength} min={0} max={1} step={0.01} text={pc(chain.time.strength)} onChange={(strength) => put("time", { strength })} />
        <Slider label="Furthest move" value={chain.time.most} min={5} max={300} step={5} text={`${chain.time.most} ms`} onChange={(most) => put("time", { most })} />
      </>}
      {step === "ride" && <>
        <Slider label="Level" value={chain.ride.level} min={0} max={1} step={0.01} text={pc(chain.ride.level)} onChange={(level) => put("ride", { level })} />
        <Slider label="Depth" value={chain.ride.depth} min={0} max={1} step={0.01} text={pc(chain.ride.depth)} onChange={(depth) => put("ride", { depth })} />
        <Slider label="Threshold" value={chain.ride.threshold} min={0} max={1} step={0.01} text={pc(chain.ride.threshold)} onChange={(threshold) => put("ride", { threshold })} />
      </>}
      {step === "shape" && <>
        <Slider label="Bells" value={chain.shape.bells} min={3} max={10} text={String(chain.shape.bells)} onChange={(bells) => put("shape", { bells })} />
        <Slider label="Deepest cut" value={chain.shape.depth} min={1} max={18} step={0.5} text={`−${chain.shape.depth} dB`} onChange={(depth) => put("shape", { depth })} />
        <Slider label="Glide" value={chain.shape.glide} min={20} max={500} step={10} text={`${chain.shape.glide} ms`} title="Longer is smoother; shorter follows the master lead closer" onChange={(glide) => put("shape", { glide })} />
      </>}
      {step === "phase" && <Slider label="Furthest nudge" value={chain.phase.most} min={0.5} max={15} step={0.5} text={`±${chain.phase.most} ms`} onChange={(most) => put("phase", { most })} />}
      {own && Object.keys(own).length > 0 && <button type="button" className="btn small" onClick={() => st.edit(followAll(s, c!.id, step))}>Follow the settings for all</button>}
    </Window>
  );
}
