// Export: parts down, tiers across. Whatever is ticked, each stem is levelled again to the
// loudness set here, so that any choice of boxes comes out equally loud. Every stem can be heard before
// it is written.
import { useMemo } from "react";
import { panAt, pansOf, promotes, safeName, type Category, type ExportSet, type Stem } from "@md/ledley";
import { looseName } from "../work/plan.ts";
import { count, size } from "../work/store.ts";
import { Dial, hue, Name, Num, store, useStore } from "./kit.tsx";
import { Preview } from "./Preview.tsx";

const TIERS = [1, 2, 3, 4, 5, 6] as const;

const has = (c: Category, t: number) => c.files.some((f) => f.tier === t);

export function Export() {
  const st = useStore();
  const s = st.s;
  const o = s.out;
  const { categories: every, loose } = st.sorted;
  const songs = s.songs.filter((x) => every.some((c) => c.song === x.id));
  // The song shown everywhere, or the first one with recordings.
  const song = songs.find((x) => x.id === st.view.song) ?? songs[0] ?? null;
  const cats = every.filter((c) => c.song === song?.id);
  const ticked = (id: string) => every.filter((c) => c.song === id).reduce((n, c) => n + (o.tiers[c.id] ?? []).filter((t) => has(c, t)).length + (o.masters[c.id] ? 1 : 0), 0);
  const put = (change: Partial<ExportSet>, name: string, same = "") => st.edit({ ok: true, name, session: { ...s, out: { ...o, ...change } } }, same);
  const on = (c: Category, t: number) => (o.tiers[c.id] ?? []).includes(t);
  const tick = (list: readonly (readonly [Category, number])[], to: boolean) => {
    const tiers: Record<string, readonly number[]> = { ...o.tiers };
    for (const [c, t] of list) if (has(c, t)) tiers[c.id] = [...(tiers[c.id] ?? []).filter((x) => x !== t), ...(to ? [t] : [])].sort();
    put({ tiers }, to ? "Tick boxes" : "Untick boxes");
  };
  const flip = (list: readonly (readonly [Category, number])[]) => tick(list, !list.filter(([c, t]) => has(c, t)).every(([c, t]) => on(c, t)));
  const stems = st.stems(song?.id ?? null);
  const elsewhere = songs.filter((x) => x.id !== song?.id && ticked(x.id) > 0);
  const need = st.needs(stems);
  const cut = cats.filter((c) => (o.tiers[c.id] ?? []).some((t) => has(c, t)) && promotes(s, c));
  const state = (c: Category, t: number) => {
    const f = st.plan(c).files.filter((x) => c.files.find((y) => y.id === x.id)!.tier === t);
    const n = f.filter((x) => st.renders.has(x.out)).length;
    return f.some((x) => st.isOld(x.id)) ? "hatched" : n === f.length ? "solid" : n ? "outlined" : "";
  };
  /** Its own name for a stem; cleared, it is named by what is in it again. */
  const rename = (x: Stem, name: string) => {
    const { [x.key]: had, ...rest } = o.names;
    if (name && !safeName(name)) return st.say("A file's name needs a letter or a number.", true);
    if (!name && had === undefined) return;
    put({ names: name ? { ...rest, [x.key]: name } : rest }, "Name stem");
  };
  if (!every.length && !loose.length) return <div className="empty" data-guide="export-empty"><p className="big">Nothing to export yet</p><p>Once the recordings are analysed in Sort, every part and tier gets a box here.</p></div>;
  return (
    <div className="export">
      <div className="matrix-box">
        {songs.length > 0 && <div className="songtabs" role="group" aria-label="Song">{songs.map((x) => {
          const n = ticked(x.id);
          return <button key={x.id} type="button" data-guide="export-song" aria-pressed={x.id === song?.id} onClick={() => st.show({ song: x.id, part: null })}>{x.name}{n > 0 && <b title={`${n} ticked`}>✓ {n}</b>}</button>;
        })}</div>}
        <table className="matrix">
          <thead><tr><th scope="col" data-guide="export-row">Part</th>{TIERS.map((t) => <th key={t} scope="col"><button type="button" data-guide="export-tier" title={`Tick tier ${t} in every part`} onClick={() => flip(cats.map((c) => [c, t]))}>Tier {t}</button></th>)}<th scope="col"><button type="button" data-guide="export-lead" title="Tick every lead" onClick={() => {
            const all = cats.every((c) => o.masters[c.id]);
            put({ masters: { ...o.masters, ...Object.fromEntries(cats.map((c) => [c.id, !all])) } }, all ? "Untick leads" : "Tick leads");
          }}>Lead</button></th></tr></thead>
          <tbody>
            {cats.map((c) => (
                <tr key={c.id} style={{ "--hue": hue(c.part.hue) } as React.CSSProperties}>
                  <th scope="row"><button type="button" data-guide="export-row" title="Tick the whole row" onClick={() => flip(TIERS.map((t) => [c, t]))}>{c.name}</button></th>
                  {TIERS.map((t) => {
                    const n = c.files.filter((f) => f.tier === t).length;
                    return <td key={t}>{n ? <button type="button" data-guide="export-box" role="checkbox" aria-checked={on(c, t)} aria-label={`${c.name}, tier ${t}, ${count(n, "recording")}`} data-tier={t} className={`cell ${state(c, t)}`} onClick={() => flip([[c, t]])}>{n}</button> : <span className="none" data-guide="export-box">–</span>}</td>;
                  })}
                  <td><button type="button" data-guide="export-lead" role="checkbox" aria-checked={!!o.masters[c.id]} aria-label={`${c.name}, lead`} className={`cell lead ${st.renders.has(st.plan(c).lead) ? "solid" : ""}`} onClick={() => put({ masters: { ...o.masters, [c.id]: !o.masters[c.id] } }, `${o.masters[c.id] ? "Untick" : "Tick"} lead`)}>{s.categories[c.id]?.lead ? "comp" : "1"}</button></td>
                </tr>
            ))}
            {loose.length > 0 && <tr className="first"><th scope="row" data-guide="export-loose">Without a part</th><td colSpan={7}><button type="button" data-guide="export-loose" role="checkbox" aria-checked={o.loose} aria-label={`Without a part, ${count(loose.length, "recording")}`} className={`cell wide ${loose.every((a) => st.renders.has(looseName(s, a.id))) ? "solid" : ""}`} onClick={() => put({ loose: !o.loose }, `${o.loose ? "Untick" : "Tick"} those without a part`)}>{loose.length} {loose.length === 1 ? "recording" : "recordings"}, only levelled and summed from their own starts</button></td></tr>}
          </tbody>
        </table>
        <p className="legend" data-guide="export-legend"><i className="key solid" /> rendered <i className="key outlined" /> partly <i className="key" /> not yet <i className="key hatched" /> out of date</p>
        {stems.length > 0 && <Preview stems={stems} />}
      </div>
      <aside className="side" aria-label="Export settings">
        <h2 data-guide="stems">Stems</h2>
        <div className="split" role="group" aria-label="Split" data-guide="split">
          <p>{o.byCategory && o.byTier ? "Every ticked box becomes a stem of its own." : o.byCategory ? "The ticked boxes of each part become one stem." : o.byTier ? "The ticked boxes of each tier become one stem." : "All ticked boxes together become one stem."}</p>
          <label className="check"><input type="checkbox" checked={o.byCategory} onChange={(e) => put({ byCategory: e.target.checked }, "Split by part")} /> Split by part</label>
          <label className="check"><input type="checkbox" checked={o.byTier} onChange={(e) => put({ byTier: e.target.checked }, "Split by tier")} /> Split by tier</label>
          <label className="check" data-guide="promote"><input type="checkbox" checked={o.promote} onChange={(e) => put({ promote: e.target.checked }, e.target.checked ? "Cut what the leads use" : "Keep what the leads use")} /> Cut what the lead uses from its part</label>
          {o.promote && cut.length > 0 && <p className="dim">{cut.length === 1 ? `${cut[0]!.name}: only what its lead does not use is summed.` : `In ${cut.length} parts only what the lead does not use is summed.`}</p>}
        </div>
        <label className="field" data-guide="format">Format <select value={o.format} onChange={(e) => put({ format: e.target.value as ExportSet["format"] }, "Set format")}><option value="wav24">WAV, 24 bit</option><option value="wav16">WAV, 16 bit</option><option value="wav32">WAV, 32 bit float</option><option value="mp3">MP3, 320 kbit/s</option></select></label>
        <div className="pair">
          <Num guide="loudness" label="Loudness" unit="LUFS" value={o.target} min={-40} max={-6} step={0.5} digits={1} onChange={(target) => put({ target }, "Set loudness")} />
          <Num guide="ceiling" label="Ceiling" unit="dBTP" value={o.ceiling} min={-12} max={0} step={0.1} digits={1} onChange={(ceiling) => put({ ceiling }, "Set ceiling")} />
        </div>
        <div className="pair">
          <label className="check" data-guide="high-pass"><input type="checkbox" checked={o.highPass !== null} onChange={(e) => put({ highPass: e.target.checked ? 80 : null }, "High-pass before summing")} /> High-pass before summing</label>
          {o.highPass !== null && <Num guide="high-pass" label="From" unit="Hz" value={o.highPass} min={10} max={1000} onChange={(highPass) => put({ highPass }, "Set high-pass")} />}
        </div>
        <div className="tabs" role="group" aria-label="Channels" data-guide="channels"><button type="button" aria-pressed={!o.stereo} onClick={() => put({ stereo: false }, "Mono stems")}>Mono</button><button type="button" aria-pressed={o.stereo} onClick={() => put({ stereo: true }, "Stereo stems")}>Stereo</button></div>
        {o.stereo && <Pans cats={cats} />}
        <div className="go">
          {stems.length > 0 && <ul className="names" aria-label="Stems to write">{stems.map((x) => <li key={x.key}><Name guide="stem-name" value={x.name} label={`Name of ${x.name}`} empty onChange={(v) => rename(x, v)} /></li>)}</ul>}
          <p data-guide="export-needs">{stems.length ? `${stems.length} ${stems.length === 1 ? "stem" : "stems"}. ${need.count ? `${count(need.count, "recording")} to render first, ${size(need.bytes)} kept in the browser.` : "Everything is rendered."}` : "Tick the boxes to sum."}</p>
          <button type="button" className="btn primary wide" data-guide="export-go" disabled={!!st.task || !stems.length} onClick={() => void st.export(song?.id ?? null)}>Export</button>
          {elsewhere.length > 0 && <button type="button" className="btn wide" data-guide="export-all" disabled={!!st.task} onClick={() => void st.export(null)}>Export all songs</button>}
          {st.renders.size > 0 && <button type="button" className="btn quiet" data-guide="free" disabled={!!st.task} onClick={() => void st.free()}>Free up {size([...st.renders.values()].reduce((a, b) => a + b, 0))} of rendered files</button>}
        </div>
        {st.made.length > 0 && <table className="made" data-guide="written" aria-label="Written stems"><thead><tr><th>Stem</th><th>Files</th><th>LUFS</th><th>dBTP</th><th title="How far the soft limiter had to go">Limit</th></tr></thead><tbody>{st.made.map((m) => <tr key={m.name}><td title={m.name}>{m.name}</td><td>{m.files}</td><td>{m.lufs.toFixed(1)}</td><td>{m.peak.toFixed(1)}</td><td>{m.limited > 0.05 ? `−${m.limited.toFixed(1)}` : "0"}</td></tr>)}</tbody></table>}
      </aside>
    </div>
  );
}

/** Files along the field, in this many columns. */
const COLUMNS = 25;
/** How the ticked recordings are spread, asked for and as drawn. */
function Pans({ cats }: { cats: readonly Category[] }) {
  const st = useStore();
  const o = st.s.out;
  const put = (change: Partial<ExportSet>, name: string, same = "") => store.edit({ ok: true, name, session: { ...store.s, out: { ...store.s.out, ...change } } }, same);
  const at = useMemo(() => {
    const n = Array.from({ length: COLUMNS }, () => 0);
    const pans = pansOf(cats, o);
    // The ticked ones; before any are, all.
    const on = (c: Category) => c.files.filter((f) => (o.tiers[c.id] ?? []).includes(f.tier));
    const any = cats.some((c) => on(c).length);
    for (const c of cats) for (const p of (any ? on(c) : c.files).map((f) => panAt(pans.get(f.id)!, o.power))) n[Math.min(COLUMNS - 1, Math.floor(((p + 1) / 2) * COLUMNS))]! += 1;
    return n;
  }, [cats, o]);
  const all = at.reduce((a, b) => a + b, 0);
  const most = Math.max(1, ...at);
  const half = (COLUMNS - 1) / 2;
  const [left, mid, right] = [at.slice(0, half), at.slice(half, half + 1), at.slice(half + 1)].map((v) => v.reduce((a, b) => a + b, 0));
  // Equal steps of the dial are equal steps of the power's logarithm: 0.01, 0.1 and 1 lie evenly.
  const wide = Math.log10(o.power);
  const usual = Math.round(Math.abs(panAt(0.5, o.power)) * 100);
  return (
    <div className="pans">
      <div className="dials">
        <Dial guide="panned" label="Panned" value={o.share} min={0} max={100} step={1} rest={70} text={`${o.share} %`} onChange={(share) => put({ share }, "Set how many are panned", "share")} />
        <Dial guide="variation" label="Variation" value={wide} min={-2} max={0} step={0.05} rest={-1} text={o.power >= 0.0995 ? o.power.toFixed(2) : o.power.toFixed(3)} onChange={(v) => put({ power: Math.round(10 ** v * 10_000) / 10_000 }, "Set how far they are panned", "power")} />
      </div>
      <figure data-guide="pan-field" aria-label={`Left ${left}, middle ${mid}, right ${right} of ${all} recordings; half of the panned ones lie further out than ${usual} %`}>
        <div className="panfield">{at.map((n, i) => <i key={i} style={{ height: `${n ? Math.max(4, (n / most) * 100) : 0}%` }} title={`${n}`} />)}</div>
        <figcaption><span>L {left}</span><span>C {mid}</span><span>R {right}</span></figcaption>
      </figure>
      <p data-guide="pan-field">{o.power <= 0.03 ? "Hard left, middle and right." : o.power >= 0.9 ? "Spread evenly from left to right." : `Half of the panned files lie beyond ${usual} %.`}</p>
      <button type="button" className="btn small" data-guide="draw-again" onClick={() => put({ seed: o.seed + 1 }, "Draw panning again")}>Draw again</button>
    </div>
  );
}
