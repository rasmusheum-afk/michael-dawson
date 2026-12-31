// Sort: which recording belongs to which part, how good it is, and what needs a look.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { apart, flagsOf, placesOf, rule, setCategory, songLength, unrule, weightsOf, type Analysis, type Category, type Scored } from "@md/ledley";
import { LEAST_FIT } from "../work/jobs.ts";
import { count } from "../work/store.ts";
import { cmd, FlagIcon, hue, Name, placeName, Slider, sound, usePlaying, useStore } from "./kit.tsx";

const ROW = 30;
type Row = { readonly id: string; readonly s: Scored | null; readonly a: Analysis | undefined };

export function Sort() {
  const st = useStore();
  const s = st.s;
  const { categories, loose, out } = st.sorted;
  const check = useMemo(() => st.toCheck(), [st.sorted, s.rulings, s.parts]);
  const show = st.view.show;
  const cat = show === "categories" ? st.category(st.view.category) : null;
  const waiting = st.waiting().length;
  const byId = useMemo(() => {
    const m = new Map<string, { c: Category; s: Scored }>();
    for (const c of categories) for (const f of c.files) m.set(f.id, { c, s: f });
    return m;
  }, [categories]);
  const names = useMemo(() => new Map(s.files.map((f) => [f.id, f])), [s.files]);
  // One whose place was just chosen stays in the list while it is, so that more can be added.
  const checking = useMemo(() => {
    const on = new Set(check);
    return s.files.filter((f) => on.has(f.id) || (st.view.picked.has(f.id) && s.rulings[f.id]?.places && !s.rulings[f.id]?.checked && !s.rulings[f.id]?.out)).map((f) => f.id);
  }, [check, st.view.picked, s.files, s.rulings]);
  const rows: Row[] = useMemo(() => {
    const ids = show === "categories" ? (cat?.files ?? []).map((f) => f.id) : show === "check" ? checking : show === "loose" ? loose.map((a) => a.id) : out.map((a) => a.id);
    return ids.map((id) => ({ id, s: byId.get(id)?.s ?? null, a: st.analyses.get(id) }));
  }, [show, cat, checking, loose, out, byId]);
  const go = (v: typeof show) => st.show({ show: v, picked: new Set() });
  const bad = [...st.bad].filter(([id]) => names.has(id));
  return (
    <div className="sort">
      <aside className="side" aria-label="Parts">
        <div className="row">
          <button type="button" className="btn" data-guide="add-folder" onClick={() => void st.addFolder()}>Add folder</button>
          <button type="button" className="btn" data-guide="add-files" onClick={() => void st.addFiles()}>Add files</button>
        </div>
        <button type="button" data-guide="analyse" className={`btn wide${waiting ? " primary" : ""}`} disabled={!!st.task} onClick={(e) => void st.analyse(e.shiftKey || !waiting)} title="⇧ reads every recording again">{waiting ? `Analyse ${waiting.toLocaleString("en")}` : "Analyse all again"}</button>
        <Slider guide="strict" label="How well a recording must fit" value={s.strict} min={LEAST_FIT} max={0.8} step={0.01} text={s.strict.toFixed(2)} onChange={(v) => st.edit({ ok: true, session: { ...s, strict: v }, name: "Set how well recordings must fit" }, "strict")} />
        <div className="tabs" role="group" aria-label="Show">
          {([["check", "To check", check.length], ["loose", "Without a part", loose.length], ["out", "Left out", out.length]] as const).map(([k, n, c]) => (
            <button key={k} type="button" data-guide={`show-${k}`} aria-pressed={show === k} onClick={() => go(show === k ? "categories" : k)}>{n}<b>{k === "check" && c > 0 && <FlagIcon />}{c}</b></button>
          ))}
        </div>
        <div className="cats">
          {s.songs.map((song) => {
            const here = categories.filter((c) => c.song === song.id);
            return here.length > 0 && (
              <section key={song.id}>
                <h3 data-guide="song-title">{song.name}</h3>
                <ul className="list">
                  {here.map((c) => (
                    <li key={c.id} aria-current={c.id === cat?.id} style={{ "--hue": hue(c.part.hue) } as React.CSSProperties}>
                      <button type="button" data-guide="part-item" onClick={() => st.show({ show: "categories", category: c.id, picked: new Set() })}>
                        <b>{c.name}</b>
                        <span>{c.files.length}</span>
                        <TierBar files={c.files} />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
        {bad.length > 0 && <details className="bad" data-guide="unread"><summary>{bad.length} could not be read</summary><ul>{bad.slice(0, 200).map(([id, why]) => <li key={id}><b>{names.get(id)!.name}</b> {why}</li>)}</ul></details>}
      </aside>
      {!s.files.length ? (
        <div className="empty" data-guide="add-folder">
          <p className="big">Add the recordings</p>
          <p>Drop a folder here, however many files are in it. Nothing is copied or changed: King Ledley reads the files where they are.</p>
          <button type="button" className="btn primary" onClick={() => void st.addFolder()}>Add folder</button>
        </div>
      ) : !st.analyses.size && !rows.length ? (
        <div className="empty" data-guide="analyse">
          <p className="big">{count(s.files.length, "recording")}</p>
          <p>{s.parts.length ? "Analyse them to find each one's song, part and place, and to sort them into parts and tiers." : "Add the MIDI in Songs first. Recordings are recognised by it."}</p>
          {s.parts.length ? <button type="button" className="btn primary" disabled={!!st.task} onClick={() => void st.analyse()}>Analyse</button> : <button type="button" className="btn primary" onClick={() => st.show({ room: "songs" })}>Go to Songs</button>}
        </div>
      ) : (
        <div className="stage">
          {cat ? <CategoryHead c={cat} /> : <div className="bar"><h2 className="big" data-guide={`show-${show === "categories" ? "check" : show}`}>{show === "check" ? "To check" : show === "loose" ? "Without a part" : show === "out" ? "Left out" : "No parts yet"}</h2></div>}
          <Table rows={rows} names={names} cat={cat} where={(id) => byId.get(id)?.c ?? null} />
        </div>
      )}
    </div>
  );
}

function TierBar({ files }: { files: readonly Scored[] }) {
  const n = [1, 2, 3, 4, 5, 6].map((t) => files.filter((f) => f.tier === t).length);
  return <i className="tierbar" aria-hidden="true">{n.map((v, i) => <i key={i} style={{ flexGrow: v, opacity: 1 - i * 0.15 }} />)}</i>;
}

function CategoryHead({ c }: { c: Category }) {
  const st = useStore();
  const w = weightsOf(st.s, c.id, c.part);
  const lead = !!st.s.categories[c.id]?.lead;
  const set = (k: keyof typeof w, v: number) => st.edit(setCategory(st.s, c.id, { weights: { ...w, [k]: v } }, "Set weights"), `w${k}${c.id}`);
  return (
    <div className="bar" style={{ "--hue": hue(c.part.hue) } as React.CSSProperties}>
      <Name className="big" value={c.name} guide="part-name" label="Part name" onChange={(v) => st.edit(setCategory(st.s, c.id, { name: v }, "Rename part"))} />
      <button type="button" className="btn" data-guide="make-lead" aria-pressed={lead} title="Put a lead together from this part's recordings" onClick={() => {
        if (!lead && !st.edit(setCategory(st.s, c.id, { lead: true, master: { comp: true } }, "Make a lead"))) return;
        st.show({ lead: c.id });
      }}>{lead ? "Open splicer" : "Make a lead"}</button>
      {lead && <button type="button" className="btn quiet" data-guide="not-lead" onClick={() => st.edit(setCategory(st.s, c.id, { lead: false, master: null }, "Not a lead"))}>Not a lead</button>}
      <span className="grow" />
      <div className="weights" role="group" data-guide="weights" aria-label="What counts in the score">
        <Slider guide="weight-audio" label="Audio" value={w.audio} min={0} max={1} step={0.05} text={`${Math.round(w.audio * 100)}`} onChange={(v) => set("audio", v)} />
        <Slider guide="weight-timing" label="Timing" value={w.timing} min={0} max={1} step={0.05} text={`${Math.round(w.timing * 100)}`} onChange={(v) => set("timing", v)} />
        {c.part.kind !== "percussion" && <Slider guide="weight-pitch" label="Pitch" value={w.pitch} min={0} max={1} step={0.05} text={`${Math.round(w.pitch * 100)}`} onChange={(v) => set("pitch", v)} />}
      </div>
    </div>
  );
}

const Bar = ({ k, v }: { k: string; v: number | null | undefined }) => (v === null || v === undefined ? <span className="none" data-guide={`col-${k}`}>–</span> : <span className="meter" data-guide={`col-${k}`} style={{ "--v": v } as React.CSSProperties}>{v.toFixed(2)}</span>);

/** A fault that takes less can hardly be heard. */
const HEARD = 0.05;
/** What takes most off a recording's audio score. */
const Worst = ({ s }: { s: Scored | null }) => {
  const f = (s?.faults ?? []).filter((x) => x.cost >= HEARD);
  return <span className="worst" data-guide="col-fault" title={f.map((x) => `${x.name}, −${Math.round(x.cost * 100)} %: ${x.why}`).join("\n") || undefined}>{f[0]?.name}{f.length > 1 && <b> +{f.length - 1}</b>}</span>;
};

/** Under the table, always two lines high: everything that was taken off the chosen recording's audio
 *  score, and why; then why it is flagged, and its whole name. */
function Faults({ r, path }: { r: Row | undefined; path: string | undefined }) {
  const st = useStore();
  const f = r?.s?.faults ?? [];
  const flags = r?.a && !st.isOld(r.id) && !st.s.rulings[r.id]?.checked ? flagsOf(st.s, r.a) : [];
  return (
    <div className="faults" data-guide="faults" role="group" aria-label="What is wrong with the chosen recording">
      <p>
        {!r?.s ? <span className="long">{r ? "Only the sound of recordings in a part is judged." : "Choose a recording of a part to see what is wrong with its sound."}</span>
          : !f.length ? <span>Audio {r.s.audio.toFixed(2)}: nothing wrong was found.</span>
          : <><span>Audio {r.s.audio.toFixed(2)}</span>{f.map((x, i) => <Fragment key={x.fault}><span title={x.why}><b>{x.name}</b> −{Math.round(x.cost * 100)} %{" "}</span><em className={i ? "unseen" : "long"}>{x.why} </em></Fragment>)}</>}
      </p>
      <p>
        {flags.map((x) => <Fragment key={x.label}><span><FlagIcon /> <b>{x.label}</b>{" "}</span><em className="long">{x.why} </em></Fragment>)}
        {path && <span className="long path">{path}</span>}
      </p>
    </div>
  );
}

/** For recordings that fit several places of their part: which one, or a copy at each. */
function Places({ ids }: { ids: readonly string[] }) {
  const st = useStore();
  const s = st.s;
  const many = ids.flatMap((id) => {
    const a = st.analyses.get(id);
    const at = a ? placesOf(s, a) : [];
    return a && at.length > 1 ? [{ a, at, all: apart(at, a.span ?? 0) }] : [];
  });
  if (!many.length) return null;
  const all = () => st.place(new Map(many.map((x) => [x.a.id, x.all])), "Copy to every place");
  const one = ids.length === 1 ? many[0]! : null;
  if (!one) return (
    <div className="places" data-guide="places" role="group" aria-label="Places">
      <span>{count(many.length, "chosen recording")} {many.length === 1 ? "fits" : "fit"} several places</span>
      <button type="button" className="btn small" onClick={() => void all()}>Copy to every place</button>
      <button type="button" className="btn small" onClick={() => void st.place(new Map(many.map((x) => [x.a.id, [x.at[0]!]])), "Best place only")}>Best place only</button>
    </div>
  );
  const { a, at, all: free } = one;
  const part = s.parts.find((p) => p.id === a.part)!;
  const song = s.songs.find((x) => x.id === part.song)!;
  const list = [...at].sort((x, y) => x - y);
  const on = s.rulings[a.id]?.places ?? [at[0]!];
  // Its first sound, rather than the silence a recording may begin with, names the bar.
  const name = (p: number) => placeName(song, Math.max(0, p + st.startOf(a) - on[0]! + (st.quiet(a) ?? 0)), s.rate, "bars");
  return (
    <div className="places" data-guide="places" role="group" aria-label="Places">
      <span title="Click moves it there. ⇧-click adds a copy there, or takes it away.">Fits {list.length} places</span>
      {list.map((p) => <button key={p} type="button" className="chip" aria-pressed={on.includes(p)} aria-disabled={!!st.task} title="⇧-click adds a copy here, or takes it away" onClick={(e) => {
        const next = e.shiftKey ? (on.includes(p) ? on.filter((x) => x !== p) : [...on, p]) : [p];
        void st.place(new Map([[a.id, next]]), e.shiftKey ? "Copy to a place" : "Move to a place");
      }}>{name(p)}</button>)}
      <button type="button" className="btn small" aria-disabled={!!st.task} onClick={() => void all()}>{free.length < list.length ? `Copy to ${free.length}, none overlapping` : "Copy to all"}</button>
    </div>
  );
}

function Table({ rows, names, cat, where }: { rows: readonly Row[]; names: ReadonlyMap<string, { name: string; path: string }>; cat: Category | null; where: (id: string) => Category | null }) {
  const st = useStore();
  const s = st.s;
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [at, setAt] = useState(0);
  const [on, setOn] = useState<string | null>(null);
  /** Where a stretch chosen with ⇧ starts. */
  const anchor = useRef(0);
  const playing = usePlaying();
  const picked = st.view.picked;
  const pick = (p: ReadonlySet<string>) => st.show({ picked: p });
  useEffect(() => {
    box.current?.scrollTo(0, 0);
    setTop(0);
    setAt(0);
    anchor.current = 0;
  }, [cat?.id, st.view.show]);
  const h = box.current?.clientHeight ?? 700;
  const from = Math.max(0, Math.floor(top / ROW) - 8);
  const shown = rows.slice(from, from + Math.ceil(h / ROW) + 18);
  const play = async (id: string) => {
    if (sound.playing && on === id) return sound.stop();
    sound.stop();
    setOn(id);
    try {
      const c = where(id);
      const r = await st.listen(null, id);
      const end = c ? Math.max(songLength(s, c.song), r.from + r.x.length) : r.from + r.x.length;
      // From the playhead when the recording is there, else from its first sound.
      const lead = r.x.findIndex((v) => Math.abs(v) > 0.02);
      const a = sound.at > r.from && sound.at < r.from + r.x.length - s.rate ? sound.at : Math.max(0, r.from + Math.max(0, lead - s.rate / 10));
      sound.play({ heard: [{ x: r.x, from: r.from, start: 0, end }] }, a, end, s.rate);
    } catch (e) {
      st.say(`${names.get(id)?.name}: ${e instanceof Error ? e.message : e}`, true);
    }
  };
  useEffect(() => {
    // The lead window lies over the table and has the key to itself.
    const f = () => st.view.lead ? undefined : (sound.playing ? sound.stop() : rows[at] && void play(rows[at].id));
    addEventListener("kl-play", f);
    return () => removeEventListener("kl-play", f);
  });
  const chosen = [...picked].filter((id) => rows.some((r) => r.id === id));
  const stretch = (i: number) => new Set(rows.slice(Math.min(anchor.current, i), Math.max(anchor.current, i) + 1).map((r) => r.id));
  const choose = (i: number, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => {
    const id = rows[i]!.id;
    if (e.shiftKey) pick(stretch(i));
    else if (cmd(e)) {
      const n = new Set(picked);
      if (!n.delete(id)) n.add(id);
      pick(n);
    } else pick(new Set([id]));
    setAt(i);
    if (!e.shiftKey) anchor.current = i;
  };
  const say = (change: Parameters<typeof rule>[2], name: string) => {
    if (st.edit(rule(s, chosen, change, name))) pick(new Set());
  };
  return (
    <>
      <div className="acts" role="toolbar" aria-label="For the chosen recordings">
        <span data-guide="table">{chosen.length ? `${chosen.length} chosen` : count(rows.length, "recording")}</span>
        <select data-guide="move-to" aria-label="Move to part" disabled={!chosen.length} value="" onChange={(e) => {
          const v = e.target.value;
          if (v === "auto") {
            if (st.edit(unrule(s, chosen))) pick(new Set());
          } else say({ part: v === "none" ? null : v }, v === "none" ? "Take out of its part" : "Move to another part");
        }}>
          <option value="" disabled>Move to…</option>
          {s.songs.map((x) => <optgroup key={x.id} label={x.name}>{s.parts.filter((p) => p.song === x.id).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>)}
          <option value="none">No part</option>
          <option value="auto">Where it fits best</option>
        </select>
        {st.view.show === "out" ? <button type="button" className="btn small" data-guide="bring-back" disabled={!chosen.length} onClick={() => say({ out: false }, "Bring back")}>Bring back</button>
          : <button type="button" className="btn small" data-guide="leave-out" disabled={!chosen.length} onClick={() => say({ out: true }, "Leave out")}>Leave out</button>}
        <button type="button" className="btn small" data-guide="checked" disabled={!chosen.length} onClick={() => say({ checked: true }, "Keep as checked")}>Checked, keep</button>
      </div>
      <Places ids={chosen} />
      <div className="thead" aria-hidden="true"><span /><span data-guide="col-tier">Tier</span><span data-guide="col-name">Recording</span><span data-guide="col-score">Score</span><span data-guide="col-audio">Audio</span><span data-guide="col-fault">Worst fault</span><span data-guide="col-timing">Timing</span><span data-guide="col-pitch">Pitch</span><span data-guide="col-fit">Fit</span><span data-guide="col-start">Starts at</span><span data-guide="col-check">To check</span></div>
      <div ref={box} className="table" data-guide="table" role="listbox" aria-multiselectable="true" aria-label="Recordings" tabIndex={0} aria-activedescendant={rows[at] ? `r-${rows[at].id}` : undefined} onScroll={(e) => setTop(e.currentTarget.scrollTop)}
        onKeyDown={(e) => {
          const d = { ArrowDown: 1, ArrowUp: -1, PageDown: 15, PageUp: -15, Home: -1e9, End: 1e9 }[e.key];
          if (d && rows.length) {
            e.preventDefault();
            const i = Math.min(rows.length - 1, Math.max(0, at + d));
            if (e.shiftKey) pick(stretch(i));
            else {
              pick(new Set([rows[i]!.id]));
              anchor.current = i;
            }
            setAt(i);
            const b = box.current!;
            if (i * ROW < b.scrollTop) b.scrollTop = i * ROW;
            else if ((i + 1) * ROW > b.scrollTop + b.clientHeight) b.scrollTop = (i + 1) * ROW - b.clientHeight;
          } else if (e.key === "a" && cmd(e)) {
            e.preventDefault();
            pick(new Set(rows.map((r) => r.id)));
          }
        }}>
        <div style={{ height: rows.length * ROW }}>
          {shown.map((r, k) => {
            const i = from + k;
            const f = names.get(r.id)!;
            const flags = r.a ? flagsOf(s, r.a) : [];
            const checked = s.rulings[r.id]?.checked;
            const old = st.isOld(r.id);
            const start = r.a?.part ? `${(st.startOf(r.a) / s.rate).toFixed(2).replace(/^-0\.00$/, "0.00").replace("-", "−")} s` : "–";
            const worst = (r.s?.faults ?? []).filter((x) => x.cost >= HEARD);
            return (
              <div key={r.id} id={`r-${r.id}`} role="option" aria-selected={picked.has(r.id)} aria-label={[
                f.name, !cat && where(r.id)?.name, r.s ? `tier ${r.s.tier}` : "in no tier",
                ...(["score", "audio", "timing", "pitch"] as const).map((k) => typeof r.s?.[k] === "number" && `${k} ${r.s[k].toFixed(2)}`),
                worst[0] && `worst fault: ${worst[0].name}${worst.length > 1 ? ` and ${worst.length - 1} more` : ""}`, r.a && `fit ${r.a.fit.toFixed(2)}`, r.a?.part && `starts at ${start}`,
                old ? "out of date" : flags.length > 0 && (checked ? "checked" : `to check: ${flags.map((x) => x.label).join(", ")}`),
              ].filter(Boolean).join(", ")} className={`tr${old ? " hatched" : ""}${i === at ? " at" : ""}`} style={{ top: i * ROW, height: ROW }} onClick={(e) => choose(i, e)} onDoubleClick={() => void play(r.id)}>
                <button type="button" tabIndex={-1} className="play" data-guide="row-play" aria-label={`Play ${f.name}`} onClick={(e) => {
                  e.stopPropagation();
                  setAt(i);
                  void play(r.id);
                }}>{playing && on === r.id ? "■" : "▶"}</button>
                <span className="tier" data-guide="col-tier" data-tier={r.s?.tier}>{r.s?.tier ?? "–"}</span>
                <span className="file" data-guide="col-name" title={f.path}><span>{f.name}</span>{!cat && where(r.id) && <em> {where(r.id)!.name}</em>}</span>
                <Bar k="score" v={r.s?.score} /><Bar k="audio" v={r.s?.audio} /><Worst s={r.s} /><Bar k="timing" v={r.s?.timing} /><Bar k="pitch" v={r.s?.pitch} />
                <span className="n" data-guide="col-fit">{r.a ? r.a.fit.toFixed(2) : "–"}</span>
                <span className="n" data-guide="col-start">{start}{r.a?.copies && <b title={`Laid at ${r.a.copies.length + 1} places`}> ×{r.a.copies.length + 1}</b>}</span>
                <span className="flags" data-guide="col-check">{old ? "Out of date" : flags.length > 0 && (checked ? "Checked" : <span className="flag" role="img" aria-label={`To check: ${flags.map((x) => x.label).join(", ")}`} title={flags.map((x) => `${x.label}: ${x.why}`).join("\n")}><FlagIcon />{flags.length > 1 && flags.length}{(i === at || picked.has(r.id)) && <em>{flags.map((x) => x.label).join(", ")}</em>}</span>)}</span>
              </div>
            );
          })}
        </div>
      </div>
      <Faults r={chosen.length === 1 ? rows.find((r) => r.id === chosen[0]) : undefined} path={chosen.length === 1 ? names.get(chosen[0]!)?.path : undefined} />
    </>
  );
}
