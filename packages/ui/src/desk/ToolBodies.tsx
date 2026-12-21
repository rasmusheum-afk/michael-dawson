// The clip's small tools (build prompt §13; owner's notes, 2026-12-09): Tape start/stop, one
// effect that either starts or stops, with its length here; and Dither, a bounce to a lower
// depth. Polarity and Reverse have no window: their FX entries take them off again.
import { DITHER_BITS, refuse, setDither, setTape, setTapeEdge, tapeEdge, TAPE_MAX_MS, type DitherModule, type TapeModule } from "@md/project";
import { rove } from "./BloomBody.tsx";
import { NumberField, type WinProps } from "./windows.tsx";

export function TapeBody(p: WinProps & { m: TapeModule }) {
  const t = p.track;
  const m = p.m;
  const edge = tapeEdge(m);
  const len = edge === "start" ? m.startMs : m.stopMs;
  const set = (label: string, patch: Partial<Pick<TapeModule, "startMs" | "stopMs">>) => p.onEdit(`${label} · ${t.name}`, (q) => setTape(q, t.id, m.id, patch));
  const pick = (e: "start" | "stop") => p.onEdit(`Tape ${e} · ${t.name}`, (q) => setTapeEdge(q, t.id, m.id, e));
  const both = m.startMs > 0 && m.stopMs > 0;
  return (
    <div className="md-tape" data-guide="tape-lengths">
      <div className="md-panel" style={{ gap: 12, alignItems: "center" }}>
        <span role="radiogroup" aria-label="Tape starts or stops" style={{ display: "inline-flex", gap: 4 }}>
          {(["start", "stop"] as const).map((e, i, all) => (
            <button key={e} role="radio" aria-checked={!both && edge === e} tabIndex={edge === e ? 0 : -1} className="md-wb" data-testid={`tape-${e}`}
              onKeyDown={(k) => rove(k, all, i, (y) => pick(y))}
              onClick={() => pick(e)}>{e === "start" ? "Start" : "Stop"}</button>
          ))}
        </span>
        <NumberField label="Length" unit="ms" name={`Tape ${edge} length`} value={len} min={1} max={TAPE_MAX_MS} refuse onCommit={(x) => (x < 1 ? p.onEdit(`Tape ${edge}`, () => refuse(`The tape ${edge} takes 1 ms to 10 minutes. To take the effect off, use Discard on the FX card.`)) : set(`Tape ${edge}`, edge === "start" ? { startMs: x } : { stopMs: x }))} />
      </div>
      <p className="md-dim" data-testid="tape-words" style={{ fontSize: "calc(12px * var(--md-type, 1))", margin: "6px 0 0" }}>
        {edge === "start" ? `The selection spins up from rest over its first ${m.startMs} ms: speed and pitch rise fast, then settle slowly, and it lands in time.` : `The selection slows to a stop over its last ${m.stopMs} ms: speed and pitch fall slowly, then fast, and the level falls with them.`}
        {both ? ` This older effect also has a ${m.stopMs} ms stop; picking Start or Stop keeps one.` : ""}
      </p>
    </div>
  );
}

export function DitherBody(p: WinProps & { m: DitherModule }) {
  const t = p.track;
  const m = p.m;
  const set = (bits: number) => p.onEdit(`Dither depth · ${t.name}`, (q) => setDither(q, t.id, m.id, bits));
  return (
    <div className="md-dither" data-guide="dither-depth">
      <div className="md-panel" style={{ gap: 8, alignItems: "center" }}>
        <span role="radiogroup" aria-label="Bit depth" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
          Bounce to{" "}
          {DITHER_BITS.map((b, i, all) => (
            <button key={b} role="radio" aria-checked={m.bits === b} tabIndex={m.bits === b ? 0 : -1} className="md-wb" data-testid={`dither-${b}`}
              onKeyDown={(e) => rove(e, all, i, (y) => set(y))}
              onClick={() => m.bits !== b && set(b)}>{b} bit</button>
          ))}
        </span>
      </div>
      <p className="md-dim" style={{ fontSize: "calc(12px * var(--md-type, 1))", margin: "6px 0 0" }}>The clip as it would sound at {m.bits} bit, with a little noise (TPDF dither) so quiet parts fade into hiss instead of crunching. Export dithers on its own whenever it lowers the depth; this is for hearing a lower depth on purpose.</p>
    </div>
  );
}
