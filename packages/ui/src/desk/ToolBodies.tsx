// The clip's small tools (build prompt §13): Tape stop and start, an edge treatment turned on from
// chips on the context strip, with its two lengths here; and Dither, a bounce to a lower depth.
// Polarity has no window: its chip flips it and flips it back.
import { DITHER_BITS, setDither, setTape, TAPE_MAX_MS, type DitherModule, type TapeModule } from "@md/project";
import { rove } from "./BloomBody.tsx";
import { NumberField, type WinProps } from "./windows.tsx";

export function TapeBody(p: WinProps & { m: TapeModule }) {
  const t = p.track;
  const m = p.m;
  const set = (label: string, patch: Partial<Pick<TapeModule, "startMs" | "stopMs">>) => p.onEdit(`${label} · ${t.name}`, (q) => setTape(q, t.id, m.id, patch));
  return (
    <div className="md-tape" data-guide="tape-lengths">
      <div className="md-panel" style={{ gap: 12, alignItems: "center" }}>
        <NumberField label="Start" unit="ms" name="Tape start" value={m.startMs} min={0} max={TAPE_MAX_MS} refuse onCommit={(x) => set("Tape start", { startMs: x })} />
        <NumberField label="Stop" unit="ms" name="Tape stop" value={m.stopMs} min={0} max={TAPE_MAX_MS} refuse onCommit={(x) => set("Tape stop", { stopMs: x })} />
      </div>
      <p className="md-dim" data-testid="tape-words" style={{ fontSize: 12, margin: "6px 0 0" }}>
        {m.startMs > 0 ? `The clip spins up from rest over its first ${m.startMs} ms and lands in time.` : "No tape start."}{" "}
        {m.stopMs > 0 ? `It slows to a stop over its last ${m.stopMs} ms, pitch and level falling together.` : "No tape stop."} 0 turns an edge off.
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
      <p className="md-dim" style={{ fontSize: 12, margin: "6px 0 0" }}>The clip as it would sound at {m.bits} bit, with a little noise (TPDF dither) so quiet parts fade into hiss instead of crunching. Export dithers on its own whenever it lowers the depth; this is for hearing a lower depth on purpose.</p>
    </div>
  );
}
