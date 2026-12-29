/* rider-worker.js: runs the chain and the fitted rider away from the page. */
importScripts('vr-core.js', 'vr3-engine.js', 'vr-render.js', 'rider-core.js', 'rider-pipe.js');
let M = null;
self.onmessage = async function (e) {
  const m = e.data, id = m.id;
  try {
    if (m.op === 'model') { M = VR.rider.loadModel(m.json); self.postMessage({ id: id, result: true }); return; }
    if (m.op === 'process') {
      const r = await VR.pipe.processAll(m.x, m.setting, M, function (f, msg) { self.postMessage({ id: id, progress: { f: f, m: msg } }); });
      self.postMessage({ id: id, result: r }, [r.y.buffer, r.depth.buffer, r.F.buffer]);
      return;
    }
    throw new Error('unknown op ' + m.op);
  } catch (err) { self.postMessage({ id: id, error: String(err && err.stack || err) }); }
};
