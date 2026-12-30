// Export: categories down, tiers across. Whatever is ticked, each stem is levelled again to the
// loudness set here, so that any choice of boxes comes out equally loud.
import { useMemo } from "react";
import { panAt, pansOf, type Category, type ExportSet } from "@md/ledley";
import { looseName } from "../work/plan.ts";
import { count, size } from "../work/store.ts";
import { Dial, hue, Num, store, useStore } from "./kit.tsx";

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
  const state = (c: Category, t: number) => {
    const f = st.plan(c).files.filter((x) => c.files.find((y) => y.id === x.id)!.tier === t);
    const n = f.filter((x) => st.renders.has(x.out)).length;
    return f.some((x) => st.isOld(x.id)) ? "hatched" : n === f.length ? "solid" : n ? "outlined" : "";
  };
  if (!every.length && !loose.length) return <div className="empty"><p className="big">Nothing to export yet</p><p>Once the recordings are analysed in Sort, every category and tier gets a box here.</p></div>;
  return (
    <div className="export">
      <div className="matrix-box">
        {songs.length > 0 && <div className="songtabs" role="group" aria-label="Song">{songs.map((x) => {
          const n = ticked(x.id);
          return <button key={x.id} type="button" aria-pressed={x.id === song?.id} onClick={() => st.show({ song: x.id, part: null })}>{x.name}{n > 0 && <b title={`${n} ticked`}>✓ {n}</b>}</button>;
        })}</div>}
        <table className="matrix">
          <thead><tr><th scope="col">Category</th>{TIERS.map((t) => <th key={t} scope="col"><button type="button" title={`Tick tier ${t} in every category`} onClick={() => flip(cats.map((c) => [c, t]))}>Tier {t}</button></th>)}<th scope="col"><button type="button" title="Tick every master lead" onClick={() => {
            const all = cats.every((c) => o.masters[c.id]);
            put({ masters: { ...o.masters, ...Object.fromEntries(cats.map((c) => [c.id, !all])) } }, all ? "Untick master leads" : "Tick master leads");
          }}>Master lead</button></th></tr></thead>
          <tbody>
            {cats.map((c) => (
                <tr key={c.id} style={{ "--hue": hue(c.part.hue) } as React.CSSProperties}>
                  <th scope="row"><button type="button" title="Tick the whole row" onClick={() => flip(TIERS.map((t) => [c, t]))}>{c.name}</button></th>
                  {TIERS.map((t) => {
                    const n = c.files.filter((f) => f.tier === t).length;
                    return <td key={t}>{n ? <button type="button" role="checkbox" aria-checked={on(c, t)} aria-label={`${c.name}, tier ${t}, ${count(n, "recording")}`} data-tier={t} className={`cell ${state(c, t)}`} onClick={() => flip([[c, t]])}>{n}</button> : <span className="none">–</span>}</td>;
                  })}
                  <td><button type="button" role="checkbox" aria-checked={!!o.masters[c.id]} aria-label={`${c.name}, master lead`} className={`cell lead ${st.renders.has(st.plan(c).lead) ? "solid" : ""}`} onClick={() => put({ masters: { ...o.masters, [c.id]: !o.masters[c.id] } }, `${o.masters[c.id] ? "Untick" : "Tick"} master lead`)}>{s.categories[c.id]?.lead ? "comp" : "1"}</button></td>
                </tr>
            ))}
            {loose.length > 0 && <tr className="first"><th scope="row">Uncategorized</th><td colSpan={7}><button type="button" role="checkbox" aria-checked={o.loose} aria-label={`Uncategorized, ${count(loose.length, "recording")}`} className={`cell wide ${loose.every((a) => st.renders.has(looseName(s, a.id))) ? "solid" : ""}`} onClick={() => put({ loose: !o.loose }, `${o.loose ? "Untick" : "Tick"} uncategorized`)}>{loose.length} {loose.length === 1 ? "recording" : "recordings"}, only levelled and summed from their own starts</button></td></tr>}
          </tbody>
        </table>
        <p className="legend"><i className="key solid" /> rendered <i className="key outlined" /> partly <i className="key" /> not yet <i className="key hatched" /> out of date</p>
      </div>
      <aside className="side" aria-label="Export settings">
        <h2>Stems</h2>
        <div className="split" role="group" aria-label="Split">
          <p>{o.byCategory && o.byTier ? "Every ticked box becomes a stem of its own." : o.byCategory ? "The ticked boxes of each category become one stem." : o.byTier ? "The ticked boxes of each tier become one stem." : "All ticked boxes together become one stem."}</p>
          <label className="check"><input type="checkbox" checked={o.byCategory} onChange={(e) => put({ byCategory: e.target.checked }, "Split by category")} /> Split by category</label>
          <label className="check"><input type="checkbox" checked={o.byTier} onChange={(e) => put({ byTier: e.target.checked }, "Split by tier")} /> Split by tier</label>
        </div>
        <label className="field">Format <select value={o.format} onChange={(e) => put({ format: e.target.value as ExportSet["format"] }, "Set format")}><option value="wav24">WAV, 24 bit</option><option value="wav16">WAV, 16 bit</option><option value="wav32">WAV, 32 bit float</option><option value="mp3">MP3, 320 kbit/s</option></select></label>
        <div className="pair">
          <Num label="Loudness" unit="LUFS" value={o.target} min={-40} max={-6} step={0.5} digits={1} onChange={(target) => put({ target }, "Set loudness")} />
          <Num label="Ceiling" unit="dBTP" value={o.ceiling} min={-12} max={0} step={0.1} digits={1} onChange={(ceiling) => put({ ceiling }, "Set ceiling")} />
        </div>
        <div className="pair">
          <label className="check"><input type="checkbox" checked={o.highPass !== null} onChange={(e) => put({ highPass: e.target.checked ? 80 : null }, "High-pass before summing")} /> High-pass before summing</label>
          {o.highPass !== null && <Num label="From" unit="Hz" value={o.highPass} min={10} max={1000} onChange={(highPass) => put({ highPass }, "Set high-pass")} />}
        </div>
        <div className="tabs" role="group" aria-label="Channels"><button type="button" aria-pressed={!o.stereo} onClick={() => put({ stereo: false }, "Mono stems")}>Mono</button><button type="button" aria-pressed={o.stereo} onClick={() => put({ stereo: true }, "Stereo stems")}>Stereo</button></div>
        {o.stereo && <Pans cats={cats} />}
        <div className="go">
          {stems.length > 0 && <ul className="names" aria-label="Stems to write">{stems.slice(0, 6).map((x) => <li key={x.name} title={x.name}>{x.name}</li>)}{stems.length > 6 && <li>and {stems.length - 6} more</li>}</ul>}
          <p>{stems.length ? `${stems.length} ${stems.length === 1 ? "stem" : "stems"}. ${need.count ? `${count(need.count, "recording")} to render first, ${size(need.bytes)} kept in the browser.` : "Everything is rendered."}` : "Tick the boxes to sum."}</p>
          <button type="button" className="btn primary wide" disabled={!!st.task || !stems.length} onClick={() => void st.export(song?.id ?? null)}>Export</button>
          {elsewhere.length > 0 && <button type="button" className="btn wide" disabled={!!st.task} onClick={() => void st.export(null)}>Export all songs</button>}
          {st.renders.size > 0 && <button type="button" className="btn quiet" disabled={!!st.task} onClick={() => void st.free()}>Free up {size([...st.renders.values()].reduce((a, b) => a + b, 0))} of rendered files</button>}
        </div>
        {st.made.length > 0 && <table className="made" aria-label="Written stems"><thead><tr><th>Stem</th><th>Files</th><th>LUFS</th><th>dBTP</th><th title="How far the soft limiter had to go">Limit</th></tr></thead><tbody>{st.made.map((m) => <tr key={m.name}><td title={m.name}>{m.name}</td><td>{m.files}</td><td>{m.lufs.toFixed(1)}</td><td>{m.peak.toFixed(1)}</td><td>{m.limited > 0.05 ? `−${m.limited.toFixed(1)}` : "0"}</td></tr>)}</tbody></table>}
      </aside>
    </div>
  );
}

/** How the ticked recordings are spread, asked for and as drawn. */
/** Files along the field, in this many columns. */
const COLUMNS = 25;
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
        <Dial label="Panned" value={o.share} min={0} max={100} step={1} rest={70} text={`${o.share} %`} onChange={(share) => put({ share }, "Set how many are panned", "share")} />
        <Dial label="Exponent" value={wide} min={-2} max={0} step={0.05} rest={-1} text={o.power >= 0.0995 ? o.power.toFixed(2) : o.power.toFixed(3)} onChange={(v) => put({ power: Math.round(10 ** v * 10_000) / 10_000 }, "Set how far they are panned", "power")} />
      </div>
      <figure aria-label={`Left ${left}, middle ${mid}, right ${right} of ${all} recordings; half of the panned ones lie further out than ${usual} %`}>
        <div className="panfield">{at.map((n, i) => <i key={i} style={{ height: `${n ? Math.max(4, (n / most) * 100) : 0}%` }} title={`${n}`} />)}</div>
        <figcaption><span>L {left}</span><span>C {mid}</span><span>R {right}</span></figcaption>
      </figure>
      <p>{o.power <= 0.03 ? "Hard left, middle and right." : o.power >= 0.9 ? "Spread evenly from left to right." : `Half of the panned files lie beyond ${usual} %.`}</p>
      <button type="button" className="btn small" onClick={() => put({ seed: o.seed + 1 }, "Draw panning again")}>Draw again</button>
    </div>
  );
}
