// Export: categories down, tiers across. Whatever is ticked, each stem is levelled again to the
// loudness set here, so that any choice of boxes comes out equally loud.
import { useMemo } from "react";
import { pansOf, type Category, type ExportSet } from "@md/ledley";
import { looseName } from "../work/plan.ts";
import { count, size } from "../work/store.ts";
import { hue, Num, Slider, store, useStore } from "./kit.tsx";

const TIERS = [1, 2, 3, 4, 5, 6] as const;

export function Export() {
  const st = useStore();
  const s = st.s;
  const o = s.out;
  const { categories: cats, loose } = st.sorted;
  const put = (change: Partial<ExportSet>, name: string, same = "") => st.edit({ ok: true, name, session: { ...s, out: { ...o, ...change } } }, same);
  const has = (c: Category, t: number) => c.files.some((f) => f.tier === t);
  const on = (c: Category, t: number) => (o.tiers[c.id] ?? []).includes(t);
  const tick = (list: readonly (readonly [Category, number])[], to: boolean) => {
    const tiers: Record<string, readonly number[]> = { ...o.tiers };
    for (const [c, t] of list) if (has(c, t)) tiers[c.id] = [...(tiers[c.id] ?? []).filter((x) => x !== t), ...(to ? [t] : [])].sort();
    put({ tiers }, to ? "Tick boxes" : "Untick boxes");
  };
  const flip = (list: readonly (readonly [Category, number])[]) => tick(list, !list.filter(([c, t]) => has(c, t)).every(([c, t]) => on(c, t)));
  const stems = st.stems();
  const need = st.needs(stems);
  const state = (c: Category, t: number) => {
    const f = st.plan(c).files.filter((x) => c.files.find((y) => y.id === x.id)!.tier === t);
    const n = f.filter((x) => st.renders.has(x.out)).length;
    return f.some((x) => st.isOld(x.id)) ? "hatched" : n === f.length ? "solid" : n ? "outlined" : "";
  };
  if (!cats.length && !loose.length) return <div className="empty"><p className="big">Nothing to export yet</p><p>Once the recordings are analysed in Sort, every category and tier gets a box here.</p></div>;
  return (
    <div className="export">
      <div className="matrix-box">
        <table className="matrix">
          <thead><tr><th scope="col">Category</th>{TIERS.map((t) => <th key={t} scope="col"><button type="button" title={`Tick tier ${t} everywhere`} onClick={() => flip(cats.map((c) => [c, t]))}>Tier {t}</button></th>)}<th scope="col"><button type="button" title="Tick every master lead" onClick={() => {
            const all = cats.every((c) => o.masters[c.id]);
            put({ masters: Object.fromEntries(cats.map((c) => [c.id, !all])) }, all ? "Untick master leads" : "Tick master leads");
          }}>Master lead</button></th></tr></thead>
          <tbody>
            {s.songs.map((song) => {
              const here = cats.filter((c) => c.song === song.id);
              return here.map((c, i) => (
                <tr key={c.id} style={{ "--hue": hue(c.part.hue) } as React.CSSProperties} className={i ? "" : "first"}>
                  <th scope="row"><button type="button" title="Tick the whole row" onClick={() => flip(TIERS.map((t) => [c, t]))}>{i === 0 && <em>{song.name}</em>}{c.name}</button></th>
                  {TIERS.map((t) => {
                    const n = c.files.filter((f) => f.tier === t).length;
                    return <td key={t}>{n ? <button type="button" role="checkbox" aria-checked={on(c, t)} aria-label={`${c.name}, tier ${t}, ${count(n, "recording")}`} data-tier={t} className={`cell ${state(c, t)}`} onClick={() => flip([[c, t]])}>{n}</button> : <span className="none">–</span>}</td>;
                  })}
                  <td><button type="button" role="checkbox" aria-checked={!!o.masters[c.id]} aria-label={`${c.name}, master lead`} className={`cell lead ${st.renders.has(st.plan(c).lead) ? "solid" : ""}`} onClick={() => put({ masters: { ...o.masters, [c.id]: !o.masters[c.id] } }, `${o.masters[c.id] ? "Untick" : "Tick"} master lead`)}>{s.categories[c.id]?.lead ? "comp" : "1"}</button></td>
                </tr>
              ));
            })}
            {loose.length > 0 && <tr className="first"><th scope="row">Uncategorized</th><td colSpan={7}><button type="button" role="checkbox" aria-checked={o.loose} aria-label={`Uncategorized, ${count(loose.length, "recording")}`} className={`cell wide ${loose.every((a) => st.renders.has(looseName(s, a.id))) ? "solid" : ""}`} onClick={() => put({ loose: !o.loose }, `${o.loose ? "Untick" : "Tick"} uncategorized`)}>{loose.length} {loose.length === 1 ? "recording" : "recordings"}, only levelled and summed from their own starts</button></td></tr>}
          </tbody>
        </table>
        <p className="legend"><i className="key solid" /> rendered <i className="key outlined" /> partly <i className="key" /> not yet <i className="key hatched" /> out of date</p>
      </div>
      <aside className="side" aria-label="Export settings">
        <h2>Stems</h2>
        <label className="field">Ticked boxes become <select value={o.join} onChange={(e) => put({ join: e.target.value as ExportSet["join"] }, "Set stems")}><option value="category">one stem per category</option><option value="box">one stem per box</option><option value="song">one stem per song</option></select></label>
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
        {o.stereo && <Pans />}
        <div className="go">
          <p>{stems.length ? `${stems.length} ${stems.length === 1 ? "stem" : "stems"}. ${need.count ? `${count(need.count, "recording")} to render first, ${size(need.bytes)} kept in the browser.` : "Everything is rendered."}` : "Tick the boxes to sum."}</p>
          <button type="button" className="btn primary wide" disabled={!!st.task || !stems.length} onClick={() => void st.export()}>Export</button>
          {st.renders.size > 0 && <button type="button" className="btn quiet" disabled={!!st.task} onClick={() => void st.free()}>Free up {size([...st.renders.values()].reduce((a, b) => a + b, 0))} of rendered files</button>}
        </div>
        {st.made.length > 0 && <table className="made" aria-label="Written stems"><thead><tr><th>Stem</th><th>Files</th><th>LUFS</th><th>dBTP</th><th title="How far the soft limiter had to go">Limit</th></tr></thead><tbody>{st.made.map((m) => <tr key={m.name}><td title={m.name}>{m.name}</td><td>{m.files}</td><td>{m.lufs.toFixed(1)}</td><td>{m.peak.toFixed(1)}</td><td>{m.limited > 0.05 ? `−${m.limited.toFixed(1)}` : "0"}</td></tr>)}</tbody></table>}
      </aside>
    </div>
  );
}

/** How the ticked recordings are spread, asked for and as drawn. */
function Pans() {
  const st = useStore();
  const s = st.s;
  const o = s.out;
  const put = (change: Partial<ExportSet>, name: string, same = "") => store.edit({ ok: true, name, session: { ...s, out: { ...o, ...change } } }, same);
  const cats = st.sorted.categories;
  const at = useMemo(() => {
    const n = [0, 0, 0];
    for (const c of cats) {
      const p = pansOf(c, o);
      for (const f of c.files) if ((o.tiers[c.id] ?? []).includes(f.tier)) n[Math.sign(p.get(f.id)!) + 1]!++;
    }
    return n as [number, number, number];
  }, [cats, o]);
  const all = at[0] + at[1] + at[2];
  const middle = 100 - o.left - o.right;
  const bars = [["Left", o.left, at[0], -o.amount], ["Middle", middle, at[1], 0], ["Right", o.right, at[2], o.amount]] as const;
  return (
    <div className="pans">
      <Slider label="Left" value={o.left} min={0} max={100} text={`${o.left} %`} onChange={(left) => put({ left, right: Math.min(o.right, 100 - left) }, "Set panning", "left")} />
      <Slider label="Right" value={o.right} min={0} max={100} text={`${o.right} %`} onChange={(right) => put({ right, left: Math.min(o.left, 100 - right) }, "Set panning", "right")} />
      <Slider label="How far" value={o.amount} min={0} max={1} step={0.01} text={`${Math.round(o.amount * 100)} %`} onChange={(amount) => put({ amount }, "Set panning", "amount")} />
      <figure aria-label={`Left ${at[0]}, middle ${at[1]}, right ${at[2]} of ${all} recordings`}>
        <div className="panfield">
          {bars.map(([n, , k, x]) => <i key={n} style={{ left: `${50 + x * 44}%`, height: `${all ? Math.max(2, (k / all) * 100) : 2}%` }} title={`${n}: ${k}`} />)}
          <span style={{ left: "6%" }}>L</span><span style={{ left: "50%" }}>C</span><span style={{ left: "94%" }}>R</span>
        </div>
        <figcaption>{bars.map(([n, share, k]) => <span key={n}><b>{n}</b> {share} % · {k}</span>)}</figcaption>
      </figure>
      <button type="button" className="btn small" onClick={() => put({ seed: o.seed + 1 }, "Draw panning again")}>Draw again</button>
    </div>
  );
}
