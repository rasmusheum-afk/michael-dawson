// The master strip (build prompt, The Desk; draft pp. 12–13, 72–78): the final sum, its own module
// list in a fixed order (Master EQ, Master Compressor, Maximizer, Metering; provisional, build
// prompt §16), then the fader. Its modules render (rendered path) and never alter a channel.
import { checkBand, dbToGain, freshModule } from "./desk.ts";
import { formatOf } from "./panplus.ts";
import { bump, done, refuse, takeId, type Edit, type OutFormat, type Master, type MasterEqBand, type MasterEqModule, type MasterModule, type MaximizerModule, type Project } from "./model.ts";

export const MASTER_ID = "master";
export const MASTER_DEFAULT: Master = { gain: 1, modules: [] };
export const masterOf = (p: Project): Master => p.master ?? MASTER_DEFAULT;

/** The order modules take on the master, whatever order they were added in. */
export const MASTER_ORDER: readonly MasterModule["kind"][] = ["meq", "comp", "maximizer", "metrics"];
export const MASTER_NAMES: Readonly<Record<MasterModule["kind"], string>> = { meq: "Master EQ", comp: "Master Compressor", maximizer: "Maximizer", metrics: "Master Metrics" };

/** The Master EQ's bands (pp. 73–75): at most eight, ±18 dB, Q 0.1 to 18, no slope (the
 *  channel EQ's wider limits are the Graph EQ artifact's). */
export const MEQ_MAX_BANDS = 8;
export const MEQ_MAX_DB = 18;
export const MEQ_Q: readonly [number, number] = [0.1, 18];
/** A dynamic band's threshold and range (p. 75). */
export const MEQ_THRESHOLD: readonly [number, number] = [-90, 0];
export const MEQ_RANGE_DB = 18;

/** Why a Master EQ band set cannot be kept, or null. */
export function checkMasterEq(bands: readonly MasterEqBand[], rate: number): string | null {
  if (bands.length > MEQ_MAX_BANDS) return `The Master EQ holds at most ${MEQ_MAX_BANDS} bands.`;
  for (const b of bands) {
    // The Master EQ's own limits first, narrower than a channel EQ's, so a refusal names them.
    if (!(Math.abs(b.gainDb) <= MEQ_MAX_DB)) return `A band's gain goes from −${MEQ_MAX_DB} to +${MEQ_MAX_DB} dB.`;
    if (!(b.q >= MEQ_Q[0] && b.q <= MEQ_Q[1])) return `A band's width (Q) goes from ${MEQ_Q[0]} to ${MEQ_Q[1]}.`;
    if (b.slope !== undefined) return "A Master EQ band has no slope: its cuts are 12 dB per octave.";
    const d = b.dynamic;
    if (d) {
      if ((["ratio", "kneeDb", "attackMs", "releaseMs", "detect", "listenHz"] as const).some((k) => d[k] !== undefined)) return "A Master EQ band moves by its threshold and range only.";
      if (b.kind === "lowpass" || b.kind === "highpass") return "A cut has no gain to move, so it stays static.";
      if (!(d.thresholdDb >= MEQ_THRESHOLD[0] && d.thresholdDb <= MEQ_THRESHOLD[1])) return `A threshold goes from ${MEQ_THRESHOLD[0]} to ${MEQ_THRESHOLD[1]} dB.`;
      if (!(Math.abs(d.rangeDb) <= MEQ_RANGE_DB)) return `A range goes from −${MEQ_RANGE_DB} to +${MEQ_RANGE_DB} dB.`;
    }
    const bad = checkBand(b);
    if (bad) return bad;
    if (b.freq > 0.45 * rate) return `At ${rate / 1000} kHz a band goes up to ${Math.floor(0.45 * rate / 100) / 10} kHz.`;
    if (!["both", "mid", "side"].includes(b.acts)) return "A band acts on Both, Mid or Side.";
  }
  return null;
}

/** Replace the Master EQ's bands (add, move, delete, or change one). */
export function setMasterEqBands(p: Project, id: string, bands: readonly MasterEqBand[]): Edit {
  const cur = masterModulesFor(p).find((x): x is MasterEqModule => x.id === id && x.kind === "meq");
  if (!cur) return refuse("That Master EQ is no longer on the master.");
  const why = checkMasterEq(bands, p.rate);
  if (why) return refuse(why);
  return done(putMasterModule(p, { ...cur, bands }));
}

/** Switch a Master EQ or Maximizer in or out (the Master Compressor goes through the channel route). */
export function setMasterBypass(p: Project, id: string, bypass: boolean): Edit {
  const cur = masterModulesFor(p).find((x) => x.id === id);
  if (!cur) return refuse("That module is no longer on the master.");
  return done(putMasterModule(p, { ...cur, bypass }));
}

/** The Maximizer's defaults (p. 76): every stage neutral, so only the −1.0 dBTP ceiling is on. */
export const MAXIMIZER_DEFAULTS: Omit<MaximizerModule, "id"> = {
  kind: "maximizer", bypass: false,
  liftOn: true, liftDb: 0, liftAtDb: -40, floorDb: -60,
  squeezeOn: true, squeezeDb: 0, squeezeAtDb: -18, ratio: 2,
  limitOn: true, pushDb: 0, ceilingDb: -1, softness: 0.5, lookaheadMs: 1.5, timing: "natural",
};

/** Ranges for each number the Maximizer keeps, with its plain name (refusals name them). */
export const MAXIMIZER_RANGES = {
  liftDb: [0, 12, "Lift"], liftAtDb: [-60, -10, "Lift's point"], floorDb: [-90, -30, "The floor"],
  squeezeDb: [0, 12, "Squeeze"], squeezeAtDb: [-40, 0, "Squeeze's point"], ratio: [1, 10, "The ratio"],
  pushDb: [0, 24, "Push"], ceilingDb: [-12, 0, "The ceiling"], softness: [0, 1, "Softness"], lookaheadMs: [0.5, 10, "Lookahead"],
} as const satisfies Record<string, readonly [number, number, string]>;

export function checkMaximizer(m: MaximizerModule): string | null {
  for (const [k, [lo, hi, name]] of Object.entries(MAXIMIZER_RANGES)) {
    const v = m[k as keyof typeof MAXIMIZER_RANGES];
    if (!Number.isFinite(v) || v < lo || v > hi) return `${name} must be from ${lo} to ${hi}.`;
  }
  if (m.floorDb >= m.liftAtDb) return "The floor must be below Lift's point.";
  return null;
}

const withMaster = (p: Project, m: Master): Project => bump({ ...p, master: m });

export function setMasterGainDb(p: Project, db: number): Edit {
  if (!Number.isFinite(db) || db > 12) return refuse("The master fader goes up to +12 dB.");
  if (db > 0 && activeMaster(p).some((m) => m.kind === "maximizer")) return refuse("With the Maximizer on, the master fader stops at 0 dB, so the ceiling holds. Use Push to make it louder.");
  return done(withMaster(p, { ...masterOf(p), gain: dbToGain(db) }));
}

/** Add a master module in its place in the master order; one of each. */
export function addMasterModule(p: Project, kind: MasterModule["kind"]): Edit {
  const m = masterOf(p);
  if (m.modules.some((x) => x.kind === kind)) return refuse(`The master already has a ${MASTER_NAMES[kind]}.`);
  const seed = p.nextId;
  const [id, q] = takeId(p, "m");
  const meq: MasterEqModule = { id, kind: "meq", bypass: false, bands: [] };
  const mod: MasterModule = kind === "maximizer" ? { ...MAXIMIZER_DEFAULTS, id } : kind === "meq" ? meq : kind === "metrics" ? { id, kind: "metrics", bypass: false } : (freshModule(id, "comp", seed) as MasterModule);
  const modules = [...m.modules, mod].sort((a, b) => MASTER_ORDER.indexOf(a.kind) - MASTER_ORDER.indexOf(b.kind));
  return done(withMaster(q, { ...m, modules }), id);
}

export function removeMasterModule(p: Project, id: string): Edit {
  const m = masterOf(p);
  if (!m.modules.some((x) => x.id === id)) return refuse("That module is no longer on the master.");
  return done(withMaster(p, { ...m, modules: m.modules.filter((x) => x.id !== id) }));
}

export function setMaximizer(p: Project, id: string, patch: Partial<Omit<MaximizerModule, "id" | "kind">>): Edit {
  const cur = masterModulesFor(p).find((x): x is MaximizerModule => x.id === id && x.kind === "maximizer");
  if (!cur) return refuse("That Maximizer is no longer on the master.");
  const next: MaximizerModule = { ...cur, ...patch };
  const why = checkMaximizer(next);
  if (why) return refuse(why);
  return done(putMasterModule(p, next));
}

/** The master modules as the given format (the active one by default) reads them: a module
 *  with Link off gives that format's own copy. */
export function masterModulesFor(p: Project, f: OutFormat = formatOf(p)): MasterModule[] {
  return masterOf(p).modules.map((m) => (m.formats ? m.formats[f] : m));
}

/** The master modules that change the sound in the active format: present and not bypassed. */
export function activeMaster(p: Project): MasterModule[] {
  return masterModulesFor(p).filter((m) => !m.bypass);
}

/** Put an edited module back: into the active format's copy when Link is off. */
export function putMasterModule(p: Project, next: MasterModule): Project {
  const m = masterOf(p);
  const f = formatOf(p);
  const { formats: _drop, ...own } = next;
  void _drop;
  return withMaster(p, { ...m, modules: m.modules.map((x) => (x.id !== next.id ? x : x.formats ? { ...x, formats: { ...x.formats, [f]: own as MasterModule } } : (own as MasterModule))) });
}

const FORMATS: readonly OutFormat[] = ["mono", "stereo", "binaural"];

/** Link on or off for one master module (pp. 72–76). Off copies its settings to each format, so
 *  each can change on its own; on keeps the active format's settings for all three. */
export function setMasterLink(p: Project, id: string, link: boolean): Edit {
  const m = masterOf(p);
  const cur = m.modules.find((x) => x.id === id);
  if (!cur) return refuse("That module is no longer on the master.");
  if (link === !cur.formats) return refuse(link ? "Link is already on." : "Link is already off.");
  const f = formatOf(p);
  const next: MasterModule = link ? cur.formats![f] : ({ ...cur, formats: Object.fromEntries(FORMATS.map((k) => [k, cur])) as Record<OutFormat, MasterModule> } as MasterModule);
  return done(withMaster(p, { ...m, modules: m.modules.map((x) => (x.id === id ? next : x)) }));
}
