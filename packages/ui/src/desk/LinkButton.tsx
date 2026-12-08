// Link on a master module's window (pp. 72–76): on, one setting drives all three bounces; off,
// each format keeps its own, and edits change the active format only.
import { formatOf, masterOf, setMasterLink, type Edit, type Project } from "@md/project";

export function LinkButton(p: { project: Project; id: string; name: string; onEdit(label: string, edit: (q: Project) => Edit): unknown }) {
  const mod = masterOf(p.project).modules.find((x) => x.id === p.id);
  if (!mod) return null;
  const linked = !mod.formats;
  const f = formatOf(p.project);
  return (
    <button
      className="md-wb"
      aria-pressed={linked}
      data-guide="master-link"
      aria-label={linked ? `Link on: one setting for all three formats. Turn Link off for ${p.name}` : `Link off: ${f} has its own settings. Turn Link on for ${p.name}`}
      title={linked ? "Link on: one setting drives mono, stereo and binaural" : `Link off: edits change ${f} only`}
      onClick={() => p.onEdit(`${p.name} · Link ${linked ? "off" : "on"}`, (q) => setMasterLink(q, p.id, !linked))}
    >
      {linked ? "Link" : `Unlinked · ${f[0]!.toUpperCase()}${f.slice(1)}`}
    </button>
  );
}
