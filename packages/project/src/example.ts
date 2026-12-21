// The example song (owner's list for version 8: "New project offers an example built from
// generated sounds (recipes only, no audio), with a Guide tour that walks it room by room").
// The four sounds are made by the engine from a seed (`dsp_core::example`); this file builds
// the project around them: four channels, a Reverb aux, a keyed Compressor, an EQ, a fader ride
// and the chord lane, so every room has something to show.
import { addAux, addModule, findStrip, setCompKey, setFaderDb, setSend, renameChannel } from "./desk.ts";
import { addSource, addTrack, placeClip } from "./edits.ts";
import { barOneTime, beatTime, gridBpm } from "./grid.ts";
import { addFaderLane, setLanePoints } from "./lanes.ts";
import { setChords } from "./chords.ts";
import { setKeyFrom } from "./musical.ts";
import { createProject, done, refuse, type Edit, type Project } from "./model.ts";

/** The voices in the order the engine numbers them, with their file names. */
export const EXAMPLE_VOICES = ["Kick", "Bass", "Keys", "Hats"] as const;
export type ExampleVoice = (typeof EXAMPLE_VOICES)[number];

/** The seed of the Hats' noise, kept here so the recipe names it (engine rule 4). */
export const EXAMPLE_SEED = 8;

/** The example's name in Projects. */
export const EXAMPLE_NAME = "Example song";

/** The folder in the Audio Library its four sounds are written to. */
export const EXAMPLE_FOLDER = "Example song";

/** The chord of each bar, twice through. */
export const EXAMPLE_CHORDS = ["Am", "F", "C", "G"] as const;

/** The beat in whole samples at the project's straight tempo, as the engine needs it. */
export function exampleBeat(p: Project): number {
  return Math.round((60 / gridBpm(p)) * p.rate);
}

/** One generated sound, read back from the Library as an imported file is. */
export interface ExampleSound {
  readonly voice: ExampleVoice;
  readonly fingerprint: string;
  readonly length: number;
  readonly channels: number;
}

/** Build the example around its four sounds. Refuses, changing nothing, if one is missing. */
export function exampleProject(rate: number, sounds: readonly ExampleSound[]): Edit {
  let p: Project = createProject(rate);
  const ids = new Map<ExampleVoice, string>();
  const at = barOneTime(p);
  // The engine places every hit at a whole multiple of one beat; the grid's beats must land on
  // the same samples (engine rule 3), so a rate where they would not is refused.
  const beat = exampleBeat(p);
  for (let n = 0; n <= 32; n++) {
    if (Math.round(beatTime(p, (p.grid.bar1 ?? 0) + n)) - at !== n * beat) return refuse(`At ${rate} Hz the example's beats would not fall on whole samples, so it was not made. Use a 48 kHz project.`);
  }
  for (const v of EXAMPLE_VOICES) {
    const s = sounds.find((x) => x.voice === v);
    if (!s) return refuse(`The example's ${v} sound could not be made, so the example was not opened.`);
    const a = addSource(p, { name: v, fingerprint: s.fingerprint, length: s.length as never, channels: s.channels });
    if (!a.ok) return a;
    const t = addTrack(a.project, v);
    if (!t.ok) return t;
    const c = placeClip(t.project, t.id!, a.id!, at);
    if (!c.ok) return c;
    p = c.project;
    ids.set(v, t.id!);
  }
  const id = (v: ExampleVoice) => ids.get(v)!;
  const steps: ((q: Project) => Edit)[] = [
    // The Desk: levels that sit, an EQ on the keys, the bass ducking under the kick, a reverb.
    (q) => setFaderDb(q, id("Kick"), -3),
    (q) => setFaderDb(q, id("Bass"), -4),
    (q) => setFaderDb(q, id("Keys"), -6),
    (q) => setFaderDb(q, id("Hats"), -9),
    (q) => addModule(q, id("Keys"), "eq"),
    (q) => {
      const r = addModule(q, id("Bass"), "comp");
      return r.ok ? setCompKey(r.project, id("Bass"), r.id!, id("Kick")) : r;
    },
    (q) => {
      const a = addAux(q);
      if (!a.ok) return a;
      const n = renameChannel(a.project, a.id!, "Room");
      if (!n.ok) return n;
      const r = addModule(n.project, a.id!, "reverb");
      if (!r.ok) return r;
      const s = setSend(r.project, id("Keys"), a.id!, -10);
      return s.ok ? setSend(s.project, id("Hats"), a.id!, -16) : s;
    },
    // Automation: the keys swell into bar 5 and settle back.
    (q) => {
      const l = addFaderLane(q, id("Keys"));
      if (!l.ok) return l;
      const t = (beat: number) => Math.round(beatTime(l.project, (l.project.grid.bar1 ?? 0) + beat));
      return setLanePoints(l.project, id("Keys"), l.id!, [
        { at: t(0) as never, db: -6 },
        { at: t(12) as never, db: -6 },
        { at: t(16) as never, db: -2 },
        { at: t(20) as never, db: -6 },
      ]);
    },
    // The chord lane and the key, so Bloom and the Pitch guide have something to follow.
    (q) => {
      const beat = (n: number) => Math.round(beatTime(q, (q.grid.bar1 ?? 0) + n));
      return setChords(
        q,
        Array.from({ length: 8 }, (_, b) => ({ start: beat(4 * b), length: beat(4 * b + 4) - beat(4 * b), symbol: EXAMPLE_CHORDS[b % 4]! })),
      );
    },
    (q) => setKeyFrom(q, at, "A minor"),
  ];
  for (const step of steps) {
    const r = step(p);
    if (!r.ok) return refuse(`The example could not be built: ${r.reason}`);
    p = r.project;
  }
  if (!findStrip(p, id("Kick"))) return refuse("The example could not be built.");
  return done({ ...p, version: 0 });
}
