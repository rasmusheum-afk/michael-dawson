// Loopback calibration (build prompt §13, step 5): a click goes out and comes back through the
// interface; the delay between them is the round trip, stored per interface and rate and added
// to the latency account. A browser cannot report its own end-to-end latency, so this
// measurement is what makes placement trustworthy.

/** The click that goes out: one full-scale sample, then silence. */
export function makeClick(length: number, at: number): Float32Array {
  const out = new Float32Array(length);
  out[at] = 1;
  return out;
}

/**
 * The first sample of `recorded` whose level reaches half the recording's peak, or null when
 * nothing rises clearly above the noise floor (peak under `floor`).
 */
export function findClick(recorded: Float32Array, floor = 0.05): number | null {
  let peak = 0;
  for (const s of recorded) {
    const a = s < 0 ? -s : s;
    if (a > peak) peak = a;
  }
  if (peak < floor) return null;
  const half = peak / 2;
  for (let i = 0; i < recorded.length; i++) {
    const s = recorded[i]!;
    if ((s < 0 ? -s : s) >= half) return i;
  }
  return null;
}

export type Calibration =
  | { readonly ok: true; readonly roundTrip: number }
  | { readonly ok: false; readonly reason: string };

/** The round trip in samples, from where the click was sent and the recording that came back. */
export function measureRoundTrip(sentAt: number, recorded: Float32Array): Calibration {
  const got = findClick(recorded);
  if (got === null) {
    return { ok: false, reason: "No click came back. Connect the interface's output to the chosen input with a cable, turn that input up, check the Output line names the interface, and try again." };
  }
  if (got < sentAt) {
    return { ok: false, reason: "Sound arrived before the click was sent, so something else is playing into the input. Mute other sources and try again." };
  }
  return { ok: true, roundTrip: got - sentAt };
}
