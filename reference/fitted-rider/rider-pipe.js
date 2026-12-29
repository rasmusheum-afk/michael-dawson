/* rider-pipe.js: one file of audio in, everything the page needs out.
   level it (-23 LUFS, peak at most -1 dBFS, as every clip was) -> the chosen channel-strip chain (as the clips were) -> the fitted rider's dip depth per 5 ms frame.
   Runs in a worker, or in the page when workers are not available (then it hands the thread back between windows). */
(function (root) {
'use strict';
const VR = root.VR = root.VR || {}, C = VR.core, RN = VR.render, RD = VR.rider, SR = 48000;

/* x: mono Float32Array at 48 kHz (kept by the caller: it is not changed). setting: an entry of chains.json (0 = no chain). */
async function processAll(x, setting, M, progress, tick) {
  const say = (f, m) => { if (progress) progress(f, m); };
  say(0.01, 'Levelling');
  const norm = RN.normalizeClip(x, SR); if (tick) await tick();
  say(0.04, setting && setting.tag !== 'original' ? 'Running the ' + setting.tag + ' chain' : 'Preparing');
  const out = RN.processClip(norm.y, setting || { i: 0, tag: 'original' }, SR), y = out.y; if (tick) await tick();
  const trim = setting && setting.trim ? setting.trim : 0;
  const P = RD.plan(y, M, { target: -23 + trim, keepFeatures: true });
  for (let wi = 0; wi < P.wins.length; wi++) {
    say(0.10 + 0.88 * wi / P.wins.length, 'Looking for noise');
    RD.runWindow(y, M, P, wi); if (tick) await tick();
  }
  const r = RD.finish(P); say(1, 'Done');
  return { y, depth: r.depth, F: r.F, nF: r.nF, info: Object.assign({ inLufs: norm.lufs, inGainDb: norm.gainDb, limited: norm.limited, makeup: out.info && out.info.makeup || 0, outLufs: out.info && out.info.lufs != null ? out.info.lufs : norm.lufs + norm.gainDb }, r.info) };
}
VR.pipe = { processAll };
})(typeof self !== 'undefined' ? self : globalThis);
