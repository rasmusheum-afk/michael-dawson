// The strips' panners: PAN+'s after the owner's PAN+ artifact on a channel that has it (format
// 30), the older pan law and balance otherwise (an older project's channels, auxes and groups).
// The mix, the aux renders (a send is tapped after the pan) and send compensation's dry signal all
// pan through here, so they agree.
import type { Engine, EngineBuffer, PannerSettings } from "@md/engine-wasm";
import { isStereoChannel, lanePoints, linkMode, PAN, type Project, type Track } from "@md/project";

/** What a strip's Stereo panner reads beyond its pan and pan lane, for the caches its output
 *  feeds (a send is tapped after the pan): null for the older panner. */
export function stereoPanKey(project: Project, strip: Track): unknown {
  const pp = strip.panPlus;
  return pp ? { law: pp.law, ms: pp.ms, gl: pp.gl, gr: pp.gr, stereo: isStereoChannel(project, strip) } : null;
}

/** A PAN+ channel's panner settings, with Keep level's lift. */
export function pannerSettings(strip: Track, keep: number): PannerSettings {
  const pp = strip.panPlus!;
  return { pan: strip.pan, law: pp.law, ms: pp.ms, gl: pp.gl, gr: pp.gr, fold: pp.fold, keep };
}

/** Under Link a pan lane moves a stereo channel's fold too: linked, the fold is the lane; offset,
 *  it keeps its distance from the balance. Null: the fold stays. */
export function laneFold(project: Project, strip: Track): number | null {
  const mode = linkMode(project, strip, "pos");
  return mode === 0 ? null : mode === 1 ? 0 : strip.panPlus!.fold - strip.pan;
}

/** Add one strip into a bus through its panner at `gain`, `from` being the block's first sample
 *  on the project's time line: in Mono a PAN+ channel's fold (with Keep level's `keep`), otherwise
 *  its Stereo panner. A pan lane, when one plays, moves it sample by sample (pp. 78–79). */
export function addPanned(engine: Engine, project: Project, strip: Track, ml: EngineBuffer, mr: EngineBuffer, l: EngineBuffer, r: EngineBuffer, gain: number, stereo: boolean, from: number, bounce: "mono" | "stereo", keep = 1): void {
  const pan = lanePoints(strip, PAN);
  if (strip.panPlus) engine.pannerAdd(ml, mr, l, r, gain, stereo, bounce, pannerSettings(strip, keep), from, pan, pan.length ? laneFold(project, strip) : null);
  else if (pan.length) engine.addChannelPanLane(ml, mr, l, r, gain, from, pan, stereo);
  else engine.addChannel(ml, mr, l, r, gain, strip.pan, stereo);
}
