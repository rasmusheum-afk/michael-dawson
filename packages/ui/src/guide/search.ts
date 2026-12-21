// One search for everything (owner's list for version 8): the ? sheet's search also finds
// channels, group buses and auxes, their lanes, every module's parameters and the app's actions,
// so typing "vox de-ess" jumps to Vox's Smart-rider. Each word typed must begin a word of the
// place's name or of the words it is known by.
import { allStrips, laneName, MODULE_NAMES, moduleParams, type LaneRef, type Module, type Project } from "@md/project";

export type SearchPlace =
  | { readonly kind: "strip"; readonly strip: string }
  | { readonly kind: "module"; readonly strip: string; readonly module: string }
  | { readonly kind: "lane"; readonly strip: string; readonly lane: string }
  | { readonly kind: "action"; readonly action: string };

export interface Found {
  readonly label: string;
  readonly detail: string;
  readonly words: string;
  readonly place: SearchPlace;
}

/** What a module is also called, so a search by its job finds it. */
const KNOWN_AS: Partial<Record<Module["kind"], string>> = {
  eq: "equaliser equalizer tone filter high-pass low-pass bands",
  comp: "compressor dynamics squash gate sidechain ratio threshold",
  rider: "smart-rider rider de-ess deess de-esser sibilance breaths breath leveler leveling level ride vocal",
  sat: "saturation saturator distortion drive warmth harmonics",
  reverb: "space room hall plate tail",
  delay: "echo repeats",
  chorus: "doubler width ensemble",
  bloom: "resonance strings shimmer",
  shaper: "volume shaper sidechain duck ducking pump pumping trigger",
  spectral: "spectral attenuator harsh resonances",
  noise: "noise editor denoise hiss hum clean",
  pitch: "pitch tune tuning",
  gaincurve: "clip gain",
};

/** The actions the search can run, with the words they are known by. */
export const SEARCH_ACTIONS: readonly { readonly action: string; readonly label: string; readonly words: string }[] = [
  { action: "export", label: "Export", words: "export bounce render mixdown stems bundle handoff" },
  { action: "save", label: "Save a new version", words: "save version" },
  { action: "projects", label: "Projects", words: "projects open new import bring channels" },
  { action: "library", label: "Audio Library", words: "library audio files browser import preview" },
  { action: "new-channel", label: "New channel", words: "new channel track add" },
  { action: "new-aux", label: "New aux", words: "new aux return reverb send add" },
  { action: "new-group", label: "New group bus", words: "new group bus submix stack add" },
  { action: "history", label: "History", words: "history undo versions" },
  { action: "settings", label: "Settings", words: "settings text size preferences" },
  { action: "faq", label: "Help and FAQ", words: "help faq troubleshooting problems" },
  { action: "desk", label: "Go to the Desk", words: "desk mixer mix room" },
  { action: "deck", label: "Go to the Deck", words: "deck timeline edit arrange room" },
  { action: "automation", label: "Go to Automation", words: "automation lanes rides room" },
];

/** Everything in the project the search can jump to, and the actions. */
export function searchIndex(p: Project): Found[] {
  const out: Found[] = [];
  for (const t of allStrips(p)) {
    const kind = p.auxes.includes(t) ? "Aux" : (p.groups ?? []).includes(t) ? "Group bus" : "Channel";
    out.push({ label: t.name, detail: kind, words: `${t.name} ${kind}`, place: { kind: "strip", strip: t.id } });
    for (const m of t.modules) {
      const name = MODULE_NAMES[m.kind];
      out.push({ label: `${t.name} · ${name}`, detail: "Module", words: `${t.name} ${name} ${KNOWN_AS[m.kind] ?? ""}`, place: { kind: "module", strip: t.id, module: m.id } });
      for (const s of moduleParams(m)) out.push({ label: `${t.name} · ${name} · ${s.name}`, detail: "Setting", words: `${t.name} ${name} ${s.name} ${KNOWN_AS[m.kind] ?? ""}`, place: { kind: "module", strip: t.id, module: m.id } });
    }
    for (const l of t.lanes) {
      const n = laneName(p, l as LaneRef);
      out.push({ label: `${t.name} · ${n} lane`, detail: "Lane", words: `${t.name} ${n} lane automation ride`, place: { kind: "lane", strip: t.id, lane: l.id } });
    }
  }
  for (const a of SEARCH_ACTIONS) out.push({ label: a.label, detail: "Action", words: a.words, place: { kind: "action", action: a.action } });
  return out;
}

const split = (s: string) => s.toLowerCase().split(/[^a-z0-9♯#+-]+/).filter(Boolean);

/** The places whose words begin with every word typed, best first: a strip or module before its
 *  settings, fewer words before more. */
export function searchPlaces(index: readonly Found[], query: string, limit = 12): Found[] {
  const q = split(query);
  if (q.length === 0) return [];
  const hits: { f: Found; score: number }[] = [];
  for (const f of index) {
    const w = split(f.words);
    const name = split(f.label);
    if (!q.every((x) => w.some((y) => y.startsWith(x) || y.replace(/-/g, "").startsWith(x.replace(/-/g, ""))))) continue;
    const exact = q.filter((x) => name.includes(x)).length;
    const rank = f.detail === "Setting" ? 2 : f.detail === "Lane" ? 1 : 0;
    hits.push({ f, score: exact * 10 - rank * 3 - name.length * 0.1 });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit).map((h) => h.f);
}
