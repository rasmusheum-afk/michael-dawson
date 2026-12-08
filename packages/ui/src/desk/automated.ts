// An automated control on the Desk (build prompt §9; draft p. 79): it shows a ring and moves by
// itself along its lane during playback; hold A and click it to create and arm its lane; while
// armed and playing, moving it rides the lane, and a ghost marks the recorded value under the
// hand. Shared by the fader-like controls in windows (pan, sends).
import type { PointerEvent as RPointerEvent } from "react";
import { controlValue, laneDbAt, laneKey, lanePoints, type LaneRef, type Track } from "@md/project";
import type { DeskProps } from "./Desk.tsx";

export interface Automated {
  readonly key: string;
  /** The value shown: the hand's, else the lane's at the playhead, else the control's own. */
  readonly value: number;
  /** The lane's value at the playhead while the hand overrides it (the ghost), else null. */
  readonly ghost: number | null;
  readonly automated: boolean;
  readonly armed: boolean;
  readonly riding: boolean;
  /** Words for screen readers: ", automated", ", armed". */
  readonly words: string;
  readonly className: string;
  /** Hold A and click: arm instead of moving. */
  capture(e: RPointerEvent<HTMLElement>): void;
}

export function automated(p: DeskProps, t: Track, ref: LaneRef, live: number | null): Automated {
  const key = laneKey(t.id, ref);
  const points = lanePoints(t, ref);
  const laneVal = laneDbAt(points, p.playhead);
  const armed = p.armed.has(key);
  const auto = points.length > 0;
  return {
    key,
    value: live ?? laneVal ?? controlValue(t, ref),
    ghost: live !== null && laneVal !== null ? laneVal : null,
    automated: auto,
    armed,
    riding: armed && p.playing,
    words: `${auto ? ", automated" : ""}${armed ? ", armed" : ""}`,
    className: `${auto ? " md-automated" : ""}${armed ? " md-armed" : ""}`,
    capture(e) {
      if (!p.aHeld) return;
      e.stopPropagation();
      e.preventDefault();
      p.onArm(key);
    },
  };
}
