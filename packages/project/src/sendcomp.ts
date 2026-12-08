// Send compensation on a channel (docs/spec/modules/aux.md; draft pp. 69–71). The solve itself
// runs in the engine on two renders; here are its settings and the Lock, each one named step.
import { bump, done, refuse, type Edit, type Project, type SendComp, type SendSolution, type Track } from "./model.ts";

export const SEND_COMP_DEFAULT: SendComp = { mode: "off", strength: 1, locked: null };
export const SEND_COMP_STRENGTH_MAX = 2;
export const SEND_COMP_MODES = { off: "Off", tone: "Tone", level: "Tone + Level" } as const;

export const sendCompOf = (t: Track): SendComp => t.sendComp ?? SEND_COMP_DEFAULT;

export function checkSendComp(c: SendComp): string | null {
  if (c.mode !== "off" && c.mode !== "tone" && c.mode !== "level") return "Compensation is Off, Tone or Tone + Level.";
  if (!(c.strength >= 0 && c.strength <= SEND_COMP_STRENGTH_MAX)) return "Strength goes from 0 to 200 %.";
  if (c.locked) {
    const l = c.locked;
    if (l.gainsDb.length !== 3 || ![...l.gainsDb, l.offsetDb, l.residualLu, l.toneResidualDb].every(Number.isFinite)) return "A locked compensation must be three band gains and an offset.";
  }
  return null;
}

function withComp(p: Project, stripId: string, change: (c: SendComp, t: Track) => SendComp | string): Edit {
  const t = p.tracks.find((x) => x.id === stripId);
  if (!t) return refuse(p.auxes.some((a) => a.id === stripId) ? "An aux has no sends to compensate." : "That channel is no longer in the project.");
  const before = sendCompOf(t);
  const next = change(before, t);
  if (typeof next === "string") return refuse(next);
  const why = checkSendComp(next);
  if (why) return refuse(why);
  if (JSON.stringify(next) === JSON.stringify(before)) return refuse("The compensation already is set that way.");
  return done(bump({ ...p, tracks: p.tracks.map((x) => (x.id === stripId ? { ...x, sendComp: next } : x)) }));
}

/** Change the mode or Strength. A locked compensation keeps its solve until it is unlocked. */
export function setSendComp(p: Project, stripId: string, patch: Partial<Pick<SendComp, "mode" | "strength">>): Edit {
  return withComp(p, stripId, (c, t) => {
    if (patch.mode && patch.mode !== "off" && t.sends.length === 0) return "This channel has no sends yet: add one, then compensate it.";
    if (c.locked && (patch.mode !== undefined || patch.strength !== undefined)) return "The compensation is locked. Unlock it to change it.";
    return { ...c, ...patch };
  });
}

/** Lock keeps this solve and stops re-solving; unlock (null) lets it solve again. */
export function lockSendComp(p: Project, stripId: string, solve: SendSolution | null): Edit {
  return withComp(p, stripId, (c) => {
    if (solve && c.mode === "off") return "Compensation is off, so there is nothing to lock.";
    return { ...c, locked: solve ? { gainsDb: [solve.gainsDb[0], solve.gainsDb[1], solve.gainsDb[2]], offsetDb: solve.offsetDb, residualLu: solve.residualLu, toneResidualDb: solve.toneResidualDb, limited: solve.limited } : null };
  });
}
