// The Pitch guide's melody bank, as a floating layer over its window (the owner's Pitch guide,
// 2026-12-20): save the melody under this clip by name (a same name replaces it), and Use,
// Rename or Delete a saved one (Delete asks once more for 3.5 s); export and import the guide's
// bank file. Kept in this browser; nothing is stored or downloaded without a press.
import { useEffect, useRef, useState } from "react";
import type { MelodyNote } from "@md/project";
import { bankEntry, bankFileText, bankId, bankMeta, fromBank, loadBank, readBankFile, saveBank, toBank, type BankEntry } from "./melodyBank.ts";

export function MelodyBank(p: {
  notes: readonly MelodyNote[];
  rate: number;
  from: number;
  clipName: string;
  hasTrims: boolean;
  onClose(): void;
  onRefuse(why: string): void;
  onUse(notes: MelodyNote[], name: string): void;
}) {
  const [items, setItems] = useState<BankEntry[]>(() => loadBank());
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ text: string; err: boolean } | null>(null);
  const [ren, setRen] = useState<string | null>(null);
  const [arm, setArm] = useState<string | null>(null);
  const armT = useRef<number>(0);
  const fileIn = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("input, button")?.focus();
    return () => window.clearTimeout(armT.current);
  }, []);
  const has = p.notes.length > 0;
  const keep = (next: BankEntry[], ok: string) => {
    try {
      saveBank(next);
      setItems(next);
      setMsg({ text: ok, err: false });
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    }
  };
  const nm = name.replace(/\s+/g, " ").trim().slice(0, 60);
  const old = items.find((x) => x.name.toLowerCase() === nm.toLowerCase());
  const save = () => {
    if (!nm) return setMsg({ text: "Give the melody a name first.", err: true });
    const body = toBank(p.notes, p.rate, p.from);
    const e = bankEntry(old?.id ?? bankId(), { name: nm, created: old?.created ?? Date.now(), updated: Date.now(), audio: p.clipName, ...body });
    if (!e) return setMsg({ text: "There is no melody to save.", err: true });
    keep(old ? items.map((x) => (x.id === old.id ? e : x)) : [...items, e], `${old ? "Replaced" : "Saved"} “${e.name}”. Use it under any clip from here.`);
  };
  const ix = (id: string) => items.findIndex((x) => x.id === id);
  const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const info = has ? toBank(p.notes, p.rate, p.from) : null;

  return (
    <div className="md-pg-bank" role="dialog" aria-modal="true" aria-labelledby="md-pg-bank-title" data-testid="pitch-bank" data-guide="pitch-bank" ref={box} tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !ren) {
          e.stopPropagation();
          p.onClose();
        }
      }}>
      <div className="md-pg-dh">
        <h2 id="md-pg-bank-title">Melody bank</h2>
        <button type="button" className="md-wb" aria-label="Close the melody bank" onClick={p.onClose}>Close</button>
      </div>
      <p className="md-hint">Kept in this browser only. Export the bank file now and then to have a copy.</p>
      {has && info ? (
        <div className="md-pg-bsave">
          <label htmlFor="md-pg-bank-name">Save the melody under this clip as</label>
          <div className="md-pg-row">
            <input id="md-pg-bank-name" type="text" maxLength={60} placeholder="For example: Chorus lead" autoComplete="off" value={name} data-testid="pitch-bank-name"
              onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
            <button type="button" className="md-wb md-primary" data-testid="pitch-bank-save-as" onClick={save}>{old ? "Replace" : "Save"}</button>
          </div>
          <p className="md-hint">
            {pl(info.notes.length, "note")}
            {info.glides.length ? ` · ${pl(info.glides.length, "glide")}` : ""}
            {p.notes.some((n) => n.fine) ? " · with your fine pitch" : ""}. Saved with its glides and fine pitch.{p.hasTrims ? " What you tuned by ear for this clip is not saved." : ""}
          </p>
        </div>
      ) : (
        <p className="md-hint">There is nothing to save yet. Open a MIDI file or draw a melody first.</p>
      )}
      {items.length === 0 ? (
        <p className="md-hint">Nothing saved yet. A saved melody keeps its notes, fine pitch and glides, so you can put it under other clips.</p>
      ) : (
        <ul className="md-pg-blist" aria-label="Saved melodies">
          {items.map((e) => (
            <li key={e.id} data-testid="pitch-bank-item">
              <div className="md-pg-bn">
                {ren === e.id ? (
                  <input type="text" maxLength={60} defaultValue={e.name} aria-label="New name" autoFocus
                    onKeyDown={(k) => {
                      if (k.key === "Escape") {
                        k.stopPropagation();
                        setRen(null);
                      }
                      if (k.key !== "Enter") return;
                      const v = k.currentTarget.value.replace(/\s+/g, " ").trim().slice(0, 60);
                      setRen(null);
                      if (!v) return setMsg({ text: "A melody needs a name.", err: true });
                      if (items.some((x) => x.id !== e.id && x.name.toLowerCase() === v.toLowerCase())) return setMsg({ text: `“${v}” is already in the bank. Pick another name.`, err: true });
                      keep(items.map((x) => (x.id === e.id ? { ...x, name: v, updated: Date.now() } : x)), "Renamed.");
                    }} />
                ) : (
                  <strong title={e.name}>{e.name}</strong>
                )}
                <span className="md-hint">{bankMeta(e)}</span>
              </div>
              <div className="md-pg-row">
                <button type="button" className="md-wb md-primary" data-testid="pitch-bank-use" onClick={() => p.onUse(fromBank(e, p.rate, p.from), e.name)}>Use</button>
                <button type="button" className="md-wb" onClick={() => setRen(e.id)}>Rename</button>
                <button type="button" className={`md-wb${arm === e.id ? " md-danger" : ""}`} data-testid="pitch-bank-delete"
                  onClick={() => {
                    window.clearTimeout(armT.current);
                    if (arm !== e.id) {
                      setArm(e.id);
                      armT.current = window.setTimeout(() => setArm(null), 3500);
                      return;
                    }
                    setArm(null);
                    const i = ix(e.id);
                    keep(items.filter((_, j) => j !== i), `Deleted “${e.name}”.`);
                    // The button goes with its item: keep the focus in the bank, so Esc still closes it.
                    box.current?.focus();
                  }}>{arm === e.id ? "Delete it?" : "Delete"}</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className={`md-hint md-pg-bmsg${msg?.err ? " md-err" : ""}`} role="status" aria-live="polite" data-testid="pitch-bank-msg">{msg?.text ?? ""}</p>
      <div className="md-pg-row md-pg-dfoot">
        <button type="button" className="md-wb" data-testid="pitch-bank-export" onClick={() => {
          if (!items.length) return setMsg({ text: "The bank is empty, so there is nothing to export yet.", err: true });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([bankFileText(items)], { type: "application/json" }));
          a.download = "melody-bank.json";
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          setMsg({ text: "Saved melody-bank.json.", err: false });
        }}>Export bank file</button>
        <button type="button" className="md-wb" data-testid="pitch-bank-import" onClick={() => fileIn.current?.click()}>Import bank file</button>
      </div>
      <input ref={fileIn} type="file" hidden accept=".json,application/json" aria-label="Import a melody bank file" data-testid="pitch-bank-file"
        onChange={async (ev) => {
          const f = ev.currentTarget.files?.[0];
          ev.currentTarget.value = "";
          if (!f) return;
          try {
            const list = readBankFile(await f.text());
            let added = 0;
            let same = 0;
            const next = [...items];
            for (const e of list.slice(0, 500)) {
              const key = JSON.stringify([e.notes, e.glides]);
              if (next.some((x) => JSON.stringify([x.notes, x.glides]) === key && x.name.replace(/ \(\d+\)$/, "") === e.name)) {
                same++;
                continue;
              }
              let n = e.name;
              let k = 2;
              while (next.some((x) => x.name.toLowerCase() === n.toLowerCase())) n = `${e.name.slice(0, 54)} (${k++})`;
              next.push({ ...e, id: bankId() + added, name: n, created: e.created || Date.now() });
              added++;
            }
            if (!added) return setMsg({ text: "Everything in that file is already in the bank.", err: false });
            keep(next, `Added ${added === 1 ? "1 melody" : `${added} melodies`}${same ? `; ${same} already there` : ""}.`);
          } catch (e) {
            setMsg({ text: (e as Error).message, err: true });
          }
        }} />
    </div>
  );
}
