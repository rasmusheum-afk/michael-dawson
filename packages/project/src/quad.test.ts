// Reverb's four engines and puck (chat pp. 55–63; demo reference/demos/quad-reverb.html), as
// project state.
import { describe, expect, it } from "vitest";
import { addAux, addModule, createProject, parseProject, PROJECT_FORMAT, QUAD_DEFAULT, setReverb, setReverbQuad, type Edit, type Project, type ReverbModule } from "./index.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** An aux holding a Reverb made between formats 17 and 32: the four engines and the puck, from
 *  before a new Reverb was the Quad Reverb. */
function withReverb() {
  const a = addAux(createProject(48_000));
  const aux = a.ok ? a.id! : "";
  const r = addModule(ok(a), aux, "reverb");
  const p = ok(r);
  const { quadReverb: _q, ...m } = p.auxes[0]!.modules[0] as ReverbModule;
  const four: ReverbModule = { ...m, quad: QUAD_DEFAULT };
  return { p: { ...p, auxes: [{ ...p.auxes[0]!, modules: [four] }] }, aux, id: r.ok ? r.id! : "" };
}

const rev = (p: Project) => p.auxes[0]!.modules[0] as ReverbModule;

describe("Reverb's four engines", () => {
  it("a Reverb with the four engines keeps them, and the puck, through an edit and a save", () => {
    const { p, aux, id } = withReverb();
    expect(rev(p).quad).toEqual(QUAD_DEFAULT);
    // A new Reverb is the Quad Reverb: these settings are not its own, and are refused in words.
    const a = addAux(createProject(48_000));
    const n = addModule(ok(a), a.ok ? a.id! : "", "reverb");
    expect(setReverbQuad(ok(n), a.ok ? a.id! : "", n.ok ? n.id! : "", QUAD_DEFAULT)).toMatchObject({ ok: false, reason: "This Reverb is the Quad Reverb, not the four engines with a puck." });
    const q = ok(setReverbQuad(p, aux, id, { ...QUAD_DEFAULT, x: 0.1, y: 0.9, size: 0.4, solo: [false, false, false, true], space: { lib: "cave", stretch: 1.5, tone: -0.3, swell: 0.6 } }));
    const back = parseProject(JSON.parse(JSON.stringify(q)));
    expect(back.ok && rev(back.value)).toEqual(rev(q));
  });

  it("an older Reverb opens as the Hall alone and refuses engine settings", () => {
    const { p, aux, id } = withReverb();
    const { quad: _q, ...hall } = rev(p);
    const old = { ...JSON.parse(JSON.stringify(p)), format: 16 };
    old.auxes[0].modules[0] = hall;
    const back = parseProject(old);
    expect(back.ok).toBe(true);
    const o = back.ok ? back.value : p;
    expect(o.format).toBe(PROJECT_FORMAT);
    expect(rev(o).quad).toBeUndefined();
    const e = setReverbQuad(o, aux, id, QUAD_DEFAULT);
    expect(e.ok).toBe(false);
    expect(!e.ok && e.reason).toMatch(/Hall alone/);
    expect(setReverb(o, aux, id, { predelayMs: -50 }).ok).toBe(false);
  });

  it("refuses an out-of-range setting, saying why and changing nothing, in an edit and in a file", () => {
    const { p, aux, id } = withReverb();
    for (const bad of [{ ...QUAD_DEFAULT, x: 1.2 }, { ...QUAD_DEFAULT, room: { ...QUAD_DEFAULT.room, absorb: 120 } }, { ...QUAD_DEFAULT, space: { ...QUAD_DEFAULT.space, stretch: 3 } }, { ...QUAD_DEFAULT, plate: { ...QUAD_DEFAULT.plate, decayS: 0.1 } }]) {
      const e = setReverbQuad(p, aux, id, bad);
      expect(e.ok).toBe(false);
      expect(!e.ok && e.reason.length).toBeGreaterThan(10);
      const f = JSON.parse(JSON.stringify(p));
      f.auxes[0].modules[0].quad = bad;
      expect(parseProject(f).ok).toBe(false);
    }
    const f = JSON.parse(JSON.stringify(p));
    f.auxes[0].modules[0].quad.space.lib = "garage";
    expect(parseProject(f).ok).toBe(false);
  });

  it("a negative pre-delay is allowed with the four engines, down to −200 ms", () => {
    const { p, aux, id } = withReverb();
    expect(rev(ok(setReverb(p, aux, id, { predelayMs: -120 }))).predelayMs).toBe(-120);
    const e = setReverb(p, aux, id, { predelayMs: -250 });
    expect(!e.ok && e.reason).toBe("Pre-delay goes from −200 to 500 ms.");
  });
});
