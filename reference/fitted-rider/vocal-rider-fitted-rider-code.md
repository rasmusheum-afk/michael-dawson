# Vocal-Rider: fitted rider (source code)

This is the complete source of the artifact "Vocal-Rider: fitted rider" (artifact version 1798494135-61f9, 2026-12-28): plain static files, plain scripts, no build step. `model.json` (the fitted trees, 368 kB of numbers) is left out of this document; its format is described below.

## What it does

It opens an audio file, levels it, optionally runs one of four channel-strip chains, and lets a fitted "rider" estimate, for every 5 ms, how many dB of broadband noise (sibilants, breaths, clicks, plosive bursts) an engineer would have pulled the fader down. The page draws the dips over the waveform, plays the file with and without the rider (A/B), has two dials (Depth 40-160 %, Threshold 0.5-8 dB), and lets the listener flag dips that are wrong or missing (keys X remove, S shallower, D deeper, M missing). A flag changes the curve at once and is saved together with the features of the frames it touches, so the model can be refitted from the flags.

The rider only ever lowers the level (it never boosts). It was fitted to one reviewer's own gain decisions on 75 short clips of one singer (383 s, 135,748 frames of 5 ms).

## How a file goes through it

1. `rider-ui.js` decodes the file with an `OfflineAudioContext` at 48 kHz, averages the channels to mono, and gives it an id (hash of the first 4 MB plus the byte length). Limits: 1 s to 10 minutes.
2. `rider-worker.js` (or, when workers are unavailable, the page itself, handing the thread back between windows) runs `VR.pipe.processAll` from `rider-pipe.js`:
   - `VR.render.normalizeClip`: integrated loudness to -23 LUFS, peak at most -1 dBFS (as every training clip was).
   - `VR.render.processClip` with the chosen entry of `chains.json` (gain, EQ, compressor, expander, leveler). Entry 0 is "no chain".
   - `VR.rider.plan / runWindow / finish` from `rider-core.js`: the signal is cut into windows of about 6 s (the middle 3 s kept, 1.5 s margins; a file of 7.5 s or less is one window, exactly as in the fit). The whole file is moved once to -23 LUFS plus the chain's trim, windows quieter than the file by more than 30 LU are skipped (pauses). Each window goes through `vr3-engine.js` (5 ms hop, 240 samples at 48 kHz), then `features()` makes 67 numbers per frame (nine frequency-band groups with noise, tonal, flux and short-FFT measures, plus voicing and level features looking +-150 ms and +-400 ms around the frame), then `predict()` walks the trees. A 5-frame median gives the dip depth in dB per frame.
3. `rider-ui.js` turns depth into a gain curve: `shaped(depth, k, thr)` (depth x Depth dial, set to 0 below the Threshold dial), flags override the frames they cover, the frame values are joined by straight lines on a 6 kHz grid and smoothed with a 10 ms Hann window (`gainGrid`, `gainSamples`), and the audio is multiplied by it. The player keeps the version before and the version with the rider in sync and switches between them with a short fade (4 ms time constant).

Script order in `index.html`: `vr-core.js`, `vr3-engine.js`, `vr-render.js`, `rider-core.js`, `rider-pipe.js`, `rider-ui.js`. `rider-worker.js` loads the same files except `rider-ui.js` with `importScripts` (paths relative to the worker file).

## Files

| File | Lines | Role |
|---|---|---|
| `index.html` | 100 | The page: header, open-file card, chain buttons, waveform canvas, transport, dials, flag buttons, notes, save buttons, "What this is" card. Loads the scripts below in this order. |
| `rider.css` | 73 | All styling (one stylesheet, light theme, 1100 px wide layout). |
| `rider-ui.js` | 442 | The page logic: decoding, worker runner, waveform drawing, A/B player, dials, flags, saving to the database, saving audio (zip), keyboard, hot-reload of the dials. |
| `rider-core.js` | 179 | The fitted rider: 67 features per 5 ms frame, tree-ensemble prediction, windowing of long files, dial shaping (depth, threshold), gain curve. No DOM; runs in the page, a worker or node. |
| `rider-pipe.js` | 25 | One file of audio in, everything the page needs out: level to -23 LUFS, run the chosen chain, run the rider window by window. |
| `rider-worker.js` | 15 | Web worker wrapper around rider-pipe.js (the page falls back to doing the same work inline when workers are unavailable). |
| `vr-core.js` | 209 | Shared signal helpers: FFT, band layouts, biquads, K-weighting and LUFS, WAV header, small statistics. |
| `vr3-engine.js` | 394 | The noise-versus-tonal engine: 43 ms STFT at a 5 ms hop split into tonal and noise power in 1/3-octave bands (from Vocal-Rider Lab 3, unchanged). |
| `vr-render.js` | 201 | Level normalising and the channel-strip chain (gain, EQ, compressor, expander, leveler) that the training clips went through. |
| `chains.json` | 1 | The four chain presets (0 none, 1 bold, 2 medium, 3 subtle) used by vr-render.js. |
| `model.json` | - | The fitted model (368 kB); not in this document. |

## model.json

`{version, names, base, feat, thr, left, right, val, root}`: 400 trees stored as one node pool of 10472 nodes. `names` is the list of the 67 feature names in column order (the order is fixed: per band group g = 0..8 `Nn, Tt, dNn, Nfl, Nvo` and, for g >= 4, `dSh, Sh`; then `voiced, rho, r, Lna, Lxa, Lna_rel, Lxa_rel, Lna_d150, Lxa_d150, vref_a, floor_a, Lna_rel_file`). Node `i` is a leaf when `feat[i] < 0` (its value is `val[i]`); otherwise go to `left[i]` when `x[feat[i]] <= thr[i]`, else to `right[i]`. `root[k]` is the first node of tree k. The prediction is `base + sum of the leaf values`, in dB of dip depth. The definitions of the features are in `features()` in `rider-core.js`, a line-by-line port of the Python reference they were fitted with (that Python is not part of this bundle).

Precision matters: the trees were fitted on float32 features, so `features()` stores every column as a `Float32Array`. Keeping doubles flips a few splits (one float32 step in `floor_a` changed some frames by almost 1 dB).

## What gets saved

- Database (the artifact `db` capability), one document per flag: `rd_flags/<id>` = `{v:1, model, id, fileId, fileName, dur, preset, kind, t, fa, k, thr, pred, tgt, F, at, deleted}`. `kind` is `remove`, `shallower`, `deeper` or `add`; `t` is the playhead time in s; `fa` is the first frame (5 ms) touched; `pred` is the model's depth (dB) for those frames, `tgt` the depth the listener wants; `F` is the 67 features of those frames, flattened frame by frame and rounded to 2 decimals; `preset` is the chain; `deleted` is a soft delete.
- `rd_notes/<fileId>` = `{v:1, fileId, fileName, text, at}`.
- `localStorage["vr-rider-v1"]`: a light copy of the flags (no features), so flags survive when the database is not available.
- The audio never leaves the browser. Audio is saved with the `downloads` capability as a `.zip` holding a mono 16-bit 48 kHz WAV (the viewer's list of allowed file types does not include `.wav`; `zipOneFile` and `crc32` in `rider-ui.js` write a stored zip).

The page uses `window.claude.use("db")`, `window.claude.use("downloads")` and `window.claude.hot` when they exist, and works without them (flags only in the browser; a plain download link for the zip).

## How the numbers came about (status when this was written)

- Fitted on 75 clips of one singer (383 s, 135,748 frames of 5 ms) with scikit-learn `HistGradientBoostingRegressor(max_iter=400, learning_rate=0.07, max_depth=4, min_samples_leaf=60, l2_regularization=1.0, random_state=0)`, target = the reviewer's dip depth clipped to 0..30 dB, monotonic constraints (+1) on the features whose names start with `Nvo, dNn, Nfl, dSh, Lna_rel, Lna_d150, Lna_rel_file`.
- Held out by file (8-fold cross-validation; the shipped model is then fitted on all 75 clips): 96 % of the dips of 3 dB or more were found (482 of 503), median depth error 2.6 dB, 1.9 % of the time dipped where the reviewer had not.
- Blind listening check, 16 snippets rated 1-5: no rider 2.2, the reviewer's own dips 3.7, this rider 3.6 (rider minus own: -0.16, 95 % interval -0.75 to +0.44).
- JavaScript against the Python fit: 0 of 18,741 frames differ by more than 0.05 dB on 16 clips.
- Known weak spots: dips on events the reviewer left alone (some "h" fricatives, nasals, some t/d bursts); the deepest dips are cut a little too shallow; clicks and pops are found less reliably than sibilants and breaths.

## Limits

- One singer in the training data: other voices are the real test.
- The rider looks about 0.4 s ahead, so as a plug-in it needs that much latency or an offline render.
- Mono only here; 10 minutes at most; long files are analysed in windows, which has not been checked against labelled long files.
- Next planned step: read the flags saved by the page (`F` and `tgt`), add them to the training set with a high weight, refit, export a new `model.json`, re-run the parity test, then a new blind listening test.

---

# Source files

## File: index.html

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Vocal-Rider: fitted rider</title>
<meta name="claude:search" content="The vocal rider fitted to your own gain decisions: open any audio file, hear it with and without the rider's short dips on breaths, esses, clicks and bursts, move a depth dial and a threshold dial, flag dips that are wrong or missing while you listen, and save the result as audio. Flags are saved for Claude to learn from.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&family=Noto+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<link rel="icon" href="data:,">
<link rel="stylesheet" href="rider.css">
</head>
<body>
<div id="app">
  <header id="top">
    <div class="brand"><b>Vocal-Rider: fitted rider</b><span class="sub">learned from your own dips</span></div>
    <div class="save" id="save" role="status" aria-live="polite"></div>
  </header>
  <main class="page">

    <section class="card" id="open">
      <div class="drop" id="drop" tabindex="0" role="button" aria-label="Open audio files">
        <div><b id="drop-t">Drop an audio file here</b>, or <button class="btn primary" id="pick" type="button">Choose a file</button></div>
        <div class="hint small">Up to 10 minutes (a 4-minute song takes about 20 seconds). WAV, MP3, FLAC, M4A or OGG. It is mixed down to mono and stays in this browser.</div>
        <input type="file" id="file" accept="audio/*,.wav,.flac,.mp3,.m4a,.ogg,.aac" multiple hidden>
      </div>
      <div class="files" id="files"></div>
      <div class="hint" id="model-note">Loading the fitted rider…</div>
    </section>

    <section class="card" id="stage" hidden>
      <div class="row spread">
        <div class="seg" id="presets" role="radiogroup" aria-label="Channel strip before the rider"></div>
        <span class="chip" id="state" role="status">…</span>
      </div>
      <div class="hint small" id="preset-note"></div>

      <div class="wave" id="wave">
        <canvas id="cv" height="300" aria-label="Waveform with the rider's dips"></canvas>
        <div class="tip" id="tip" hidden></div>
        <div class="busy" id="busy" hidden><div class="bar"><i id="bar"></i></div><span id="busy-text">Working…</span></div>
      </div>
      <div class="legend small">
        <span><i class="sw dry"></i>as heard before the rider</span><span><i class="sw rid"></i>with the rider</span><span><i class="sw dip"></i>dip depth (dB, up to 20)</span><span><i class="sw flag"></i>your flags</span>
      </div>

      <div class="transport">
        <button class="btn primary big" id="play" type="button" disabled>Play</button>
        <div class="ab" role="radiogroup" aria-label="Which version to hear">
          <button class="btn" id="ver-a" type="button" role="radio" aria-checked="false" title="Before the rider (1)">1 Before</button>
          <button class="btn" id="ver-b" type="button" role="radio" aria-checked="true" title="With the rider (2)">2 With rider</button>
        </div>
        <label class="check"><input type="checkbox" id="loop"> Loop what is on screen</label>
        <span class="time mono" id="time">0:00.0 / 0:00.0</span>
        <button class="btn" id="fit" type="button" title="Show the whole file">Whole file</button>
      </div>

      <div class="dials">
        <label class="dial"><span class="dl">Depth <b id="k-val">100%</b></span><input type="range" id="k" min="40" max="160" step="5" value="100" aria-label="Depth"><span class="hint small">how deep the dips go compared with what the rider learned</span></label>
        <label class="dial"><span class="dl">Threshold <b id="thr-val">1.0 dB</b></span><input type="range" id="thr" min="0.5" max="8" step="0.5" value="1" aria-label="Threshold"><span class="hint small">ignore dips shallower than this</span></label>
        <div class="stats mono" id="stats"></div>
      </div>

      <div class="flagbar">
        <span class="fl-title">While you listen, mark what is wrong at the playhead:</span>
        <button class="btn" data-flag="remove" type="button" title="X">Remove this dip <kbd>X</kbd></button>
        <button class="btn" data-flag="shallower" type="button" title="S">Shallower <kbd>S</kbd></button>
        <button class="btn" data-flag="deeper" type="button" title="D">Deeper <kbd>D</kbd></button>
        <button class="btn" data-flag="add" type="button" title="M">Dip missing here <kbd>M</kbd></button>
        <label class="check"><input type="checkbox" id="use-flags" checked> hear my flags</label>
      </div>
      <div class="flags" id="flags"></div>

      <details class="note"><summary>Notes for Claude about this file (optional)</summary><textarea id="note" rows="3" maxlength="1200" placeholder="Anything that is not just a dip: where it sounds good, where it sounds wrong, what you expected."></textarea></details>

      <div class="row">
        <button class="btn" id="dl-rider" type="button" disabled>Save with rider</button>
        <button class="btn" id="dl-dry" type="button" disabled>Save before the rider</button>
        <span class="hint small" id="dl-note"></span>
      </div>
    </section>

    <section class="card" id="about">
      <h2>What this is</h2>
      <p class="hint">The rider was fitted to the gain decisions you made on 75 short clips. For every 5 ms of audio it estimates how many dB you would have pulled down, and the dips follow from that. Nothing else is applied to the sound. The channel-strip buttons run the same chains your clips went through, so you can hear the rider on top of the same kinds of tone.</p>
      <p class="hint">Limits: the clips came from one singer, so new voices are the real test. The rider looks about 0.4 seconds ahead, so in a plug-in it needs that much latency or an offline render. The file is mixed to mono here.</p>
    </section>

  </main>
</div>
<div id="toasts" aria-live="polite"></div>
<script src="vr-core.js"></script>
<script src="vr3-engine.js"></script>
<script src="vr-render.js"></script>
<script src="rider-core.js"></script>
<script src="rider-pipe.js"></script>
<script src="rider-ui.js"></script>
</body>
</html>
```

## File: rider.css

```css
/* Vocal-Rider: fitted rider. The Lab's quiet cool palette. */
:root {
  --bg: #eceff2; --panel: #ffffff; --raise: #f6f8fa; --line: #d5dce3; --ink: #18222d; --muted: #576675; --accent: #0b6f73; --accent-ink: #ffffff; --accent-soft: #d9eeee;
  --warn: #a8530a; --warn-soft: #f9e8d4; --good: #1f7a45; --good-soft: #dcf0e4; --bad: #b3261e; --bad-soft: #f8dedb;
  --wave-dry: #aab6c2; --wave-rid: #0b6f73; --dip: #d9822b; --flag: #b3261e; --grid: #e3e8ed; --cv-bg: #fbfcfd;
  --font: "Noto Sans", system-ui, -apple-system, "Segoe UI", sans-serif; --mono: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) { :root { --bg: #12171c; --panel: #1a2128; --raise: #202932; --line: #2f3a45; --ink: #e5ebf0; --muted: #94a3b2; --accent: #4cc2c6; --accent-ink: #062a2c; --accent-soft: #17383b; --warn: #f0b673; --warn-soft: #3b2c18; --good: #7fd5a0; --good-soft: #17332a; --bad: #f2a29b; --bad-soft: #3d1f1d; --wave-dry: #5d6b79; --wave-rid: #4cc2c6; --dip: #f0a24d; --flag: #f2a29b; --grid: #28323c; --cv-bg: #151b21; color-scheme: dark; } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; }
body { background: var(--bg); color: var(--ink); font: 14px/1.45 var(--font); -webkit-font-smoothing: antialiased; }
button, input, textarea { font: inherit; color: inherit; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.mono { font-family: var(--mono); font-size: 12px; }
kbd { font-family: var(--mono); font-size: 11px; border: 1px solid var(--line); border-bottom-width: 2px; background: var(--panel); border-radius: 4px; padding: 0 5px; margin-left: 3px; }
#top { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 16px; background: var(--panel); border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.brand { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; } .brand b { font-size: 16px; } .brand .sub { color: var(--muted); font-size: 12.5px; }
.save { font-size: 12px; color: var(--muted); } .save.ok { color: var(--good); } .save.warn { color: var(--warn); }
.page { max-width: 1100px; margin: 0 auto; padding: 18px 16px 56px; display: flex; flex-direction: column; gap: 14px; }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 16px; display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.card h2 { margin: 0; font-size: 15px; }
.hint { color: var(--muted); font-size: 13px; margin: 0; max-width: 78ch; } .hint.small { font-size: 12px; } .hint b { color: var(--ink); font-weight: 600; }
.small { font-size: 12px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; } .row.spread { justify-content: space-between; }
.btn { border: 1px solid var(--line); background: var(--raise); border-radius: 7px; padding: 7px 14px; cursor: pointer; font-weight: 500; }
.btn:hover:not(:disabled) { border-color: var(--accent); } .btn:disabled { opacity: .5; cursor: default; }
.btn.primary { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
.btn.big { min-width: 92px; padding: 9px 16px; }
.btn[aria-checked="true"] { background: var(--accent-soft); border-color: var(--accent); color: var(--ink); font-weight: 600; }
.chip { display: inline-flex; align-items: center; padding: 1px 9px; border-radius: 999px; font-size: 11.5px; border: 1px solid var(--line); background: var(--raise); color: var(--muted); white-space: nowrap; }
.chip.ok { background: var(--good-soft); color: var(--good); border-color: transparent; } .chip.warn { background: var(--warn-soft); color: var(--warn); border-color: transparent; }
.drop { border: 2px dashed var(--line); border-radius: 10px; padding: 22px 16px; display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; background: var(--raise); }
.drop.over { border-color: var(--accent); background: var(--accent-soft); }
/* once a file is open the open card shrinks to one line, so the waveform and the transport stay in view */
#open.has-file { padding: 10px 16px; gap: 8px 12px; flex-direction: row; flex-wrap: wrap; align-items: center; }
#open.has-file .drop { flex: 1 1 340px; }
#open.has-file .files { flex: 0 1 auto; }
#open.has-file .drop { flex-direction: row; justify-content: center; padding: 6px 12px; gap: 12px; }
#open.has-file .drop .hint, #open.has-file #model-note { display: none; }
#open.has-file .drop .btn { padding: 3px 10px; }
.files { display: flex; gap: 8px; flex-wrap: wrap; }
.file { border: 1px solid var(--line); background: var(--raise); border-radius: 8px; padding: 5px 10px; cursor: pointer; display: flex; gap: 8px; align-items: center; max-width: 100%; }
.file[aria-current="true"] { border-color: var(--accent); background: var(--accent-soft); }
.file span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 34ch; } .file small { color: var(--muted); }
.seg { display: inline-flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--raise); }
.seg button { border: 0; background: transparent; padding: 7px 13px; cursor: pointer; border-right: 1px solid var(--line); font-weight: 500; }
.seg button:last-child { border-right: 0; } .seg button[aria-checked="true"] { background: var(--accent); color: var(--accent-ink); } .seg button:disabled { opacity: .5; cursor: default; }
.wave { position: relative; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--cv-bg); touch-action: pan-y; }
#cv { display: block; width: 100%; height: 280px; cursor: crosshair; }
.tip { position: absolute; pointer-events: none; background: var(--ink); color: var(--panel); border-radius: 6px; padding: 3px 8px; font-size: 11.5px; font-family: var(--mono); white-space: nowrap; z-index: 3; }
.busy { position: absolute; inset: 0; background: color-mix(in srgb, var(--panel) 82%, transparent); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; z-index: 4; backdrop-filter: blur(3px); }
.busy .bar { width: min(360px, 70%); height: 8px; background: var(--line); border-radius: 6px; overflow: hidden; } .busy .bar i { display: block; height: 100%; width: 0; background: var(--accent); transition: width .15s; }
.legend { display: flex; gap: 16px; flex-wrap: wrap; color: var(--muted); } .legend span { display: inline-flex; gap: 6px; align-items: center; }
.sw { width: 14px; height: 8px; border-radius: 2px; display: inline-block; } .sw.dry { background: var(--wave-dry); } .sw.rid { background: var(--wave-rid); } .sw.dip { background: var(--dip); } .sw.flag { background: var(--flag); width: 3px; height: 12px; }
.transport { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.ab { display: inline-flex; gap: 6px; }
.check { display: inline-flex; gap: 6px; align-items: center; cursor: pointer; font-size: 13px; color: var(--muted); } .check input { accent-color: var(--accent); }
.time { color: var(--muted); min-width: 124px; text-align: right; margin-left: auto; }
.dials { display: grid; grid-template-columns: 1fr 1fr 1.2fr; gap: 16px; align-items: start; }
@media (max-width: 760px) { .dials { grid-template-columns: 1fr; } }
.dial { display: flex; flex-direction: column; gap: 4px; } .dial .dl { display: flex; justify-content: space-between; font-weight: 500; } .dial .dl b { font-family: var(--mono); font-weight: 500; font-size: 12.5px; }
.dial input[type=range] { width: 100%; accent-color: var(--accent); }
.stats { color: var(--muted); line-height: 1.6; }
.flagbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; } .fl-title { font-size: 12.5px; color: var(--muted); margin-right: 4px; }
.flags { display: flex; flex-direction: column; gap: 4px; max-height: 190px; overflow: auto; }
.flag { display: flex; align-items: center; gap: 10px; border: 1px solid var(--line); background: var(--raise); border-radius: 7px; padding: 3px 4px 3px 10px; font-size: 12.5px; }
.flag .t { font-family: var(--mono); cursor: pointer; color: var(--accent); } .flag .k { font-weight: 600; } .flag .d { color: var(--muted); flex: 1; } .flag button { border: 0; background: transparent; cursor: pointer; color: var(--muted); padding: 2px 8px; font-size: 15px; }
.note summary { cursor: pointer; color: var(--muted); font-size: 12.5px; } .note textarea { width: 100%; margin-top: 8px; border: 1px solid var(--line); border-radius: 7px; background: var(--raise); padding: 8px; resize: vertical; }
#toasts { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; flex-direction: column; gap: 8px; z-index: 20; pointer-events: none; }
.toast { background: var(--ink); color: var(--panel); padding: 8px 14px; border-radius: 8px; font-size: 13px; max-width: 80vw; }
[hidden] { display: none !important; }
```

## File: rider-ui.js

```javascript
/* Vocal-Rider: fitted rider (page).
   Open a file -> level it, run the chosen chain, let the fitted rider estimate the dip depth for every 5 ms -> hear it with and without, move two dials, flag what is wrong.
   Flags are applied at once (so you hear the correction) and saved with the features of the frames they touch, for the next refit. */
(function () {
'use strict';
const VR = window.VR, C = VR.core, RD = VR.rider, SR = 48000, HOP = 240, DT = HOP / SR;
const $ = id => document.getElementById(id);
const h = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const k in (attrs || {})) { const v = attrs[k]; if (v == null || v === false) continue; if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v); } for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); return e; };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const toast = (t, ms) => { const e = h('div', { class: 'toast' }, t); $('toasts').append(e); setTimeout(() => e.remove(), ms || 3400); };
const fmt = (t, d) => { t = Math.max(0, t); const m = Math.floor(t / 60), s = t - 60 * m; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(d == null ? 1 : d); };
const LS_KEY = 'vr-rider-v1', MODEL_TAG = 'rider-1';

const S = { M: null, modelJson: null, chains: null, files: new Map(), file: null, preset: 0, cur: null, k: 1, thr: 1, useFlags: true, loopView: false, view: { t0: 0, t1: 10 }, which: 'B', token: 0,
  db: null, flagDocs: new Map(), dirty: new Set(), writing: false, noteTimer: 0, hover: null, flagsLocal: {} };

/* ---------- storage: flags in the shared database, a light copy in this browser ---------- */
function setSave(state) {
  const el = $('save'); el.className = 'save';
  if (state === 'saving') el.textContent = 'Saving…';
  else if (state === 'ok') { el.textContent = 'Saved'; el.classList.add('ok'); }
  else if (state === 'local') { el.textContent = 'Kept in this browser only; not connected to the shared database'; el.classList.add('warn'); }
  else if (state === 'error') { el.textContent = 'Could not save to the database; will retry'; el.classList.add('warn'); }
  else el.textContent = '';
}
function lsLoad() { try { const v = JSON.parse(localStorage.getItem(LS_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; } }
function lsSave() {
  try {
    const out = { flags: [] };
    for (const f of S.flagDocs.values()) if (!f.deleted) out.flags.push({ id: f.id, fileId: f.fileId, preset: f.preset, kind: f.kind, t: f.t, fa: f.fa, pred: f.pred, tgt: f.tgt, at: f.at });
    localStorage.setItem(LS_KEY, JSON.stringify(out));
  } catch (e) { /* storage can be unavailable */ }
}
const docPayload = f => Object.assign({ v: 1, model: MODEL_TAG }, f);
function queue(path, data) { S.dirty.add(path); S.pend = S.pend || new Map(); S.pend.set(path, data); pump(); }
async function pump() {
  if (S.writing) return; if (!S.db) { setSave(S.dirty.size ? 'local' : ''); return; }
  S.writing = true;
  try {
    while (S.dirty.size) {
      const path = S.dirty.values().next().value; S.dirty.delete(path); setSave('saving');
      try { await S.db.doc(path).set(S.pend.get(path)); setSave('ok'); } catch (e) { S.dirty.add(path); setSave('error'); await new Promise(r => setTimeout(r, 4000)); }
    }
  } finally { S.writing = false; }
}
async function onDb(ns) {
  S.db = ns;
  try {
    const snap = await ns.collection('rd_flags').get();
    for (const d of snap.docs) { const x = d.data(); if (x && x.id && x.fileId && Array.isArray(x.tgt)) { const mine = S.flagDocs.get(x.id); if (!mine || (x.at || 0) >= (mine.at || 0)) S.flagDocs.set(x.id, x); } }
    // anything this browser holds that the database lacks goes up
    const have = new Set(snap.docs.map(d => d.id));
    for (const f of S.flagDocs.values()) if (!have.has(f.id) && f.F) queue('rd_flags/' + f.id, docPayload(f));
  } catch (e) { /* reading failed: writes still work */ }
  if (S.cur) restoreFlags(); setSave(S.dirty.size ? 'saving' : 'ok'); pump();
}

/* ---------- running the heavy part: a worker, or the page itself when workers are not available ---------- */
const Runner = {
  w: null, inline: false, seq: 1, pending: new Map(), M: null,
  init(json) {
    this.modelJson = json;
    if (typeof Worker === 'undefined' || window.__noWorkers) { this.goInline(); return; }
    try { this.w = new Worker('rider-worker.js'); this.w.onmessage = e => this.onmsg(e.data); this.w.onerror = () => this.fail(); this.w.postMessage({ id: 0, op: 'model', json }); } catch (e) { this.fail(); }
  },
  goInline() { this.inline = true; if (!this.M) this.M = RD.loadModel(this.modelJson); },
  fail() {
    if (this.inline) return; try { this.w.terminate(); } catch (e) { /* ok */ } this.w = null; this.goInline();
    const items = Array.from(this.pending.values()); this.pending.clear(); for (const t of items) this.run(t);
  },
  onmsg(m) {
    const t = this.pending.get(m.id); if (!t) return; if (m.progress) { if (t.onProgress) t.onProgress(m.progress.f, m.progress.m); return; }
    this.pending.delete(m.id); if (m.error) t.reject(new Error(m.error)); else t.resolve(m.result);
  },
  process(x, setting, o) {
    return new Promise((resolve, reject) => {
      const t = { id: this.seq++, setting, source: x, onProgress: o && o.onProgress, resolve, reject };
      if (this.inline) return this.run(t);
      const copy = x.slice(); this.pending.set(t.id, t);
      try { this.w.postMessage({ id: t.id, op: 'process', x: copy, setting }, [copy.buffer]); } catch (e) { this.pending.delete(t.id); this.fail(); this.run(t); }
    });
  },
  async run(t) {
    try { const tick = () => new Promise(r => setTimeout(r, 0)); t.resolve(await VR.pipe.processAll(t.source, t.setting, this.M, t.onProgress, tick)); } catch (e) { t.reject(e); }
  }
};

/* ---------- reading a file ---------- */
async function decodeFile(buf) {
  const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext, ctx = new AC(1, 48000, 48000);
  const ab = await new Promise((res, rej) => { const p = ctx.decodeAudioData(buf.slice(0), res, rej); if (p && p.catch) p.catch(rej); });
  const n = ab.length, ch = ab.numberOfChannels, x = new Float32Array(n);
  for (let c = 0; c < ch; c++) { const d = ab.getChannelData(c); for (let i = 0; i < n; i++) x[i] += d[i] / ch; }
  return x;
}
async function hashOf(buf, name) {
  try { const d = await crypto.subtle.digest('SHA-256', buf.byteLength > 4e6 ? buf.slice(0, 4e6) : buf), a = new Uint8Array(d); let s = ''; for (let i = 0; i < 8; i++) s += a[i].toString(16).padStart(2, '0'); return s + 'x' + buf.byteLength.toString(36); } catch (e) { return 'n' + name.length + 'x' + buf.byteLength.toString(36); }
}
async function addFiles(list) {
  for (const f of Array.from(list)) {
    try {
      setBusy(true, 0, 'Reading ' + f.name);
      const buf = await f.arrayBuffer(), id = await hashOf(buf, f.name);
      if (S.files.has(id)) { await selectFile(S.files.get(id)); continue; }
      const x = await decodeFile(buf);
      if (x.length < SR * 1.0) { toast(f.name + ' is shorter than one second.'); setBusy(false); continue; }
      if (x.length > SR * 60 * 10) { toast(f.name + ' is longer than 10 minutes: cut it first.'); setBusy(false); continue; }
      const F = { id, name: f.name, short: f.name.replace(/\.[a-z0-9]{2,5}$/i, ''), x, dur: x.length / SR, cache: new Map(), note: '' };
      S.files.set(id, F); $('open').classList.add('has-file'); $('drop-t').textContent = 'Drop another file here'; renderFiles(); await selectFile(F);
    } catch (e) { setBusy(false); toast('Could not read ' + f.name + '. Try a WAV or MP3.'); }
  }
}
function renderFiles() {
  const box = $('files'); box.textContent = '';
  for (const F of S.files.values()) box.append(h('button', { class: 'file', type: 'button', 'aria-current': S.file === F ? 'true' : 'false', onclick: () => selectFile(F) }, h('span', { title: F.name }, F.short), h('small', { class: 'mono' }, fmt(F.dur, 0))));
}

/* ---------- processing and what follows ---------- */
function setBusy(on, f, msg) {
  $('busy').hidden = !on; if (on) { $('bar').style.width = Math.round(100 * clamp(f || 0, 0, 1)) + '%'; $('busy-text').textContent = msg || 'Working…'; }
  $('play').disabled = on || !S.cur; for (const b of $('presets').children) b.disabled = on || !S.file;
}
async function selectFile(F) {
  S.file = F; renderFiles(); $('stage').hidden = false; $('note').value = F.note || ''; S.token++; await showPreset(S.preset);
}
async function showPreset(p) {
  const F = S.file; if (!F) return; const tok = ++S.token; S.preset = p; renderPresets();
  P.stopHard();
  let r = F.cache.get(p);
  if (!r) {
    setBusy(true, 0, 'Starting'); $('state').textContent = 'working…'; $('state').className = 'chip';
    try { r = await Runner.process(F.x, S.chains[p], { onProgress: (f, m) => { if (tok === S.token) setBusy(true, f, m); } }); }
    catch (e) { if (tok === S.token) { setBusy(false); $('state').textContent = 'failed'; toast('Processing failed: ' + String(e.message || e).split('\n')[0]); } return; }
    r.edits = new Float32Array(r.nF).fill(NaN); F.cache.set(p, r);
  }
  if (tok !== S.token) return;
  setBusy(false); activate(F, p, r);
}
function newBuf(x) { const b = new AudioBuffer({ length: x.length, numberOfChannels: 1, sampleRate: SR }); b.copyToChannel(x, 0); return b; }
const PB = 128;
function peaks(x) {
  const nb = Math.ceil(x.length / PB), mn = new Float32Array(nb), mx = new Float32Array(nb);
  for (let b = 0; b < nb; b++) { let lo = 1, hi = -1; const e = Math.min(x.length, (b + 1) * PB); for (let i = b * PB; i < e; i++) { const v = x[i]; if (v < lo) lo = v; if (v > hi) hi = v; } mn[b] = lo; mx[b] = hi; }
  return { mn, mx };
}
function activate(F, p, r) {
  const same = S.cur && S.cur.file === F, v0 = S.view.t0, v1 = S.view.t1, off = same ? P.pos() : 0;
  let pk = 0; for (let i = 0; i < r.y.length; i += 7) { const v = Math.abs(r.y[i]); if (v > pk) pk = v; }
  S.cur = { file: F, preset: p, r, edits: r.edits, bufA: newBuf(r.y), pkA: peaks(r.y), peak: Math.max(pk, 1e-4), bufB: null, pkB: null, ridden: null, shape: null, stats: null };
  P.set(Math.min(off, F.dur - 0.05)); if (same) { S.view.t0 = v0; S.view.t1 = v1; } else { S.view.t0 = 0; S.view.t1 = F.dur; }
  restoreFlags(true); recompute(); updateUi();
}
function updateUi() {
  const c = S.cur; if (!c) return;
  $('play').disabled = false; $('dl-rider').disabled = false; $('dl-dry').disabled = false; paintTime();
  const s = S.chains[c.preset]; $('preset-note').textContent = !s || s.tag === 'original' ? 'No chain: the file is only levelled to −23 LUFS, then the rider runs on it.' : 'Chain: ' + VR.render.describeSetting(s) + '.';
  const i = c.r.info; $('dl-note').textContent = 'Levelled to −23 LUFS first (' + (i.inGainDb >= 0 ? '+' : '') + i.inGainDb.toFixed(1) + ' dB)' + (i.limited ? ', limited by the −1 dBFS peak' : '') + (S.noSave ? '. This view cannot save files.' : '. A save is a .zip that holds a mono, 16-bit, 48 kHz WAV.');
  $('model-note').textContent = 'Fitted rider ' + MODEL_TAG + ': ' + S.M.nT + ' trees, fitted to your decisions on 75 clips.';
}
function renderPresets() {
  const box = $('presets'), names = ['No chain', 'Bold chain', 'Medium chain', 'Subtle chain']; box.textContent = '';
  S.chains.forEach((s, i) => box.append(h('button', { type: 'button', role: 'radio', 'aria-checked': S.preset === i ? 'true' : 'false', title: VR.render.describeSetting(s), onclick: () => { if (i !== S.preset) showPreset(i); } }, names[i] || ('Chain ' + i))));
}

/* the dials, the flags and the file's own dips make the curve; the curve makes the ridden audio */
let recomputeTimer = 0;
function scheduleRecompute(ms) { clearTimeout(recomputeTimer); recomputeTimer = setTimeout(recompute, ms == null ? 140 : ms); }
function recompute() {
  const c = S.cur; if (!c) return; const r = c.r, n = r.y.length;
  const sh = RD.shaped(r.depth, S.k, S.thr);
  if (S.useFlags) for (let i = 0; i < sh.length; i++) { const e = c.edits[i]; if (e === e) sh[i] = e; }
  c.shape = sh;
  const g = RD.gainSamples(RD.gainGrid(sh, n), n), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = r.y[i] * g[i];
  c.ridden = out; c.pkB = peaks(out);
  c.bufB = newBuf(out);
  let on = 0, deep = 0, segs = 0, prev = false; for (let i = 0; i < sh.length; i++) { const d = sh[i] > 0; if (d) { on++; if (sh[i] > deep) deep = sh[i]; } if (d && !prev) segs++; prev = d; }
  c.stats = { share: on / sh.length, deep, segs };
  $('stats').innerHTML = '';
  $('stats').append(h('div', null, segs + ' dips, ' + (100 * c.stats.share).toFixed(1) + '% of the time'), h('div', null, 'deepest ' + deep.toFixed(1) + ' dB'), h('div', null, 'file ' + fmt(c.file.dur) + ', ' + r.info.windows + ' window' + (r.info.windows === 1 ? '' : 's')));
  $('state').textContent = 'ready: ' + segs + ' dips'; $('state').className = 'chip ok';
  P.refreshB(); draw();
}

/* ---------- playing: both versions run in step, a switch only moves the gains ---------- */
const Aud = { ctx: null, get() { if (!this.ctx) { const AC = window.AudioContext || window.webkitAudioContext; try { this.ctx = new AC({ sampleRate: SR }); } catch (e) { this.ctx = new AC(); } } return this.ctx; } };
const P = {
  playing: false, off: 0, t0c: 0, a: null, b: null, loop: null, raf: 0,
  set(t) { this.stopHard(); this.off = t; },
  pos() {
    if (!this.playing) return this.off; const c = Aud.ctx; let p = this.off + Math.max(0, c.currentTime - this.t0c);
    if (this.loop) { const a = this.loop[0], L = this.loop[1] - a; p = a + ((p - a) % L + L) % L; }
    return Math.min(p, S.cur ? S.cur.bufA.duration : p);
  },
  mk(buf, gain, at, when) {
    const ctx = Aud.ctx, s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = buf; g.gain.value = gain; s.connect(g); g.connect(ctx.destination);
    if (this.loop) { s.loop = true; s.loopStart = this.loop[0]; s.loopEnd = this.loop[1]; }
    s.start(when, at); return { s, g };
  },
  start(at) {
    const c = S.cur; if (!c) return; const ctx = Aud.get(); if (ctx.state === 'suspended') ctx.resume();
    this.killSources(); const dur = c.bufA.duration;
    this.loop = S.loopView ? [clamp(S.view.t0, 0, dur - 0.1), clamp(S.view.t1, 0.1, dur)] : null;
    if (this.loop && this.loop[1] - this.loop[0] < 0.1) this.loop = null;
    at = clamp(at, 0, dur - 0.02); if (this.loop && (at < this.loop[0] || at >= this.loop[1])) at = this.loop[0];
    const when = ctx.currentTime + 0.04;
    this.a = this.mk(c.bufA, S.which === 'A' ? 1 : 0, at, when); this.b = this.mk(c.bufB, S.which === 'B' ? 1 : 0, at, when);
    this.a.s.onended = () => { if (this.playing && !this.loop && this.a && this.a.s) { this.playing = false; this.off = 0; this.killSources(); paintPlay(); draw(); } };
    this.off = at; this.t0c = when; this.playing = true; paintPlay(); this.tick();
  },
  killSources() { for (const n of [this.a, this.b]) if (n) { n.s.onended = null; try { n.s.stop(); } catch (e) { /* stopped */ } try { n.s.disconnect(); n.g.disconnect(); } catch (e) { /* ok */ } } this.a = this.b = null; },
  stop() { if (!this.playing) return; this.off = this.pos(); this.playing = false; cancelAnimationFrame(this.raf); this.killSources(); paintPlay(); draw(); },
  stopHard() { this.playing = false; cancelAnimationFrame(this.raf); this.killSources(); paintPlay(); },
  toggle() { if (this.playing) this.stop(); else this.start(this.off); },
  seek(t) { t = clamp(t, 0, S.cur ? S.cur.bufA.duration - 0.02 : 0); if (this.playing) this.start(t); else { this.off = t; paintTime(); draw(); } },
  select(w) {
    S.which = w; $('ver-a').setAttribute('aria-checked', w === 'A'); $('ver-b').setAttribute('aria-checked', w === 'B');
    if (this.playing) { const t = Aud.ctx.currentTime; for (const [n, on] of [[this.a, w === 'A'], [this.b, w === 'B']]) if (n) { n.g.gain.cancelScheduledValues(t); n.g.gain.setTargetAtTime(on ? 1 : 0, t, 0.004); } }
  },
  refreshB() {                                     // the ridden audio changed while playing: bring the new one in under the old, no gap
    if (!this.playing || !S.cur) return; const ctx = Aud.ctx, when = ctx.currentTime + 0.04, lead = when - ctx.currentTime; let at = this.pos() + lead;
    if (this.loop) { const a = this.loop[0], L = this.loop[1] - a; at = a + ((at - a) % L + L) % L; }
    at = Math.min(at, S.cur.bufA.duration - 0.02); const old = this.b, nb = this.mk(S.cur.bufB, 0, at, when), on = S.which === 'B';
    nb.g.gain.setValueAtTime(0, when); nb.g.gain.linearRampToValueAtTime(on ? 1 : 0, when + 0.012);
    if (old) { old.g.gain.cancelScheduledValues(when); old.g.gain.setValueAtTime(on ? 1 : 0, when); old.g.gain.linearRampToValueAtTime(0, when + 0.012); old.s.onended = null; try { old.s.stop(when + 0.03); } catch (e) { /* ok */ } }
    this.b = nb;
  },
  tick() {
    if (!this.playing) return; paintTime();
    const t = this.pos(), V = S.view, span = V.t1 - V.t0;
    if (!this.loop && (t > V.t1 - 0.04 * span || t < V.t0)) { const nt0 = clamp(t - 0.08 * span, 0, Math.max(0, S.cur.bufA.duration - span)); V.t0 = nt0; V.t1 = nt0 + span; }
    draw(); this.raf = requestAnimationFrame(() => this.tick());
  }
};
function paintPlay() { $('play').textContent = P.playing ? 'Pause' : 'Play'; }
function paintTime() { const d = S.cur ? S.cur.bufA.duration : 0; $('time').textContent = fmt(P.pos()) + ' / ' + fmt(d); }

/* ---------- the stage ---------- */
let COL = null;
function colors() { const cs = getComputedStyle(document.documentElement), g = n => cs.getPropertyValue(n).trim(); COL = { dry: g('--wave-dry'), rid: g('--wave-rid'), dip: g('--dip'), flag: g('--flag'), grid: g('--grid'), bg: g('--cv-bg'), ink: g('--ink'), muted: g('--muted'), line: g('--line') }; }
const colBuf = { a: new Float32Array(0), b: new Float32Array(0) };
function cols(x, pk, i0, i1, W, out) {
  const spp = (i1 - i0) / W, n = x.length;
  for (let px = 0; px < W; px++) {
    const a = Math.floor(i0 + px * spp), b = Math.max(a + 1, Math.floor(i0 + (px + 1) * spp)); let lo = 1, hi = -1;
    if (spp <= 4 * PB) { const e = Math.min(n, b); for (let i = Math.max(0, a); i < e; i++) { const v = x[i]; if (v < lo) lo = v; if (v > hi) hi = v; } }
    else { const ba = Math.max(0, Math.floor(a / PB)), bb = Math.min(pk.mn.length, Math.ceil(b / PB)); for (let q = ba; q < bb; q++) { if (pk.mn[q] < lo) lo = pk.mn[q]; if (pk.mx[q] > hi) hi = pk.mx[q]; } }
    if (lo > hi) { lo = 0; hi = 0; } out[2 * px] = lo; out[2 * px + 1] = hi;
  }
}
const LAYOUT = { waveH: 140, laneTop: 148, laneH: 100, axisTop: 262 };
function draw() {
  const cv = $('cv'), c = S.cur; if (!cv || !c || $('stage').hidden) return; if (!COL) colors();
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.max(200, cv.clientWidth), H = 280;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = COL.bg; g.fillRect(0, 0, W, H);
  const V = S.view, span = V.t1 - V.t0, i0 = V.t0 * SR, i1 = V.t1 * SR, T = t => (t - V.t0) / span * W;
  // time grid
  const steps = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]; let step = steps[steps.length - 1]; for (const s of steps) if (s / span * W >= 80) { step = s; break; }
  g.font = '10.5px "JetBrains Mono", monospace'; g.textBaseline = 'top'; g.lineWidth = 1;
  for (let t = Math.ceil(V.t0 / step) * step; t <= V.t1 + 1e-9; t += step) { const x = Math.round(T(t)) + 0.5; g.strokeStyle = COL.grid; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, LAYOUT.axisTop); g.stroke(); g.fillStyle = COL.muted; g.fillText(fmt(t, step < 1 ? 2 : 0), x + 3, LAYOUT.axisTop + 4); }
  // waveforms: before the rider (grey) under with the rider (accent)
  const mid = LAYOUT.waveH / 2, amp = mid * 0.92 / c.peak;
  if (colBuf.a.length < 2 * W) { colBuf.a = new Float32Array(2 * W); colBuf.b = new Float32Array(2 * W); }
  cols(c.r.y, c.pkA, i0, i1, W, colBuf.a); cols(c.ridden, c.pkB, i0, i1, W, colBuf.b);
  g.fillStyle = COL.dry; for (let px = 0; px < W; px++) { const lo = colBuf.a[2 * px], hi = colBuf.a[2 * px + 1]; g.fillRect(px, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp)); }
  g.fillStyle = COL.rid; for (let px = 0; px < W; px++) { const lo = colBuf.b[2 * px], hi = colBuf.b[2 * px + 1]; g.fillRect(px, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp)); }
  g.strokeStyle = COL.line; g.beginPath(); g.moveTo(0, LAYOUT.waveH + 0.5); g.lineTo(W, LAYOUT.waveH + 0.5); g.stroke();
  // dip lane: depth in dB downward from the top line, 20 dB full height
  const sh = c.shape, f0 = V.t0 / DT, f1 = V.t1 / DT, fpp = (f1 - f0) / W; g.fillStyle = COL.dip;
  for (let px = 0; px < W; px++) { const a = Math.max(0, Math.floor(f0 + px * fpp)), b = Math.min(sh.length, Math.max(a + 1, Math.ceil(f0 + (px + 1) * fpp))); let d = 0; for (let i = a; i < b; i++) if (sh[i] > d) d = sh[i]; if (d > 0) g.fillRect(px, LAYOUT.laneTop, 1, Math.max(1, Math.min(1, d / 20) * LAYOUT.laneH)); }
  g.strokeStyle = COL.grid; g.fillStyle = COL.muted; for (const db of [5, 10, 15, 20]) { const y = Math.round(LAYOUT.laneTop + db / 20 * LAYOUT.laneH) + 0.5; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); g.fillText('−' + db + ' dB', 4, y - 11); }
  // flags
  g.strokeStyle = COL.flag; g.fillStyle = COL.flag; g.lineWidth = 2;
  for (const f of activeFlags()) { const x = Math.round(T(f.t)) + 0.5; if (x < -2 || x > W + 2) continue; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, LAYOUT.axisTop); g.stroke(); g.fillText(({ remove: 'X', shallower: 'S', deeper: 'D', add: 'M' })[f.kind] || '?', x + 3, 2); }
  g.lineWidth = 1;
  // hover and playhead
  if (S.hover != null) { const x = Math.round(T(S.hover)) + 0.5; g.strokeStyle = COL.muted; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, LAYOUT.axisTop); g.stroke(); g.setLineDash([]); }
  const pt = P.pos(); if (pt >= V.t0 && pt <= V.t1) { const x = Math.round(T(pt)) + 0.5; g.strokeStyle = COL.ink; g.lineWidth = 2; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, LAYOUT.axisTop); g.stroke(); g.lineWidth = 1; }
}
function setView(t0, t1) {
  const d = S.cur ? S.cur.bufA.duration : 10; let span = clamp(t1 - t0, 0.25, d); t0 = clamp(t0, 0, d - span); S.view.t0 = t0; S.view.t1 = t0 + span; draw();
  if (P.playing && S.loopView) { clearTimeout(S.loopTimer); S.loopTimer = setTimeout(() => P.start(P.pos()), 160); }
}
function wireStage() {
  const cv = $('cv'), tip = $('tip'); let drag = null;
  const tAt = e => { const r = cv.getBoundingClientRect(); return S.view.t0 + (e.clientX - r.left) / r.width * (S.view.t1 - S.view.t0); };
  cv.addEventListener('pointerdown', e => { if (!S.cur) return; cv.setPointerCapture(e.pointerId); drag = { x: e.clientX, t0: S.view.t0, t1: S.view.t1, moved: false }; });
  cv.addEventListener('pointermove', e => {
    if (!S.cur) return; const r = cv.getBoundingClientRect();
    if (drag) { const dx = e.clientX - drag.x; if (Math.abs(dx) > 4) drag.moved = true; if (drag.moved) { const dt = -dx / r.width * (drag.t1 - drag.t0); setView(drag.t0 + dt, drag.t1 + dt); } }
    S.hover = tAt(e); const f = Math.round(S.hover / DT), d = S.cur.shape[clamp(f, 0, S.cur.shape.length - 1)] || 0;
    tip.hidden = false; tip.textContent = fmt(S.hover, 2) + (d > 0 ? '  dip −' + d.toFixed(1) + ' dB' : '  no dip'); tip.style.left = clamp(e.clientX - r.left + 12, 0, r.width - 150) + 'px'; tip.style.top = (e.clientY - r.top - 28 < 0 ? e.clientY - r.top + 14 : e.clientY - r.top - 28) + 'px';
    if (!P.playing) draw();
  });
  cv.addEventListener('pointerleave', () => { S.hover = null; tip.hidden = true; if (!P.playing) draw(); });
  cv.addEventListener('pointerup', e => { if (drag && !drag.moved && S.cur) P.seek(tAt(e)); drag = null; });
  cv.addEventListener('dblclick', () => { if (S.cur) setView(0, S.cur.bufA.duration); });
  cv.addEventListener('wheel', e => {
    if (!S.cur) return; e.preventDefault(); const t = tAt(e), f = Math.exp(e.deltaY * 0.0015), V = S.view, span = clamp((V.t1 - V.t0) * f, 0.25, S.cur.bufA.duration);
    const u = (t - V.t0) / (V.t1 - V.t0); setView(t - u * span, t - u * span + span);
  }, { passive: false });
  window.addEventListener('resize', () => { draw(); });
  if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { colors(); draw(); });
}

/* ---------- flags ---------- */
const KINDS = { remove: 'dip removed', shallower: 'made shallower', deeper: 'made deeper', add: 'dip added' };
function activeFlags() { const c = S.cur; if (!c) return []; const out = []; for (const f of S.flagDocs.values()) if (!f.deleted && f.fileId === c.file.id && f.preset === c.preset) out.push(f); return out.sort((a, b) => a.t - b.t); }
function segAround(sh, f, maxd) {
  let s = -1; if (sh[f] > 0) s = f; else for (let d = 1; d <= maxd && s < 0; d++) { if (f - d >= 0 && sh[f - d] > 0) s = f - d; else if (f + d < sh.length && sh[f + d] > 0) s = f + d; }
  if (s < 0) return null; let a = s, b = s; while (a > 0 && sh[a - 1] > 0) a--; while (b < sh.length - 1 && sh[b + 1] > 0) b++; return [a, b];
}
function flagAt(kind) {
  const c = S.cur; if (!c) return; const t = P.pos(), f = clamp(Math.round(t / DT), 0, c.shape.length - 1), sh = c.shape;
  let fa, fb, tgt = [];
  if (kind === 'add') {
    if (sh[f] >= 6) { toast('There is already a dip of ' + sh[f].toFixed(1) + ' dB here. Use "Deeper" instead.'); return; }
    fa = Math.max(0, f - 8); fb = Math.min(sh.length - 1, f + 8);
    for (let i = fa; i <= fb; i++) { const w = 0.5 + 0.5 * Math.cos(Math.PI * (i - f) / 9); tgt.push(Math.max(sh[i], 6 * w)); }
  } else {
    const sg = segAround(sh, f, 30); if (!sg) { toast('No dip within 0.15 s of the playhead. Use "Dip missing here" to add one.'); return; }
    [fa, fb] = sg; if (fb - fa > 239) fb = fa + 239;
    for (let i = fa; i <= fb; i++) { const d = sh[i]; tgt.push(kind === 'remove' ? 0 : kind === 'deeper' ? Math.min(30, d + 3) : (d - 3 < 1 ? 0 : d - 3)); }
  }
  const nf = fb - fa + 1, NFe = S.M.nFeat, rows = new Array(nf * NFe), pred = new Array(nf);
  for (let i = 0; i < nf; i++) { pred[i] = Math.round(sh[fa + i] * 10) / 10; for (let j = 0; j < NFe; j++) rows[i * NFe + j] = Math.round(c.r.F[(fa + i) * NFe + j] * 100) / 100; tgt[i] = Math.round(tgt[i] * 10) / 10; }
  const id = c.file.id + '_p' + c.preset + '_' + kind + '_' + Math.round(t * 1000);
  const doc = { id, fileId: c.file.id, fileName: c.file.name, dur: Math.round(c.file.dur * 100) / 100, preset: c.preset, kind, t: Math.round(t * 1000) / 1000, fa, k: S.k, thr: S.thr, pred, tgt, F: rows, at: Date.now(), deleted: false };
  S.flagDocs.set(id, doc); rebuildEdits(); queue('rd_flags/' + id, docPayload(doc)); lsSave(); renderFlags(); recompute();
  toast(({ remove: 'Dip removed', shallower: 'Dip made 3 dB shallower', deeper: 'Dip made 3 dB deeper', add: 'Dip added (6 dB)' })[kind] + ' at ' + fmt(t, 2));
}
function rebuildEdits() {
  const c = S.cur; if (!c) return; c.edits.fill(NaN);
  for (const f of activeFlags().sort((a, b) => a.at - b.at)) for (let i = 0; i < f.tgt.length; i++) if (f.fa + i < c.edits.length) c.edits[f.fa + i] = f.tgt[i];
}
function restoreFlags(quiet) {
  const c = S.cur; if (!c) return;
  const have = new Set(Array.from(S.flagDocs.values()).map(f => f.id));
  for (const f of (S.flagsLocal.flags || [])) if (!have.has(f.id) && f.fileId === c.file.id && f.preset === c.preset) S.flagDocs.set(f.id, Object.assign({ deleted: false, pred: [], F: null }, f));
  rebuildEdits(); renderFlags(); if (!quiet) recompute();
}
function renderFlags() {
  const box = $('flags'); box.textContent = ''; const fl = activeFlags();
  if (!fl.length) { box.append(h('div', { class: 'hint small' }, 'No flags yet. Press X, S, D or M while the file plays, or use the buttons above.')); return; }
  for (const f of fl) {
    const mx = Math.max(...f.pred, 0), mt = Math.max(...f.tgt, 0);
    box.append(h('div', { class: 'flag' }, h('span', { class: 't', onclick: () => { P.seek(f.t); const sp = S.view.t1 - S.view.t0; if (f.t < S.view.t0 || f.t > S.view.t1) setView(f.t - sp / 2, f.t + sp / 2); } }, fmt(f.t, 2)), h('span', { class: 'k' }, KINDS[f.kind] || f.kind), h('span', { class: 'd' }, mx.toFixed(1) + ' dB → ' + mt.toFixed(1) + ' dB'),
      h('button', { type: 'button', title: 'Take this flag back', 'aria-label': 'Delete flag', onclick: () => { f.deleted = true; f.at = Date.now(); queue('rd_flags/' + f.id, docPayload(f)); lsSave(); rebuildEdits(); renderFlags(); recompute(); } }, '×')));
  }
}

/* ---------- saving audio ---------- */
/* The viewer only saves a short list of file types and .wav is not on it, so the WAV goes out inside a .zip (stored, not compressed). */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(parts) { let c = 0xFFFFFFFF; for (const p of parts) { const u = new Uint8Array(p); for (let i = 0; i < u.length; i++) c = CRC_T[(c ^ u[i]) & 255] ^ (c >>> 8); } return (c ^ 0xFFFFFFFF) >>> 0; }
function zipOneFile(name, parts) {
  let size = 0; for (const p of parts) size += p.byteLength;
  const crc = crc32(parts), nm = new TextEncoder().encode(name), d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const common = v => { v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true); v.setUint16(10, time, true); v.setUint16(12, date, true); v.setUint32(14, crc, true); v.setUint32(18, size, true); v.setUint32(22, size, true); v.setUint16(26, nm.length, true); v.setUint16(28, 0, true); };
  const lh = new DataView(new ArrayBuffer(30 + nm.length)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); common(lh); new Uint8Array(lh.buffer).set(nm, 30);
  const cdc = new DataView(new ArrayBuffer(46 + nm.length)); // central header: fields sit 2 bytes later than in the local one
  cdc.setUint32(0, 0x02014b50, true); cdc.setUint16(4, 20, true); cdc.setUint16(6, 20, true); cdc.setUint16(8, 0x0800, true); cdc.setUint16(10, 0, true); cdc.setUint16(12, time, true); cdc.setUint16(14, date, true);
  cdc.setUint32(16, crc, true); cdc.setUint32(20, size, true); cdc.setUint32(24, size, true); cdc.setUint16(28, nm.length, true); cdc.setUint16(30, 0, true); cdc.setUint16(32, 0, true); cdc.setUint16(34, 0, true); cdc.setUint16(36, 0, true); cdc.setUint32(38, 0, true); cdc.setUint32(42, 0, true);
  new Uint8Array(cdc.buffer).set(nm, 46);
  const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, 1, true); end.setUint16(10, 1, true); end.setUint32(12, cdc.byteLength, true); end.setUint32(16, lh.byteLength + size, true);
  return new Blob([lh.buffer, ...parts, cdc.buffer, end.buffer], { type: 'application/zip' });
}
function hideSave() { S.noSave = true; for (const id of ['dl-rider', 'dl-dry']) $(id).hidden = true; if (S.cur) updateUi(); }
async function saveWav(x, base) {
  const wav = C.wavBlobParts([x], SR, 16), blob = zipOneFile(base + '.wav', wav), name = base + '.zip';
  const cl = window.claude; let dl = null;
  if (cl && cl.use) { try { dl = await cl.use('downloads'); } catch (e) { dl = null; } if (!dl) { hideSave(); toast('This view cannot save files.'); return; } }
  if (!dl) { try { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); } catch (e) { toast('Saving files is not available here.'); } return; }
  try { await dl.save({ filename: name, data: blob }); toast('Saved ' + name); }
  catch (e) { const code = e && e.code; if (code === 'declined') return; toast(code === 'rate_limited' ? 'One save at a time: finish the open prompt, then try again.' : code === 'host_unavailable' ? 'This app cannot save files: open the page in a browser.' : 'The file could not be saved (' + (code || 'error') + ').'); }
}

/* ---------- wiring ---------- */
function wire() {
  $('pick').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', e => { if (e.target.files && e.target.files.length) addFiles(e.target.files); e.target.value = ''; });
  const drop = $('drop');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
  $('play').addEventListener('click', () => P.toggle());
  $('ver-a').addEventListener('click', () => P.select('A')); $('ver-b').addEventListener('click', () => P.select('B'));
  $('loop').addEventListener('change', e => { S.loopView = e.target.checked; if (P.playing) P.start(P.pos()); });
  $('fit').addEventListener('click', () => { if (S.cur) setView(0, S.cur.bufA.duration); });
  const dial = (id, set, label) => $(id).addEventListener('input', e => { set(+e.target.value); $(id + '-val').textContent = label(+e.target.value); scheduleRecompute(); });
  dial('k', v => { S.k = v / 100; }, v => v + '%'); dial('thr', v => { S.thr = v; }, v => v.toFixed(1) + ' dB');
  $('use-flags').addEventListener('change', e => { S.useFlags = e.target.checked; recompute(); });
  for (const b of document.querySelectorAll('[data-flag]')) b.addEventListener('click', () => flagAt(b.getAttribute('data-flag')));
  $('dl-rider').addEventListener('click', () => { if (S.cur) saveWav(S.cur.ridden, S.cur.file.short + '-rider'); });
  $('dl-dry').addEventListener('click', () => { if (S.cur) saveWav(S.cur.r.y, S.cur.file.short + '-before-rider'); });
  $('note').addEventListener('input', e => { const F = S.file; if (!F) return; F.note = e.target.value; clearTimeout(S.noteTimer); S.noteTimer = setTimeout(() => queue('rd_notes/' + F.id, { v: 1, fileId: F.id, fileName: F.name, text: F.note, at: Date.now() }), 900); });
  document.addEventListener('keydown', e => {
    const tg = e.target && e.target.tagName; if (tg === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox' || tg === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!S.cur || !$('busy').hidden) return; const k = e.key.toLowerCase();
    if (e.key === ' ' && tg !== 'BUTTON') { e.preventDefault(); P.toggle(); }
    else if (k === '1') P.select('A'); else if (k === '2') P.select('B');
    else if (k === 'x') flagAt('remove'); else if (k === 's') flagAt('shallower'); else if (k === 'd') flagAt('deeper'); else if (k === 'm') flagAt('add');
    else if (k === 'l') { $('loop').checked = !$('loop').checked; $('loop').dispatchEvent(new Event('change')); }
    else if (k === 'f') setView(0, S.cur.bufA.duration);
    else if (e.key === 'ArrowLeft' && tg !== 'INPUT') { e.preventDefault(); P.seek(P.pos() - (e.shiftKey ? 5 : 1)); } else if (e.key === 'ArrowRight' && tg !== 'INPUT') { e.preventDefault(); P.seek(P.pos() + (e.shiftKey ? 5 : 1)); }
  });
  wireStage();
}
/* a new version of the page reloads it: the dials come back (the audio itself cannot) */
function setDials() {
  $('k').value = Math.round(S.k * 100); $('k-val').textContent = Math.round(S.k * 100) + '%';
  $('thr').value = S.thr; $('thr-val').textContent = S.thr.toFixed(1) + ' dB';
  $('use-flags').checked = S.useFlags;
}
function applyHot(d) {
  if (!d || d.v !== 1) return;
  if (typeof d.k === 'number' && d.k >= 40 && d.k <= 160) S.k = d.k / 100;
  if (typeof d.thr === 'number' && d.thr >= 0.5 && d.thr <= 8) S.thr = d.thr;
  if (typeof d.uf === 'boolean') S.useFlags = d.uf;
  if (Number.isInteger(d.ps) && d.ps >= 0 && d.ps < 4 && !S.cur) S.preset = d.ps;
  setDials(); if (S.chains) renderPresets();
}
async function init() {
  S.flagsLocal = lsLoad();
  wire();
  const hot = window.claude && window.claude.hot;
  if (hot) { try { if (hot.snapshot) hot.snapshot(() => ({ v: 1, k: Math.round(S.k * 100), thr: S.thr, uf: S.useFlags, ps: S.preset })); if (hot.ready) hot.ready(applyHot); else applyHot(hot.data); } catch (e) { /* the page works without it */ } }
  try {
    const [m, c] = await Promise.all([fetch('model.json').then(r => { if (!r.ok) throw new Error('model ' + r.status); return r.json(); }), fetch('chains.json').then(r => { if (!r.ok) throw new Error('chains ' + r.status); return r.json(); })]);
    S.chains = c; S.modelJson = m; S.M = RD.loadModel(m); Runner.init(m); renderPresets();
    $('model-note').textContent = 'Fitted rider ' + MODEL_TAG + ' loaded (' + S.M.nT + ' trees). Open a file to start.';
  } catch (e) { $('model-note').textContent = 'The fitted rider could not be loaded (' + String(e.message || e) + '). Reload the page.'; $('pick').disabled = true; return; }
  const cl = window.claude;
  if (cl && cl.use) { cl.use('downloads').then(d => { if (!d) hideSave(); }).catch(() => hideSave()); }
  if (cl && cl.use) { cl.use('db').then(ns => { if (ns) onDb(ns); else setSave('local'); }).catch(() => setSave('local')); } else setSave('local');
}
window.__rd = { S, P, Runner, recompute, flagAt, addFiles, showPreset, draw, setView, state: () => S.cur && ({ n: S.cur.r.y.length, nF: S.cur.r.nF, depth: S.cur.r.depth, shape: S.cur.shape, ridden: S.cur.ridden, y: S.cur.r.y, info: S.cur.r.info, stats: S.cur.stats, preset: S.cur.preset }) };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
```

## File: rider-core.js

```javascript
/* rider-core.js: the fitted Smart-Rider.
   engine frames (vr3-engine.js, 5 ms hop) -> 67 features per frame -> tree ensemble (fitted to the reviewer's own gain decisions) -> dip depth per frame -> gain curve.
   The feature maths is a line-by-line port of the Python it was fitted with (framefeat.py); parity.js checks both give the same dips.
   No DOM: runs in the page, in a worker and in node. Needs vr-core.js and vr3-engine.js loaded first. */
(function (root) {
'use strict';
const VR = root.VR = root.VR || {};
const C = VR.core, E = VR.eng3;
const SR = 48000, HOP = 240, DT = HOP / SR, NG = 9;
const EDGES = [0, 250, 500, 1000, 2000, 3150, 5000, 8000, 12500, 1e9];
const W150 = 61, W400 = 161;                       // +-150 ms and +-400 ms in 5 ms frames
const dbp = p => 10 * Math.log10(p + 1e-14);

let GRP = null, AW = null, SHW = null, SHG = null, SHS2 = 1;
function init() {
  if (GRP) return;
  GRP = new Int32Array(E.NB);                      // which of the nine band groups each of the 25 third-octave bands belongs to
  for (let b = 0; b < E.NB; b++) { let k = 0; for (let i = 1; i < EDGES.length - 1; i++) if (E.CENTERS[b] >= EDGES[i]) k++; GRP[b] = k; }
  AW = new Float64Array(E.NB); for (let b = 0; b < E.NB; b++) AW[b] = Math.pow(10, E.A_DB[b] / 10);
  SHW = new Float64Array(480); SHS2 = 0;           // symmetric Hann, as numpy.hanning(480)
  for (let n = 0; n < 480; n++) { SHW[n] = 0.5 - 0.5 * Math.cos(2 * Math.PI * n / 479); SHS2 += SHW[n] * SHW[n]; }
  SHG = new Int32Array(257);                       // group of each bin of the 512-point short FFT
  for (let k = 0; k <= 256; k++) { const f = k * SR / 512; let g = 0; for (let i = 0; i < NG; i++) if (f >= EDGES[i] && f < EDGES[i + 1]) g = i; SHG[k] = g; }
}

/* ---------- small filters on a column, edge value repeated (scipy mode 'nearest') ---------- */
function rankFilter(a, w, rank) {                  // the rank-th smallest (0-based) of every window of w values
  const n = a.length, h = w >> 1, out = new Float64Array(n), win = new Float64Array(w);
  const val = j => a[j < 0 ? 0 : j >= n ? n - 1 : j];
  for (let k = 0; k < w; k++) win[k] = val(k - h);
  win.sort(); out[0] = win[rank];
  for (let i = 1; i < n; i++) {
    const o = val(i - 1 - h), v = val(i + h);
    if (o !== v) {
      let lo = 0, hi = w - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (win[m] < o) lo = m + 1; else hi = m; }
      win.copyWithin(lo, lo + 1, w);               // drop the outgoing value, then put the incoming one in its place
      let a0 = 0, b0 = w - 1; while (a0 < b0) { const m = (a0 + b0) >> 1; if (win[m] < v) a0 = m + 1; else b0 = m; }
      win.copyWithin(a0 + 1, a0, w - 1); win[a0] = v;
    }
    out[i] = win[rank];
  }
  return out;
}
const medFilter = (a, w) => rankFilter(a, w, w >> 1);
const pct10 = (a, w) => rankFilter(a, w, Math.floor(w * 10 / 100));
function movingMean(a, w) {                        // uniform_filter1d, window centred, edges repeated
  const n = a.length, h = w >> 1, out = new Float64Array(n), cs = new Float64Array(n + 2 * h + 1);
  for (let i = 0; i < n + 2 * h; i++) { const j = i - h; cs[i + 1] = cs[i] + a[j < 0 ? 0 : j >= n ? n - 1 : j]; }
  for (let i = 0; i < n; i++) out[i] = (cs[i + w] - cs[i]) / w;
  return out;
}
function medianOf(v) { const s = Float64Array.from(v).sort(); const n = s.length; return n % 2 ? s[n >> 1] : 0.5 * (s[n / 2 - 1] + s[n / 2]); }
function pctLin(v, p) { const s = Float64Array.from(v).sort(), i = p * (s.length - 1), a = Math.floor(i), b = Math.ceil(i); return s[a] + (s[b] - s[a]) * (i - a); }

/* the 10 ms short-window band powers (HF detail the 43 ms engine window smears): frame t is centred on sample t*240 */
function shortBands(x, nF) {
  init(); const out = new Float64Array(nF * NG), plan = C.fftPlan(512), re = plan.re, im = plan.im, n = x.length;
  for (let t = 0; t < nF; t++) {
    const base = t * HOP - 240;
    for (let i = 0; i < 480; i++) { const j = base + i; re[i] = j >= 0 && j < n ? x[j] * SHW[i] : 0; im[i] = 0; }
    for (let i = 480; i < 512; i++) { re[i] = 0; im[i] = 0; }
    C.fft(re, im, plan);
    for (let k = 0; k <= 256; k++) out[t * NG + SHG[k]] += (re[k] * re[k] + im[k] * im[k]) / SHS2;
  }
  return out;
}

/* the 67 features of every frame; x = the signal the engine analysed, an = engine.analyze(x), tr = engine.tracks(an, 1) */
function features(x, an, tr) {
  init();
  const nF = an.nF, NB = E.NB, Nb = an.Nb, Tb = an.Tb;
  const Nn = [], Tt = [], Tot = [], Sh = [];
  for (let g = 0; g < NG; g++) { Nn.push(new Float64Array(nF)); Tt.push(new Float64Array(nF)); Tot.push(new Float64Array(nF)); Sh.push(new Float64Array(nF)); }
  const sn = new Float64Array(NG), st = new Float64Array(NG), Lna = new Float64Array(nF), Lxa = new Float64Array(nF), vo = new Float64Array(nF);
  const SB = shortBands(x, nF);
  let nV = 0;
  for (let t = 0; t < nF; t++) {
    sn.fill(0); st.fill(0); let pn = 0, px = 0; const o = t * NB;
    for (let b = 0; b < NB; b++) { const n_ = Nb[o + b], t_ = Tb[o + b]; sn[GRP[b]] += n_; st[GRP[b]] += t_; pn += n_ * AW[b]; px += (n_ + t_) * AW[b]; }
    for (let g = 0; g < NG; g++) { Nn[g][t] = dbp(sn[g]); Tt[g][t] = dbp(st[g]); Tot[g][t] = dbp(sn[g] + st[g]); Sh[g][t] = dbp(SB[t * NG + g]); }
    Lna[t] = dbp(pn); Lxa[t] = dbp(px); vo[t] = an.f0[t] > 0 ? 1 : 0; nV += vo[t];
  }
  const den = movingMean(vo, W400), cols = [], names = [];
  const add = (name, arr) => { cols.push(Float32Array.from(arr)); names.push(name); };      // held as float32, as the fit's table was
  for (let g = 0; g < NG; g++) {
    const baseN = medFilter(Nn[g], W150), floorT = pct10(Tot[g], W400);
    const tv = new Float64Array(nF); for (let t = 0; t < nF; t++) tv[t] = Tot[g][t] * vo[t];
    const num = movingMean(tv, W400);
    let fb; if (nV > 10) { const v = []; for (let t = 0; t < nF; t++) if (vo[t]) v.push(Tot[g][t]); fb = medianOf(v); } else fb = medianOf(Tot[g]);
    const dN = new Float64Array(nF), nfl = new Float64Array(nF), nvo = new Float64Array(nF);
    for (let t = 0; t < nF; t++) { const vref = den[t] > 0.05 ? num[t] / Math.max(den[t], 1e-6) : fb; dN[t] = Nn[g][t] - baseN[t]; nfl[t] = Nn[g][t] - floorT[t]; nvo[t] = Nn[g][t] - vref; }
    add('Nn' + g, Nn[g]); add('Tt' + g, Tt[g]); add('dNn' + g, dN); add('Nfl' + g, nfl); add('Nvo' + g, nvo);
    if (g >= 4) {
      const baseS = medFilter(Sh[g], W150), dS = new Float64Array(nF); for (let t = 0; t < nF; t++) dS[t] = Sh[g][t] - baseS[t];
      add('dSh' + g, dS); add('Sh' + g, Sh[g]);
    }
  }
  const lv = new Float64Array(nF); for (let t = 0; t < nF; t++) lv[t] = Lxa[t] * vo[t];
  const numA = movingMean(lv, W400), medLxa = medianOf(Lxa), vrefA = new Float64Array(nF);
  for (let t = 0; t < nF; t++) vrefA[t] = den[t] > 0.05 ? numA[t] / Math.max(den[t], 1e-6) : medLxa;
  const bn = medFilter(Lna, W150), bx = medFilter(Lxa, W150), floorA = pct10(Lxa, W400);
  let ref95; if (nV >= 20) { const v = []; for (let t = 0; t < nF; t++) if (vo[t]) v.push(Lxa[t]); ref95 = pctLin(v, 0.95); } else ref95 = pctLin(Lxa, 0.95);
  const rho = Float64Array.from(an.rho), r = Float64Array.from(tr.r);
  const lnr = new Float64Array(nF), lxr = new Float64Array(nF), lnd = new Float64Array(nF), lxd = new Float64Array(nF), lrf = new Float64Array(nF);
  for (let t = 0; t < nF; t++) { lnr[t] = Lna[t] - vrefA[t]; lxr[t] = Lxa[t] - vrefA[t]; lnd[t] = Lna[t] - bn[t]; lxd[t] = Lxa[t] - bx[t]; lrf[t] = Lna[t] - ref95; }
  add('voiced', vo); add('rho', rho); add('r', r); add('Lna', Lna); add('Lxa', Lxa); add('Lna_rel', lnr); add('Lxa_rel', lxr);
  add('Lna_d150', lnd); add('Lxa_d150', lxd); add('vref_a', vrefA); add('floor_a', floorA); add('Lna_rel_file', lrf);
  return { names, cols, nF };
}

/* ---------- the fitted trees ---------- */
function loadModel(j) {
  const M = { names: j.names, nFeat: j.names.length, base: j.base, nT: j.root.length, version: j.version || '' };
  M.feat = Int16Array.from(j.feat); M.thr = Float64Array.from(j.thr); M.left = Int32Array.from(j.left); M.right = Int32Array.from(j.right); M.val = Float64Array.from(j.val); M.root = Int32Array.from(j.root);
  return M;
}
function predict(M, cols, nF) {
  const { feat, thr, left, right, val, root, nT } = M, out = new Float64Array(nF);
  for (let t = 0; t < nF; t++) {
    let s = M.base;
    for (let k = 0; k < nT; k++) { let i = root[k], f; while ((f = feat[i]) >= 0) i = cols[f][t] <= thr[i] ? left[i] : right[i]; s += val[i]; }
    out[t] = s;
  }
  return out;
}
function median5(a) {                              // 5-frame median, edges repeated
  const n = a.length, out = new Float32Array(n), w = [0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) { for (let k = 0; k < 5; k++) { const j = i + k - 2; w[k] = a[j < 0 ? 0 : j >= n ? n - 1 : j]; } w.sort((p, q) => p - q); out[i] = w[2]; }
  return out;
}

/* ---------- a whole signal: windows of about 6 s (the middle 3 s kept) so a long file never needs one huge analysis ----------
   Levelling: the whole signal is moved once, so that its integrated loudness is the target (-23 LUFS plus the chain's trim), like each clip was when the model
   was fitted. Quiet passages stay quiet, as they are when played. A clip (7.5 s or less) is one window, exactly as in the fit. */
function plan(y, M, o) {
  o = Object.assign({ target: -23, coreS: 3, marginS: 1.5, minRel: -30, keepFeatures: false }, o || {});
  const n = y.length, nFT = Math.floor(n / HOP) + 1, core = Math.round(o.coreS * SR / HOP) * HOP, margin = Math.round(o.marginS * SR / HOP) * HOP;
  const fileL = C.integratedLufs(C.makeMeter(y, SR)), wins = [];
  if (n <= core * 2.5) wins.push([0, n, 0, n]);
  else for (let c0 = 0; c0 < n; c0 += core) { const c1 = Math.min(n, c0 + core); wins.push([Math.max(0, c0 - margin), Math.min(n, c1 + margin), c0, c1]); }
  const off = fileL > -69 ? o.target - fileL : 0;
  return { n, nFT, wins, fileL, off, o, raw: new Float32Array(nFT), F: o.keepFeatures ? new Float32Array(nFT * M.nFeat) : null, skipped: 0 };
}
function runWindow(y, M, P, wi) {                  // one window: level it, analyse it, predict, keep the middle
  const [ws, we, c0, c1] = P.wins[wi], last = c1 >= P.n, seg = y.slice(ws, we);
  if (P.wins.length > 1) { const L = C.integratedLufs(C.makeMeter(seg, SR)); if (!(L > P.fileL + P.o.minRel)) { P.skipped++; return; } }   // a pause: nothing to ride
  const k = C.fromDb(P.off); for (let i = 0; i < seg.length; i++) seg[i] *= k;
  const an = E.analyze(seg, SR, {}), tr = E.tracks(an, 1.0), fe = features(seg, an, tr), pr = predict(M, fe.cols, an.nF);
  const g0 = ws / HOP, f0 = c0 / HOP, f1 = last ? P.nFT : c1 / HOP;
  for (let f = f0; f < f1; f++) { const t = f - g0; if (t < 0 || t >= an.nF) continue; P.raw[f] = pr[t]; if (P.F) for (let j = 0; j < M.nFeat; j++) P.F[f * M.nFeat + j] = fe.cols[j][t]; }
}
function finish(P) { return { nF: P.nFT, raw: P.raw, depth: median5(P.raw), F: P.F, info: { windows: P.wins.length, skipped: P.skipped, fileLufs: P.fileL, offsetDb: P.off } }; }
function depthOf(y, M, o) {
  const P = plan(y, M, o);
  for (let wi = 0; wi < P.wins.length; wi++) { if (P.o.onProgress) P.o.onProgress(wi / P.wins.length); runWindow(y, M, P, wi); }
  if (P.o.onProgress) P.o.onProgress(1);
  return finish(P);
}

/* ---------- dials -> gain curve ---------- */
/* depth in dB per frame -> dB shown/applied: scaled by k, only where at least thr */
function shaped(depth, k, thr) { const out = new Float32Array(depth.length); for (let i = 0; i < out.length; i++) { const d = depth[i] * k; out[i] = d >= thr && d > 0 ? d : 0; } return out; }
/* gain in dB (negative) on a 6 kHz grid: the frame values joined by straight lines, then smoothed with a 10 ms Hann. gainAt(i) gives it at any 48 kHz sample. */
function gainGrid(shape, n) {
  const D = 8, rate = SR / D, nG = Math.ceil(n / D) + 1, g = new Float64Array(nG), nF = shape.length;
  for (let j = 0; j < nG; j++) { const t = j * D / SR, u = t / DT, a = Math.floor(u); g[j] = a >= nF - 1 ? -shape[nF - 1] : -(shape[a] + (shape[a + 1] - shape[a]) * (u - a)); }
  const kk = (Math.floor(0.010 * rate) | 1), w = new Float64Array(kk); let sw = 0; for (let i = 0; i < kk; i++) { w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (kk - 1)); sw += w[i]; }
  const h = kk >> 1, out = new Float64Array(nG);
  for (let j = 0; j < nG; j++) { let s = 0; for (let i = 0; i < kk; i++) { const q = j + i - h; if (q >= 0 && q < nG) s += g[q] * w[i]; } out[j] = s / sw; }
  return { grid: out, D };
}
function gainSamples(gg, n) {                      // Float32Array of linear gains, one per sample
  const { grid, D } = gg, out = new Float32Array(n), L = grid.length;
  for (let i = 0; i < n; i++) { const u = i / D, a = Math.floor(u), b = Math.min(L - 1, a + 1), db = grid[Math.min(L - 1, a)] + (grid[b] - grid[Math.min(L - 1, a)]) * (u - a); out[i] = db > -1e-3 ? 1 : Math.pow(10, db / 20); }
  return out;
}

VR.rider = { SR, HOP, DT, NG, init, features, loadModel, predict, median5, plan, runWindow, finish, depthOf, shaped, gainGrid, gainSamples, shortBands, rankFilter, medFilter, pct10, movingMean };
})(typeof self !== 'undefined' ? self : globalThis);
```

## File: rider-pipe.js

```javascript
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
```

## File: rider-worker.js

```javascript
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
```

## File: vr-core.js

```javascript
/* vr-core.js: shared signal helpers for the Vocal-Rider Lab (page and workers).
   FFT and short-time power spectra, band layouts, biquad filters, K-weighting and LUFS, small statistics. No DOM. */
(function (root) {
'use strict';
const VR = root.VR = root.VR || {};
const TAU = 2 * Math.PI;
const SR = 48000;                                   // every clip is held as 48 kHz mono
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const toDb = p => 10 * Math.log10(p > 1e-20 ? p : 1e-20);        // power ratio to dB
const ampDb = a => 20 * Math.log10(a > 1e-10 ? a : 1e-10);       // amplitude ratio to dB
const fromDb = d => Math.exp(d * Math.LN10 / 20);                // dB to amplitude ratio
const r1 = x => Math.round(x * 10) / 10, r2 = x => Math.round(x * 100) / 100, r3 = x => Math.round(x * 1000) / 1000;

/* ---------- seeded random numbers and hashes ---------- */
function rng(seed) {                                              // mulberry32
  let a = seed >>> 0;
  const f = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  f.range = (lo, hi) => lo + (hi - lo) * f();
  f.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * f());
  f.pick = arr => arr[Math.floor(f() * arr.length)];
  f.norm = () => { let u = 0; while (u === 0) u = f(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * f()); };
  return f;
}
function hashStr(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function hashArr(x, step) {                                      // quick fingerprint of samples
  let h = 2166136261 >>> 0; step = step || Math.max(1, (x.length / 4096) | 0);
  for (let i = 0; i < x.length; i += step) { h ^= Math.round(x[i] * 32767) & 0xffff; h = Math.imul(h, 16777619); }
  h ^= x.length; return (h >>> 0).toString(36);
}

/* ---------- statistics ---------- */
function sortedCopy(a) { const b = Float64Array.from(a); b.sort(); return b; }
function pctSorted(s, p) { if (!s.length) return NaN; const i = clamp(p, 0, 1) * (s.length - 1), a = Math.floor(i), b = Math.ceil(i); return s[a] + (s[b] - s[a]) * (i - a); }
function percentile(a, p) { return pctSorted(sortedCopy(a), p); }
function mean(a) { let s = 0, n = 0; for (let i = 0; i < a.length; i++) { const v = a[i]; if (v === v) { s += v; n++; } } return n ? s / n : NaN; }
function std(a) { const m = mean(a); let s = 0, n = 0; for (let i = 0; i < a.length; i++) { const v = a[i]; if (v === v) { s += (v - m) * (v - m); n++; } } return n > 1 ? Math.sqrt(s / (n - 1)) : NaN; }

/* ---------- FFT and short-time power spectra ---------- */
const plans = {};
function fftPlan(N) {
  if (plans[N]) return plans[N];
  const bits = Math.round(Math.log2(N)), rev = new Uint32Array(N), cos = new Float64Array(N / 2), sin = new Float64Array(N / 2);
  for (let i = 0; i < N; i++) { let r = 0, v = i; for (let b = 0; b < bits; b++) { r = (r << 1) | (v & 1); v >>= 1; } rev[i] = r; }
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(TAU * i / N); sin[i] = -Math.sin(TAU * i / N); }
  return plans[N] = { N, rev, cos, sin, re: new Float64Array(N), im: new Float64Array(N) };
}
function fft(re, im, p) {                                         // in place, forward
  const N = p.N, rev = p.rev, cos = p.cos, sin = p.sin;
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half, wr = cos[k], wi = sin[k];
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
}
const winCache = {};
function hann(N) { return winCache[N] || (winCache[N] = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(TAU * i / N))); }
/* Power spectra of centred frames. Frame t is centred on sample start + t*hop. P[t*nb + k] is scaled so that the sum over k is the
   window-weighted mean square of the frame (Parseval), which makes band sums comparable with time-domain levels. */
function stft(x, o) {
  const N = o.N || 512, hop = o.hop || 120, start = o.start || 0, end = o.end == null ? x.length : o.end;
  const nF = Math.max(1, Math.floor((end - start) / hop) + 1), nb = N / 2 + 1, w = hann(N), p = fftPlan(N), re = p.re, im = p.im;
  let sw = 0; for (let i = 0; i < N; i++) sw += w[i] * w[i];
  const sc = 1 / (N * sw), P = new Float32Array(nF * nb), half = N >> 1, len = x.length;
  for (let t = 0; t < nF; t += 2) {
    const c0 = start + t * hop, c1 = start + (t + 1) * hop, two = t + 1 < nF;
    for (let i = 0; i < N; i++) {
      const a = c0 - half + i, b = c1 - half + i;
      re[i] = a >= 0 && a < len ? x[a] * w[i] : 0;
      im[i] = two && b >= 0 && b < len ? x[b] * w[i] : 0;
    }
    fft(re, im, p);
    for (let k = 0; k < nb; k++) {
      const kn = (N - k) & (N - 1), zr = re[k], zi = im[k], nr = re[kn], ni = im[kn];
      const ar = (zr + nr) * 0.5, ai = (zi - ni) * 0.5, br = (zi + ni) * 0.5, bi = -(zr - nr) * 0.5, m = k === 0 || k === half ? sc : 2 * sc;
      P[t * nb + k] = (ar * ar + ai * ai) * m;
      if (two) P[(t + 1) * nb + k] = (br * br + bi * bi) * m;
    }
  }
  return { P, nF, nb, N, hop, start, sr: o.sr || SR, df: (o.sr || SR) / N };
}
/* Band layouts. weights(edges) gives, for every band, how much of each FFT bin falls inside it (bins are df wide, centred on k*df). */
const BARK_EDGES = [0, 100, 200, 300, 400, 510, 630, 770, 920, 1080, 1270, 1480, 1720, 2000, 2320, 2700, 3150, 3700, 4400, 5300, 6400, 7700, 9500, 12000, 15500];
const OCT_EDGES = [45, 90, 180, 355, 710, 1400, 2800, 5600, 11200, 22400];
const OCT_NAMES = ['63', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
const ZONE_EDGES = [0, 200, 500, 1000, 2000, 4000, 6000, 10000, 24000];
const ZONE_NAMES = ['z0-0.2k', 'z0.2-0.5k', 'z0.5-1k', 'z1-2k', 'z2-4k', 'z4-6k', 'z6-10k', 'z10k+'];
const BARK_NAMES = Array.from({ length: 24 }, (_, i) => 'b' + (i + 1));
function bandWeights(edges, N, sr) {
  const nb = N / 2 + 1, df = sr / N, W = [];
  for (let b = 0; b + 1 < edges.length; b++) {
    const f0 = edges[b], f1 = Math.min(edges[b + 1], sr / 2 + df / 2), w = new Float32Array(nb);
    for (let k = 0; k < nb; k++) { const lo = Math.max(f0, (k - 0.5) * df), hi = Math.min(f1, (k + 0.5) * df); if (hi > lo) w[k] = (hi - lo) / df; }
    W.push(w);
  }
  return W;
}
function bandPowers(S, W) {                                       // frames x bands, Float32Array
  const nb = S.nb, nB = W.length, out = new Float32Array(S.nF * nB), P = S.P;
  for (let t = 0; t < S.nF; t++) {
    const o = t * nb;
    for (let b = 0; b < nB; b++) { const w = W[b]; let s = 0; for (let k = 0; k < nb; k++) { const wk = w[k]; if (wk) s += P[o + k] * wk; } out[t * nB + b] = s; }
  }
  return out;
}

/* ---------- biquads (RBJ) ---------- */
const bq = (b0, b1, b2, a0, a1, a2) => ({ b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 });
function bqPeak(sr, f0, g, Q) { const A = Math.pow(10, g / 40), w = TAU * f0 / sr, c = Math.cos(w), al = Math.sin(w) / (2 * Q); return bq(1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A); }
function bqLowShelf(sr, f0, g, S) { const A = Math.pow(10, g / 40), w = TAU * f0 / sr, c = Math.cos(w), al = Math.sin(w) / 2 * Math.sqrt((A + 1 / A) * (1 / (S || 1) - 1) + 2), q = 2 * Math.sqrt(A) * al;
  return bq(A * ((A + 1) - (A - 1) * c + q), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - q), (A + 1) + (A - 1) * c + q, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - q); }
function bqHighShelf(sr, f0, g, S) { const A = Math.pow(10, g / 40), w = TAU * f0 / sr, c = Math.cos(w), al = Math.sin(w) / 2 * Math.sqrt((A + 1 / A) * (1 / (S || 1) - 1) + 2), q = 2 * Math.sqrt(A) * al;
  return bq(A * ((A + 1) + (A - 1) * c + q), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - q), (A + 1) - (A - 1) * c + q, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - q); }
function bqHigh(sr, f0, Q) { const w = TAU * f0 / sr, c = Math.cos(w), al = Math.sin(w) / (2 * (Q || Math.SQRT1_2)); return bq((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al); }
function bqLow(sr, f0, Q) { const w = TAU * f0 / sr, c = Math.cos(w), al = Math.sin(w) / (2 * (Q || Math.SQRT1_2)); return bq((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al); }
function bqRun(x, c) {                                            // returns a new Float32Array
  const n = x.length, y = new Float32Array(n), b0 = c.b0, b1 = c.b1, b2 = c.b2, a1 = c.a1, a2 = c.a2; let z1 = 0, z2 = 0;
  for (let i = 0; i < n; i++) { const v = x[i], o = b0 * v + z1; z1 = b1 * v - a1 * o + z2; z2 = b2 * v - a2 * o; y[i] = o; }
  return y;
}
function bqChain(x, list) { let y = x; for (const c of list) y = bqRun(y, c); return y; }
function bqMagDb(list, sr, f) {                                   // magnitude of a cascade at f Hz, in dB
  const w = TAU * f / sr, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w); let db = 0;
  for (const c of list) { const nr = c.b0 + c.b1 * c1 + c.b2 * c2, ni = -(c.b1 * s1 + c.b2 * s2), dr = 1 + c.a1 * c1 + c.a2 * c2, di = -(c.a1 * s1 + c.a2 * s2); db += 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di)); }
  return db;
}

/* ---------- K-weighting, loudness (ITU-R BS.1770) ---------- */
function kCoefs(sr) {
  const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196, K = Math.tan(Math.PI * f0 / sr), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416), a0 = 1 + K / Q + K * K;
  const s1 = { b0: (Vh + Vb * K / Q + K * K) / a0, b1: 2 * (K * K - Vh) / a0, b2: (Vh - Vb * K / Q + K * K) / a0, a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };
  const f1 = 38.13547087602444, Q1 = 0.5003270373238773, K1 = Math.tan(Math.PI * f1 / sr), a01 = 1 + K1 / Q1 + K1 * K1;
  return [s1, { b0: 1, b1: -2, b2: 1, a1: 2 * (K1 * K1 - 1) / a01, a2: (1 - K1 / Q1 + K1 * K1) / a01 }];
}
const kGainDb = (sr, f) => bqMagDb(kCoefs(sr), sr, f);
function kFilter(x, sr) { return bqChain(x, kCoefs(sr)); }
/* A meter keeps running sums of power per 1 ms tick: raw and K-weighted, with an optional mask (1 = leave this sample out of the "unmarked" sums).
   mean(i0, i1) gives mean-square over samples [i0, i1) with tick resolution. */
function makeMeter(x, sr, mask) {
  const n = x.length, tick = Math.max(8, Math.round(sr / 1000)), nT = Math.ceil(n / tick), y = kFilter(x, sr);
  const R = new Float64Array(nT + 1), K = new Float64Array(nT + 1), Ru = mask ? new Float64Array(nT + 1) : null, Ku = mask ? new Float64Array(nT + 1) : null, Cu = mask ? new Float64Array(nT + 1) : null;
  for (let t = 0; t < nT; t++) {
    const a = t * tick, b = Math.min(n, a + tick); let r = 0, k = 0, ru = 0, ku = 0, cu = 0;
    for (let i = a; i < b; i++) { const p = x[i] * x[i], q = y[i] * y[i]; r += p; k += q; if (mask && !mask[i]) { ru += p; ku += q; cu++; } }
    R[t + 1] = R[t] + r; K[t + 1] = K[t] + k;
    if (mask) { Ru[t + 1] = Ru[t] + ru; Ku[t + 1] = Ku[t] + ku; Cu[t + 1] = Cu[t] + cu; }
  }
  const tAt = i => clamp(i / tick, 0, nT);
  function sum(C, i0, i1) { const a = tAt(i0), b = tAt(i1), ia = Math.floor(a), ib = Math.floor(b); const fa = C[ia] + (C[Math.min(nT, ia + 1)] - C[ia]) * (a - ia), fb = C[ib] + (C[Math.min(nT, ib + 1)] - C[ib]) * (b - ib); return fb - fa; }
  return {
    n, sr, tick, y,
    meanR: (i0, i1) => i1 > i0 ? sum(R, i0, i1) / (i1 - i0) : 0,
    meanK: (i0, i1) => i1 > i0 ? sum(K, i0, i1) / (i1 - i0) : 0,
    meanRu: (i0, i1) => { if (!mask) return NaN; const c = sum(Cu, i0, i1); return c > 0 ? sum(Ru, i0, i1) / c : NaN; },
    meanKu: (i0, i1) => { if (!mask) return NaN; const c = sum(Cu, i0, i1); return c > 0 ? sum(Ku, i0, i1) / c : NaN; },
    unmarkedFrac: (i0, i1) => mask && i1 > i0 ? sum(Cu, i0, i1) / (i1 - i0) : NaN
  };
}
const lufsOf = ms => ms > 0 ? -0.691 + 10 * Math.log10(ms) : -120;       // mean square of K-weighted signal to LUFS
const rmsDb = ms => ms > 0 ? 10 * Math.log10(ms) : -120;
function momentarySeries(meter, hopMs, winMs, centred) {           // LUFS every hopMs over a winMs window (centred or trailing)
  const sr = meter.sr, hop = Math.round(hopMs * sr / 1000), win = Math.round(winMs * sr / 1000), n = Math.ceil(meter.n / hop), out = new Float32Array(n);
  for (let j = 0; j < n; j++) { const c = j * hop, a = centred ? c - win / 2 : c - win, b = centred ? c + win / 2 : c; out[j] = lufsOf(meter.meanK(Math.max(0, a | 0), Math.min(meter.n, b | 0))); }
  return out;
}
function integratedLufs(meter) {                                  // BS.1770-4: 400 ms blocks, 75 % overlap, -70 LUFS and -10 LU gates
  const sr = meter.sr, blk = Math.round(0.4 * sr), hop = Math.round(0.1 * sr), E = [];
  if (meter.n < blk) { const e = meter.meanK(0, meter.n); return lufsOf(e); }
  for (let a = 0; a + blk <= meter.n; a += hop) E.push(meter.meanK(a, a + blk));
  const g1 = E.filter(e => lufsOf(e) > -70); if (!g1.length) return -120;
  const m1 = g1.reduce((s, e) => s + e, 0) / g1.length, g2 = g1.filter(e => lufsOf(e) > lufsOf(m1) - 10);
  return g2.length ? lufsOf(g2.reduce((s, e) => s + e, 0) / g2.length) : lufsOf(m1);
}

/* ---------- small filters ---------- */
function firLow(fc, sr, taps) {                                   // windowed-sinc low-pass kernel
  const h = new Float64Array(taps), m = (taps - 1) / 2; let s = 0;
  for (let i = 0; i < taps; i++) { const t = i - m, a = t === 0 ? 2 * fc / sr : Math.sin(TAU * fc / sr * t) / (Math.PI * t), w = 0.54 - 0.46 * Math.cos(TAU * i / (taps - 1)); h[i] = a * w; s += h[i]; }
  for (let i = 0; i < taps; i++) h[i] /= s; return h;
}
function decimate(x, factor, fc, sr) {                            // low-pass then keep every factor-th sample
  const h = firLow(fc, sr, 8 * factor + 1), m = (h.length - 1) / 2, n = Math.floor(x.length / factor), y = new Float32Array(n);
  for (let j = 0; j < n; j++) { const c = j * factor; let s = 0; for (let i = 0; i < h.length; i++) { const k = c + i - m; if (k >= 0 && k < x.length) s += h[i] * x[k]; } y[j] = s; }
  return y;
}

/* ---------- WAV ---------- */
function wavBlobParts(chunks, sr, bits) {                         // chunks: array of Float32Array (mono); returns [header, ...pcm parts]
  let n = 0; for (const c of chunks) n += c.length;
  const bytes = bits === 16 ? 2 : 4, dataLen = n * bytes, hd = new DataView(new ArrayBuffer(44));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) hd.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); hd.setUint32(4, 36 + dataLen, true); w(8, 'WAVE'); w(12, 'fmt '); hd.setUint32(16, 16, true); hd.setUint16(20, bits === 16 ? 1 : 3, true); hd.setUint16(22, 1, true);
  hd.setUint32(24, sr, true); hd.setUint32(28, sr * bytes, true); hd.setUint16(32, bytes, true); hd.setUint16(34, bits, true); w(36, 'data'); hd.setUint32(40, dataLen, true);
  const parts = [hd.buffer];
  for (const c of chunks) {
    if (bits === 16) { const o = new Int16Array(c.length); for (let i = 0; i < c.length; i++) o[i] = clamp(Math.round(c[i] * 32767), -32768, 32767); parts.push(o.buffer); }
    else parts.push(c.slice().buffer);
  }
  return parts;
}

VR.core = { SR, TAU, clamp, toDb, ampDb, fromDb, r1, r2, r3, rng, hashStr, hashArr, percentile, pctSorted, sortedCopy, mean, std, fftPlan, fft, hann, stft, BARK_EDGES, OCT_EDGES, OCT_NAMES, ZONE_EDGES, ZONE_NAMES, BARK_NAMES, bandWeights, bandPowers,
  bqPeak, bqLowShelf, bqHighShelf, bqHigh, bqLow, bqRun, bqChain, bqMagDb, kCoefs, kGainDb, kFilter, makeMeter, lufsOf, rmsDb, momentarySeries, integratedLufs, firLow, decimate, wavBlobParts };
})(typeof self !== 'undefined' ? self : globalThis);
```

## File: vr3-engine.js

```javascript
/* vr3-engine.js - the noise-versus-tonal engine of Vocal-Rider Lab 3.
   1. analyze(): a 43 ms STFT (48 kHz, 5 ms hop).  In every frame the spectrum is split bin by bin into a TONAL part (narrow peaks that stand well above the
      local noise floor: harmonics, nasal and semi-vowel partials) and a NOISE part (everything else).  Both are summed into 1/3-octave bands.
   2. Everything that depends on the three controls (sensitivity, A-weighting, the gain curve) is computed from those band powers afterwards (detect(),
      levelsDb(), curve*, dips(), render()), so that moving a control is instant.
   Units: dB for levels and gains, milliseconds for ramps, seconds for times. */
(function (root) {
'use strict';
const VR = root.VR = root.VR || {}, C = VR.core;
const TAU = Math.PI * 2, db10 = p => p > 1e-20 ? 10 * Math.log10(p) : -200, clamp = (v, a, b) => v < a ? a : v > b ? b : v;

/* ---------- A-weighting (IEC 61672), 0 dB at 1 kHz ---------- */
function aWeightDb(f) {
  const f2 = f * f, ra = (12194 * 12194 * f2 * f2) / ((f2 + 20.6 * 20.6) * Math.sqrt((f2 + 107.7 * 107.7) * (f2 + 737.9 * 737.9)) * (f2 + 12194 * 12194));
  return 20 * Math.log10(ra) + 2.0;
}

/* ---------- bands: 1/3 octaves 63 Hz .. 16 kHz; every FFT bin is shared out between the bands (fractions add up to 1) ---------- */
const CENTERS = [63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000];
const NB = CENTERS.length, STEP = Math.pow(2, 1 / 6), A_DB = Float64Array.from(CENTERS, aWeightDb);
const _bw = {};
function bandMap(N, sr) {
  const key = N + '|' + sr; if (_bw[key]) return _bw[key];
  const nb = N / 2 + 1, df = sr / N, k0 = new Int32Array(NB), k1 = new Int32Array(NB), w = [], bins = new Array(nb).fill(null);
  for (let b = 0; b < NB; b++) {
    const f0 = CENTERS[b] / STEP, f1 = CENTERS[b] * STEP, a = Math.max(0, Math.floor(f0 / df - 0.5)), e = Math.min(nb - 1, Math.ceil(f1 / df + 0.5)), ww = new Float32Array(e - a + 1);
    for (let k = a; k <= e; k++) { const lo = Math.max(f0, (k - 0.5) * df), hi = Math.min(f1, (k + 0.5) * df); ww[k - a] = hi > lo ? (hi - lo) / df : 0; }
    k0[b] = a; k1[b] = e; w.push(ww);
    for (let k = a; k <= e; k++) if (ww[k - a] > 0) (bins[k] = bins[k] || []).push(b, ww[k - a]);
  }
  return _bw[key] = { k0, k1, w, nb, df, bins };
}


/* ---------- periodicity: the circular autocorrelation of the windowed frame at lag tau is the cosine transform of its power spectrum ----------
   rho(tau) = sum_k P[k] cos(2 pi k tau / N) / sum_k P[k] / Rw(tau), with Rw the (linear) autocorrelation of the Hann window, is 1 for a periodic signal with period tau and 0 for noise. */
const _pt = {};
function periodTables(N, sr, o) {
  const key = [N, sr, o.f0min, o.f0max, o.kHz].join('|'); if (_pt[key]) return _pt[key];
  const w = C.hann(N), df = sr / N, kLo = 2, kHi = Math.min(N / 2 - 1, Math.floor(o.kHz * 1000 / df)), lags = [];
  for (let tau = sr / o.f0max; tau <= sr / o.f0min; tau *= 1.005) lags.push(tau);
  const nL = lags.length, nk = kHi - kLo + 1, cosT = new Float32Array(nL * nk), rw = new Float64Array(nL);
  for (let i = 0; i < nL; i++) {
    for (let k = kLo; k <= kHi; k++) cosT[i * nk + k - kLo] = Math.cos(TAU * k * lags[i] / N);
    const t0 = Math.floor(lags[i]), fr = lags[i] - t0; let a0 = 0, a1 = 0, w0 = 0;
    for (let n = 0; n < N; n++) { w0 += w[n] * w[n]; if (n + t0 < N) a0 += w[n] * w[n + t0]; if (n + t0 + 1 < N) a1 += w[n] * w[n + t0 + 1]; }
    rw[i] = (a0 * (1 - fr) + a1 * fr) / w0;
  }
  return _pt[key] = { lags: Float64Array.from(lags), nL, kLo, kHi, nk, cosT, rw, df };
}

/* ---------- the harmonic comb at a known f0: teeth at h*f0 that stand above the valleys beside them are tonal ---------- */
function combTeeth(P, off, lp, nb, s0, o, R) {
  const kc = R.kc, cth = R.cth, val = R.val; let nTeeth = 0;
  for (let pass = 0; pass < 2; pass++) {
    const hm = Math.min(120, Math.floor(Math.min(o.fMaxTeeth, 0.45 * nb * 2 * R.df) / (s0 * R.df)));
    nTeeth = 0; let sxx = 0, sxy = 0;
    for (let h = 1; h <= hm; h++) {
      const c = h * s0, a = Math.round(c) - 1, e = Math.round(c) + 1; if (e + 2 >= nb || a < 1) break;
      let k = a; for (let j = a + 1; j <= e; j++) if (lp[j] > lp[k]) k = j;
      kc[h] = k; nTeeth = h; if (pass === 0 && h <= 8) { sxx += h * h; sxy += h * k; }
    }
    if (pass === 0 && sxx > 0) { const sr = sxy / sxx; if (Math.abs(sr / s0 - 1) < 0.03) s0 = sr; }
  }
  if (nTeeth < 2) return 0;
  for (let h = 1; h <= nTeeth; h++) {
    const k = kc[h], kl = h > 1 ? kc[h - 1] : Math.max(0, Math.round(k - s0)), kr = h < nTeeth ? kc[h + 1] : Math.round(k + s0);
    const side = (a, b) => {                                           // valley between teeth a < b: mean power and mean log over the bins far enough from both
      const sp = b - a, dmin = Math.max(1.5, 0.3 * sp); let lo = Math.ceil(a + dmin), hi = Math.floor(b - dmin); if (hi < lo) { lo = hi = Math.round((a + b) / 2); }
      let sp_ = 0, sl = 0, n = 0; for (let j = lo; j <= hi; j++) { if (j < 0 || j >= nb) continue; sp_ += P[off + j]; sl += lp[j]; n++; } return n ? [sp_ / n, sl / n] : [P[off + k], lp[k]];
    };
    const L = side(kl, k), Rr = side(k, kr); val[2 * h] = L[0]; val[2 * h + 1] = Rr[0];
    cth[h] = ((lp[k - 1] + lp[k] + lp[k + 1]) / 3 - 0.5 * (L[1] + Rr[1])) * 4.3429;
  }
  let last = 0, fails = 0;
  for (let h = 1; h <= nTeeth; h++) {
    let sm = 0, n = 0; for (let j = Math.max(1, h - 2); j <= Math.min(nTeeth, h + 2); j++) { sm += cth[j]; n++; }
    const ok = sm / n >= o.acceptDb || (h <= 3 && cth[h] >= o.acceptDb);
    R.acc[h] = ok ? 1 : 0; if (ok) { last = h; fails = 0; } else if (++fails >= 3 && h > 3) break;
  }
  R.s0 = s0; return last;
}

/* ---------- the analysis ---------- */
const DEF = { N: 2048, hop: 240, f0min: 70, f0max: 900, kHz: 1.5, voicedRho: 0.5, acceptDb: 4, fMaxTeeth: 9000 };
/* x: Float32Array at sr; o.start/o.end: sample range (frame centres run from start by hop).
   returns { nF, hop, dt, start, sr, N, nb, df, Tb, Nb (frames x NB mean-square power), tot, rho (periodicity 0..1), f0 (Hz, 0 = not voiced), mask (optional Uint8, frames x nb: noise share 0..255) } */
function analyze(x, sr, o) {
  o = Object.assign({}, DEF, o || {});
  const N = o.N, hop = o.hop, start = o.start || 0, end = o.end != null ? o.end : x.length;
  const S = C.stft(x, { N, hop, sr, start, end }), nb = S.nb, nF = S.nF, P = S.P, bm = bandMap(N, sr), df = S.df, PT = periodTables(N, sr, o);
  const Tb = new Float32Array(nF * NB), Nb = new Float32Array(nF * NB), tot = new Float32Array(nF), rhoA = new Float32Array(nF), f0A = new Float32Array(nF);
  const keep = !!o.keepMask, mask = keep ? new Uint8Array(nF * nb) : null;
  const R = { eb: new Float64Array(NB), kc: new Int32Array(130), cth: new Float64Array(130), val: new Float64Array(262), acc: new Uint8Array(130), s0: 0, df };
  const lp = new Float64Array(nb), Tk = new Float32Array(nb), Ek = new Float32Array(nb), rho = new Float64Array(PT.nL), cosB = new Float64Array(nb);
  const { lags, nL, kLo, nk, cosT, rw } = PT;
  for (let t = 0; t < nF; t++) {
    const off = t * nb; let sum = 0;
    for (let k = 0; k < nb; k++) { const p = P[off + k]; sum += p; lp[k] = Math.log(p + 1e-14); }
    // 1. periodicity over 0..kHz: the lag with the strongest correlation, the shortest of the equally strong ones
    let e0 = 0; for (let k = kLo; k < kLo + nk; k++) e0 += P[off + k];
    let rmax = -1, voiced = false, tau0 = 0, rho0 = 0, rn = 1;
    if (e0 > 1e-16) {
      for (let i = 0; i < nL; i++) { let c = 0; const b0 = i * nk; for (let j = 0; j < nk; j++) c += P[off + kLo + j] * cosT[b0 + j]; rho[i] = c / (e0 * rw[i]); if (rho[i] > rmax) rmax = rho[i]; }
      if (rmax >= o.voicedRho) {
        let pick = -1; for (let i = 1; i < nL - 1; i++) if (rho[i] >= 0.9 * rmax && rho[i] >= rho[i - 1] && rho[i] >= rho[i + 1]) { pick = i; break; }
        if (pick < 0) { pick = 0; for (let i = 1; i < nL; i++) if (rho[i] > rho[pick]) pick = i; }
        let tp = lags[pick]; if (pick > 0 && pick < nL - 1) { const a = rho[pick - 1], b = rho[pick], c = rho[pick + 1], d = a - 2 * b + c; if (d < 0) tp *= Math.pow(1.005, 0.5 * (a - c) / d); }
        tau0 = tp; rho0 = Math.min(1, rho[pick]); rn = rw[pick]; voiced = true;
      }
    }
    rhoA[t] = voiced ? rho0 : Math.max(0, rmax); tot[t] = sum;
    if (!voiced) {
      f0A[t] = 0; for (let k = 0; k < nb; k++) { Tk[k] = 0; if (keep) mask[off + k] = 255; }
      for (let b = 0; b < NB; b++) { const a = bm.k0[b], ww = bm.w[b]; let sn = 0; for (let k = a; k <= bm.k1[b]; k++) sn += P[off + k] * ww[k - a]; Tb[t * NB + b] = 0; Nb[t * NB + b] = sn; }
      continue;
    }
    f0A[t] = sr / tau0;
    // 2. the teeth of the comb (resolved harmonics), bin by bin
    Tk.fill(0);
    const nT = combTeeth(P, off, lp, nb, N / tau0, o, R);
    for (let h = 1; h <= nT; h++) {
      if (!R.acc[h]) continue; const k = R.kc[h], v = 0.5 * (R.val[2 * h] + R.val[2 * h + 1]), sp = R.kc[Math.min(nT, h + 1)] - R.kc[Math.max(1, h - 1)];
      const wide = sp >= 4.5 || h === 1 ? 2 : 1;
      for (let d = -wide; d <= wide; d++) { const j = k + d; if (j < 0 || j >= nb) continue; const tp = (Math.abs(d) <= 1 ? 1 : 0.6) * Math.max(0, P[off + j] - v); if (tp > Tk[j]) Tk[j] = tp; }
    }
    // 3. the periodic share of every band at the lag found: what the comb could not resolve (low voices) but the autocorrelation still sees
    const th = TAU * tau0 / N;
    cosB[0] = 1; const c1 = Math.cos(th); cosB[1] = c1; for (let k = 2; k < nb; k++) cosB[k] = 2 * c1 * cosB[k - 1] - cosB[k - 2];
    for (let b = 0; b < NB; b++) {
      const a = bm.k0[b], ww = bm.w[b]; let sE = 0, sC = 0, sT = 0;
      for (let k = a; k <= bm.k1[b]; k++) { const w = ww[k - a]; if (w) { const p = P[off + k] * w; sE += p; sC += p * cosB[k]; sT += Tk[k] * w; } }
      Ek[b] = sE; const rb = sE > 1e-18 ? Math.max(0, Math.min(1, sC / (sE * rn))) : 0, extra = rb * sE - sT;
      R.eb[b] = extra > 0 && sE - sT > 1e-18 ? extra / (sE - sT) : 0;
    }
    for (let k = 0; k < nb; k++) {                                                 // per-bin reassignment: share-weighted mean of the bands the bin belongs to
      let e = 0, ws = 0; const kb = bm.bins[k]; if (kb) for (let i = 0; i < kb.length; i += 2) { e += R.eb[kb[i]] * kb[i + 1]; ws += kb[i + 1]; }
      const p = P[off + k]; if (ws > 0) Tk[k] += (e / ws) * Math.max(0, p - Tk[k]); if (Tk[k] > p) Tk[k] = p;
      if (keep) mask[off + k] = p > 0 ? Math.round(255 * (p - Tk[k]) / p) : 255;
    }
    for (let b = 0; b < NB; b++) {
      const a = bm.k0[b], ww = bm.w[b]; let st = 0, sn = 0;
      for (let k = a; k <= bm.k1[b]; k++) { const w = ww[k - a]; if (w) { st += Tk[k] * w; sn += (P[off + k] - Tk[k]) * w; } }
      Tb[t * NB + b] = st; Nb[t * NB + b] = sn;
    }
  }
  return { nF, hop, dt: hop / sr, start, sr, N, nb, df, Tb, Nb, tot, rho: rhoA, f0: f0A, mask };
}
/* ====================================================================================================================================
   Everything below depends on the three controls and runs on the stored band powers, so a control moves instantly.
   ==================================================================================================================================== */
const SIB = { R: [16.7, 24.3], exp: [0.54, 0.36], slew: [2.0, 1.1], k: 10, tau: 0.5 };           // the ramp law found earlier (sibilant row)
const LIM = { sensMin: 0, sensMax: 100, awMax: 2, thetaHi: 10, thetaLo: -10, lo: -48, hi: 6 };
const CFG = { hyst: 3, gapMs: 20, minMs: 12, gateDb: 6, leadMs: 0, lagMs: -9, deadzone: 0.4, floorGr: -24, levelFrames: 3 };

/* sensitivity 0..100 -> the noise-to-tonal ratio (dB) above which a frame counts as noise */
function thetaOf(sens) { return LIM.thetaHi + (LIM.thetaLo - LIM.thetaHi) * clamp(sens, 0, 100) / 100; }
function weightsFor(aw) { const W = new Float64Array(NB); for (let b = 0; b < NB; b++) W[b] = Math.pow(10, aw * A_DB[b] / 10); return W; }

/* per-frame tracks: r = noise/tonal ratio under the standard A-weighting (detection, fixed), Ln = noise level and Lx = total level under the dial's weighting */
function tracks(an, aw) {
  const nF = an.nF, W1 = weightsFor(1), Wa = weightsFor(aw), r = new Float32Array(nF), Ln = new Float32Array(nF), Lx = new Float32Array(nF);
  for (let t = 0; t < nF; t++) {
    let n1 = 0, t1 = 0, na = 0, ta = 0; const o = t * NB;
    for (let b = 0; b < NB; b++) { const n = an.Nb[o + b], tt = an.Tb[o + b]; n1 += n * W1[b]; t1 += tt * W1[b]; na += n * Wa[b]; ta += tt * Wa[b]; }
    r[t] = clamp(10 * Math.log10((n1 + 1e-14) / (t1 + 1e-14)), -40, 40); Ln[t] = 10 * Math.log10(na + 1e-14); Lx[t] = 10 * Math.log10(na + ta + 1e-14);
  }
  return { r, Ln, Lx, aw };
}
function pct(a, p, pick) {
  const v = []; for (let i = 0; i < a.length; i++) if (!pick || pick(i)) v.push(a[i]); if (!v.length) return NaN; v.sort((x, y) => x - y);
  return v[Math.min(v.length - 1, Math.max(0, Math.floor(p * (v.length - 1))))];
}
/* the speech reference (loud voiced frames, same weighting) and the noise floor of a file */
function levelsOf(an, tr) {
  const nV = (() => { let n = 0; for (let t = 0; t < an.nF; t++) if (an.f0[t] > 0) n++; return n; })();
  const ref = nV >= 20 ? pct(tr.Lx, 0.95, i => an.f0[i] > 0) : pct(tr.Lx, 0.95), floor = pct(tr.Lx, 0.05);
  return { ref, floor };
}
function median3(a) { const n = a.length, y = new Float32Array(n); for (let i = 0; i < n; i++) { const p = a[Math.max(0, i - 1)], q = a[i], r = a[Math.min(n - 1, i + 1)]; y[i] = Math.max(Math.min(p, q), Math.min(Math.max(p, q), r)); } return y; }

/* noise events: runs of frames whose noise-to-tonal ratio is above the threshold, with hysteresis; level = the loudest 15 ms of noise under the dial's weighting, relative to the speech reference */
function detect(an, tr, lv, sens, o) {
  o = Object.assign({}, CFG, o || {});
  const nF = an.nF, th = thetaOf(sens), lo = th - o.hyst, r = median3(tr.r), act = new Uint8Array(nF), dt = an.dt, t0s = an.start / an.sr;
  let on = false;
  for (let t = 0; t < nF; t++) {
    const gate = tr.Ln[t] - lv.floor >= o.gateDb; const v = r[t];
    if (!on) { if (v > th && gate) on = true; } else if (v < lo || !gate) on = false;
    act[t] = on ? 1 : 0;
  }
  const runs = []; let a = -1;
  for (let t = 0; t <= nF; t++) { if (t < nF && act[t]) { if (a < 0) a = t; } else if (a >= 0) { runs.push([a, t - 1]); a = -1; } }
  const gapF = Math.round(o.gapMs / 1000 / dt), minF = Math.max(1, Math.round(o.minMs / 1000 / dt)), merged = [];
  for (const run of runs) { const L = merged[merged.length - 1]; if (L && run[0] - L[1] - 1 <= gapF) L[1] = run[1]; else merged.push(run.slice()); }
  const ev = [], tf = t => t0s + t * dt;
  for (const [c0, c1] of merged) {
    if (c1 - c0 + 1 < minF) continue;
    let x0 = c0, x1 = c1;                                                    // sub-frame threshold crossings
    if (c0 > 0 && r[c0] !== r[c0 - 1]) x0 = c0 - clamp((r[c0] - th) / (r[c0] - r[c0 - 1]), 0, 1);
    if (c1 < nF - 1 && r[c1] !== r[c1 + 1]) x1 = c1 + clamp((r[c1] - th) / (r[c1] - r[c1 + 1]), 0, 1);
    let peak = -1e9, pk = c0; const L = o.levelFrames;
    for (let t = c0; t <= c1; t++) { let s = 0, n = 0; for (let u = Math.max(c0, t - (L >> 1)); u <= Math.min(c1, t + (L >> 1)); u++) { s += Math.pow(10, tr.Ln[u] / 10); n++; } const v = 10 * Math.log10(s / n + 1e-14); if (v > peak) { peak = v; pk = t; } }
    let rmax = -99; for (let t = c0; t <= c1; t++) if (r[t] > rmax) rmax = r[t];
    ev.push({ c0, c1, t0: tf(x0) - o.leadMs / 1000, t1: tf(x1) + o.lagMs / 1000, tPeak: tf(pk), lev: peak, rel: peak - lv.ref, rmax });
  }
  return ev;
}

/* ---------- the gain-reduction curve: a path of cubic Bezier segments through NODES ----------
   Input level on the vertical axis (y), output level on the horizontal axis (x), both dB re the speech reference.
   A node is { x, y, hi:[dx,dy], ho:[dx,dy], sm }: hi and ho are the handles (incoming and outgoing) as offsets from the node, as the user set them;
   sm = smooth (pulling one handle turns the other so that both stay on one line).
   What keeps it a usable transfer curve:
     - one output for every input: the path only ever climbs in y (nodes rise by at least MINDY, an outgoing handle never points down, an incoming one
       never up, and the two handles of a segment never turn it back down: see pairScale);
     - it only ever turns down: output <= input (the diagonal) and output >= input - CAP (the deepest cut the engine applies);
     - the first node sits on the diagonal (below it nothing changes), and above the last node the path goes on straight along its end tangent.
   The output is otherwise free: it may fall as the input rises (a loud event can come out quieter than a medium one).
   fixCurve() places the nodes. It never rewrites handles because of something else that moved: eff() works out, every time, the handle that fits the
   situation now (the stored one pulled back inside the rules), so a handle that had to give way gets its length back when the room returns. */
const MAXN = 12, MINDY = 0.1, HMIN = 0.05, XMIN = LIM.lo, CAP = -CFG.floorGr;
const DEF_CURVE = { nodes: [{ x: -16, y: -16, hi: [0, 0], ho: [5.5, 5.5], sm: false }, { x: -8, y: 3, hi: [-2.5, -5.5], ho: [0, 0], sm: false }] };
const fin = (v, d) => (typeof v === 'number' && isFinite(v)) ? v : d, r4 = v => Math.round(v * 10000) / 10000;
const vec2 = (a, dx, dy) => Array.isArray(a) && a.length >= 2 ? [fin(a[0], dx), fin(a[1], dy)] : [dx, dy];
const lowX = y => Math.max(XMIN, y - CAP);                           // the left edge of the allowed band at input level y
function fromP(p) {                                                 // the first version of this page stored four points of one cubic
  const q = p.map(r => [fin(r && r[0], 0), fin(r && r[1], 0)]);
  return { nodes: [{ x: q[0][0], y: q[0][1], hi: [0, 0], ho: [q[1][0] - q[0][0], q[1][1] - q[0][1]], sm: false }, { x: q[3][0], y: q[3][1], hi: [q[2][0] - q[3][0], q[2][1] - q[3][1]], ho: [0, 0], sm: false }] };
}
/* a handle (offset v from its node a) pulled back to where it is legal: never backwards in y (at most maxDy of it, when given), and its end inside the band.
   xMin: the left edge of what is on screen, when a drag must stay on screen. */
function fitHandle(isOut, a, v, maxDy, xMin) {
  let dy = isOut ? Math.max(0, v[1]) : Math.min(0, v[1]);
  if (maxDy != null) { const m = Math.max(0, maxDy); if (Math.abs(dy) > m) dy = isOut ? m : -m; }
  const yh = a.y + dy, xl = Math.min(yh, Math.max(xMin == null ? XMIN : xMin, yh - CAP)), xh = clamp(a.x + v[0], xl, yh);
  return [xh - a.x, dy];
}
/* the two handles of a segment (a = how far up the outgoing one reaches, b = how far back the incoming one reaches) must not turn the segment's y back down anywhere.
   With Dy the segment's rise, y keeps climbing exactly when a + b - sqrt(a*b) <= Dy: a little more than a + b <= Dy, so both handles may reach the whole rise when they share it.
   pairScale: 1 when that holds, else the factor that brings both back onto the edge of it. pairMax: the longest rise a handle may have beside a partner of rise b. */
const pairScale = (a, b, Dy) => { const d = a + b - Math.sqrt(a * b); return d > Dy + 1e-9 ? Dy / d : 1; };
const pairMax = (b, Dy) => { b = clamp(b, 0, Math.max(Dy, 0)); const z = (Math.sqrt(b) + Math.sqrt(Math.max(0, 4 * Dy - 3 * b))) / 2; return z * z; };
function fixCurve(c) {
  let src = c && Array.isArray(c.nodes) ? c.nodes : (c && Array.isArray(c.p) && c.p.length === 4 ? fromP(c.p).nodes : null);
  if (!src || src.length < 2) return JSON.parse(JSON.stringify(DEF_CURVE));
  if (src.length > MAXN) src = src.slice(0, MAXN - 1).concat([src[src.length - 1]]);
  let cur = fixPass(src), key = JSON.stringify(cur);
  for (let k = 0; k < 4; k++) { const nx = fixPass(cur.nodes), kk = JSON.stringify(nx); cur = nx; if (kk === key) break; key = kk; }     // rounding can undo a fit by a hair: go round again until nothing moves
  return cur;
}
function fixPass(src) {
  const n = src.length, N = src.map(q => { q = q || {}; return { x: fin(q.x, 0), y: fin(q.y, 0), hi: vec2(q.hi, 0, 0), ho: vec2(q.ho, 0, 0), sm: !!q.sm }; });
  const room = i => LIM.hi - (n - 1 - i) * MINDY;
  N[0].y = r4(clamp(N[0].y, LIM.lo, room(0))); N[0].x = N[0].y;
  for (let i = 1; i < n; i++) { const y = r4(clamp(N[i].y, N[i - 1].y + MINDY, room(i))); N[i].y = y; N[i].x = r4(clamp(N[i].x, lowX(y), y)); }
  for (let i = 0; i < n; i++) {                                      // only what no other node can change: the handle's direction in y, and sane numbers
    const q = N[i];
    q.hi = i > 0 ? [r4(clamp(q.hi[0], -100, 100)), r4(clamp(q.hi[1], -100, 0))] : [0, 0];
    q.ho = i < n - 1 ? [r4(clamp(q.ho[0], -100, 100)), r4(clamp(q.ho[1], 0, 100))] : [0, 0];
  }
  return { nodes: N };
}
/* the handles as they work out now: each stored handle pulled back inside the rules, and the pair of a segment scaled together when they would turn y back down */
function eff(c) {
  const N = c.nodes, n = N.length, H = new Array(n);
  for (let i = 0; i < n; i++) H[i] = { hi: i > 0 ? fitHandle(false, N[i], N[i].hi) : [0, 0], ho: i < n - 1 ? fitHandle(true, N[i], N[i].ho) : [0, 0] };
  for (let i = 0; i < n - 1; i++) {
    const A = N[i], B = N[i + 1], a = H[i].ho, b = H[i + 1].hi, s = pairScale(a[1], -b[1], B.y - A.y);
    if (s < 1) { H[i].ho = fitHandle(true, A, [a[0] * s, a[1] * s]); H[i + 1].hi = fitHandle(false, B, [b[0] * s, b[1] * s]); }
  }
  return H;
}
function bezPt(P, u) { const v = 1 - u, a = v * v * v, b = 3 * v * v * u, d = 3 * v * u * u, e = u * u * u; return [a * P[0][0] + b * P[1][0] + d * P[2][0] + e * P[3][0], a * P[0][1] + b * P[1][1] + d * P[2][1] + e * P[3][1]]; }
function segOf(c, i, H) { H = H || eff(c); const A = c.nodes[i], B = c.nodes[i + 1]; return [[A.x, A.y], [A.x + H[i].ho[0], A.y + H[i].ho[1]], [B.x + H[i + 1].hi[0], B.y + H[i + 1].hi[1]], [B.x, B.y]]; }
function extSlope(c, H) {                                           // output change per input change above the last node: the end tangent, kept inside the band up to the top
  const n = c.nodes.length, L = c.nodes[n - 1], P = segOf(c, n - 2, H); let tx = P[3][0] - P[2][0], ty = P[3][1] - P[2][1];
  if (Math.hypot(tx, ty) < 1e-6) { tx = P[3][0] - P[1][0]; ty = P[3][1] - P[1][1]; } if (Math.hypot(tx, ty) < 1e-6) { tx = P[3][0] - P[0][0]; ty = P[3][1] - P[0][1]; }
  const rise = LIM.hi - L.y, s = ty > 1e-9 ? tx / ty : (tx >= 0 ? 1 : -1), sMin = rise > 1e-9 ? (lowX(LIM.hi) - L.x) / rise : -1;
  return clamp(s, sMin, 1);
}
function curveOut(c, inDb, H) {
  const N = c.nodes, n = N.length; if (inDb <= N[0].y) return inDb; H = H || eff(c);
  const Ln = N[n - 1]; if (inDb >= Ln.y) return Ln.x + extSlope(c, H) * (inDb - Ln.y);
  let i = 0; while (i < n - 2 && N[i + 1].y < inDb) i++;
  const P = segOf(c, i, H); let a = 0, b = 1; for (let k = 0; k < 40; k++) { const m = 0.5 * (a + b); if (bezPt(P, m)[1] < inDb) a = m; else b = m; }
  return bezPt(P, 0.5 * (a + b))[0];
}
function curveGr(c, inDb) { return Math.min(0, curveOut(c, inDb) - inDb); }
const curveThreshold = c => c.nodes[0].y;
/* the whole transfer curve as polylines: id = the identity part below the first node, main = the segments, ext = the straight run above the last node */
function curvePath(c, per) {
  per = per || 36; const N = c.nodes, n = N.length, H = eff(c), main = [[N[0].x, N[0].y]];
  for (let i = 0; i < n - 1; i++) { const P = segOf(c, i, H); for (let k = 1; k <= per; k++) main.push(bezPt(P, k / per)); }
  const Ln = N[n - 1];
  return { id: [[LIM.lo, LIM.lo], [N[0].x, N[0].y]], main, ext: Ln.y < LIM.hi - 1e-9 ? [[Ln.x, Ln.y], [Ln.x + extSlope(c, H) * (LIM.hi - Ln.y), LIM.hi]] : [] };
}
/* a node inserted into segment i at parameter u: the curve keeps exactly its shape (de Casteljau) */
function splitAt(c, i, u) {
  const N = c.nodes; if (N.length >= MAXN || i < 0 || i >= N.length - 1) return null;
  const P = segOf(c, i), lp = (a, b) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  const Q0 = lp(P[0], P[1]), Q1 = lp(P[1], P[2]), Q2 = lp(P[2], P[3]), R0 = lp(Q0, Q1), R1 = lp(Q1, Q2), Sx = lp(R0, R1);
  if (Sx[1] - N[i].y < MINDY || N[i + 1].y - Sx[1] < MINDY) return null;
  const out = JSON.parse(JSON.stringify(c)), A = out.nodes[i], B = out.nodes[i + 1];
  A.ho = [Q0[0] - A.x, Q0[1] - A.y]; B.hi = [Q2[0] - B.x, Q2[1] - B.y];
  out.nodes.splice(i + 1, 0, { x: Sx[0], y: Sx[1], hi: [R0[0] - Sx[0], R0[1] - Sx[1]], ho: [R1[0] - Sx[0], R1[1] - Sx[1]], sm: true });
  return fixCurve(out);
}
/* a node added on the straight run above the last node: it becomes the new end */
function addOnExt(c, inDb) {
  const N = c.nodes, n = N.length, Ln = N[n - 1]; if (n >= MAXN || inDb - Ln.y < 2 * MINDY || inDb > LIM.hi + 1e-9) return null;
  const sl = extSlope(c), d = inDb - Ln.y, ex = sl * d, out = JSON.parse(JSON.stringify(c));
  out.nodes[n - 1].ho = [ex / 3, d / 3]; out.nodes.push({ x: Ln.x + ex, y: inDb, hi: [-ex / 3, -d / 3], ho: [0, 0], sm: false });
  return fixCurve(out);
}
/* the handles of node i set to the smooth, even tangent through its neighbours (what fits is what is stored) */
function autoHandles(c, i) {
  const out = JSON.parse(JSON.stringify(c)), N = out.nodes, n = N.length; if (i < 0 || i >= n) return fixCurve(out);
  const q = N[i], pv = i > 0 ? N[i - 1] : null, nx = i < n - 1 ? N[i + 1] : null, dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  let tx, ty; if (pv && nx) { tx = nx.x - pv.x; ty = nx.y - pv.y; } else if (nx) { tx = nx.x - q.x; ty = nx.y - q.y; } else { tx = q.x - pv.x; ty = q.y - pv.y; }
  const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
  if (nx) q.ho = [tx * dist(q, nx) / 3, ty * dist(q, nx) / 3]; if (pv) q.hi = [-tx * dist(pv, q) / 3, -ty * dist(pv, q) / 3]; q.sm = true;
  const f = fixCurve(out), H = eff(f); f.nodes[i].hi = H[i].hi.map(r4); f.nodes[i].ho = H[i].ho.map(r4);
  return f;
}
/* the curve as a table (for the saved settings) */
function curveTable(c, step) { step = step || 3; const t = []; for (let v = LIM.lo; v <= LIM.hi + 1e-9; v += step) { const o = curveOut(c, v); t.push({ input: +v.toFixed(1), output: +o.toFixed(2), gain: +Math.min(0, o - v).toFixed(2) }); } return t; }

/* ---------- ramps, merging and rendering (the ramp-length-to-gain-reduction law found earlier) ---------- */
const sigm = v => 1 / (1 + Math.exp(-v));
function s10(u, k) { if (u <= 0) return 0; if (u >= 1) return 1; const a = sigm(-k / 2), b = sigm(k / 2); return (sigm(k * (u - 0.5)) - a) / (b - a); }
const SLOPE_PEAK = k => { const a = sigm(-k / 2), b = sigm(k / 2); return (k / 4) / (b - a); };
function rampsFor(g, speed) {
  if (!g) return { rin: 0, rout: 0 };
  const sp = speed || 1, a = Math.abs(g) / 6; let rin = SIB.R[0] * Math.pow(a, SIB.exp[0]) / sp, rout = SIB.R[1] * Math.pow(a, SIB.exp[1]) / sp;
  const k = SLOPE_PEAK(SIB.k), mi = k * Math.abs(g) / SIB.slew[0], mo = k * Math.abs(g) / SIB.slew[1];
  return { rin: Math.max(rin, mi), rout: Math.max(rout, mo) };
}
function dips(events, curve, o) {
  o = Object.assign({}, CFG, o || {}); const out = [];
  for (const e of events) {
    let g = curveGr(curve, e.rel); if (g > -o.deadzone) { out.push(Object.assign({}, e, { g: 0, out: e.rel, rin: 0, rout: 0 })); continue; }
    g = Math.max(g, o.floorGr); const rp = rampsFor(g); out.push(Object.assign({}, e, { g, out: e.rel + g, rin: rp.rin, rout: rp.rout }));
  }
  return out;
}
function eventCurveAt(ev, t) {
  const g = ev.g; if (!g) return 0;
  if (t < ev.t0) { const r = ev.rin / 1000; return t <= ev.t0 - r ? 0 : g * s10((t - (ev.t0 - r)) / r, SIB.k); }
  if (t <= ev.t1) return g;
  const r = ev.rout / 1000; return t >= ev.t1 + r ? 0 : g * (1 - s10((t - ev.t1) / r, SIB.k));
}
/* soft-minimum merge on a 2 kHz grid; t = 0 is the first sample of the buffer (times of the events are relative to it) */
function gainCurve(events, dur, rate) {
  rate = rate || 2000; const n = Math.ceil(dur * rate) + 1, tau = SIB.tau, acc = new Float64Array(n); let any = 0;
  for (const ev of events) {
    if (!ev.g) continue; any = 1;
    const a = Math.max(0, Math.floor((ev.t0 - ev.rin / 1000) * rate)), b = Math.min(n - 1, Math.ceil((ev.t1 + ev.rout / 1000) * rate));
    for (let i = a; i <= b; i++) acc[i] += Math.exp(-eventCurveAt(ev, i / rate) / tau) - 1;
  }
  const G = new Float32Array(n); if (any) for (let i = 0; i < n; i++) G[i] = acc[i] === 0 ? 0 : -tau * Math.log(1 + acc[i]);
  return { G, rate, n };
}
function applyCurve(x, sr, cv) {
  const y = new Float32Array(x.length), rate = cv.rate, G = cv.G, n = cv.n;
  for (let i = 0; i < x.length; i++) { const u = i / sr * rate, k = Math.floor(u); const g = k >= n - 1 ? G[n - 1] : G[k] + (G[k + 1] - G[k]) * (u - k); y[i] = g === 0 ? x[i] : x[i] * Math.pow(10, g / 20); }
  return y;
}
function curveAtT(cv, t) { const u = t * cv.rate, k = Math.floor(u); if (k < 0) return cv.G[0]; if (k >= cv.n - 1) return cv.G[cv.n - 1]; return cv.G[k] + (cv.G[k + 1] - cv.G[k]) * (u - k); }


/* ---------- listening to the split: the per-bin noise share of analyze({keepMask}) applied to the STFT and put back together (noise + tonal = the original) ---------- */
function decompose(x, p) {                                          // p: { start, end, hop, N, nF, nb, mask }
  const N = p.N, hop = p.hop, nb = p.nb, len = p.end - p.start, w = C.hann(N), plan = C.fftPlan(N), re = plan.re, im = plan.im, half = N >> 1;
  const noise = new Float32Array(len), tonal = new Float32Array(len), norm = new Float32Array(len), zr = new Float64Array(N), zi = new Float64Array(N);
  for (let t = 0; t < p.nF; t++) {
    const c = p.start + t * hop - half;
    for (let n = 0; n < N; n++) { const a = c + n; re[n] = a >= 0 && a < x.length ? x[a] * w[n] : 0; im[n] = 0; }
    C.fft(re, im, plan); const off = t * nb;
    for (let k = 0; k <= half; k++) {
      const m = p.mask[off + k] / 255, nr = re[k] * m, ni = im[k] * m, tr = re[k] - nr, ti = im[k] - ni;
      zr[k] = nr - ti; zi[k] = ni + tr;
      if (k > 0 && k < half) { const j = N - k; zr[j] = nr + ti; zi[j] = -ni + tr; }                // mirror: N(-k) = conj N(k), T(-k) = conj T(k)
    }
    for (let k = 0; k < N; k++) { re[k] = zr[k]; im[k] = -zi[k]; }
    C.fft(re, im, plan);
    for (let n = 0; n < N; n++) { const o = c + n - p.start; if (o < 0 || o >= len) continue; const g = w[n] / N; noise[o] += re[n] * g; tonal[o] -= im[n] * g; norm[o] += w[n] * w[n]; }
  }
  for (let i = 0; i < len; i++) { const g = norm[i] > 1e-3 ? 1 / norm[i] : 0; noise[i] *= g; tonal[i] *= g; }
  return { noise, tonal };
}

VR.eng3 = { decompose, aWeightDb, CENTERS, NB, A_DB, bandMap, analyze, DEF, db10, clamp, SIB, LIM, CFG, thetaOf, weightsFor, tracks, levelsOf, detect, DEF_CURVE, MAXN, MINDY, HMIN, XMIN, CAP, fitHandle, pairScale, pairMax, eff, bezPt, segOf, extSlope, curveOut, curveGr, curveThreshold, curvePath, splitAt, addOnExt, autoHandles, curveTable, fixCurve, rampsFor, dips, eventCurveAt, gainCurve, applyCurve, curveAtT, s10, pct, median3 };
})(typeof self !== 'undefined' ? self : globalThis);
```

## File: vr-render.js

```javascript
/* vr-render.js: preparing clips (phrase splitting, normalising), the random settings, the processing chain (gain, EQ, compressor, expander,
   momentary-LUFS leveler), the sigmoid gain curves, and the order in which every clip and every setting are strung together. */
(function (root) {
'use strict';
const VR = root.VR = root.VR || {};
const C = VR.core, SR = C.SR;

/* ---------- normalising ---------- */
function peakOf(x) { let p = 0; for (let i = 0; i < x.length; i++) { const a = x[i] < 0 ? -x[i] : x[i]; if (a > p) p = a; } return p; }
function normalizeClip(x, sr, o) {
  o = o || {}; const target = o.targetLufs != null ? o.targetLufs : -23, lim = o.peakDb != null ? o.peakDb : -1;
  const lufs = C.integratedLufs(C.makeMeter(x, sr)), pkDb = C.ampDb(peakOf(x));
  let g = lufs > -69 ? target - lufs : 0, limited = false;
  if (pkDb + g > lim) { g = lim - pkDb; limited = true; }
  const k = C.fromDb(g), y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = x[i] * k;
  return { y, gainDb: g, lufs, peakDb: pkDb + g, limited };
}

/* ---------- splitting a long file into phrases at pauses ---------- */
function frameDb(x, sr, hopMs, winMs) {
  const hop = Math.round(sr * hopMs / 1000), win = Math.round(sr * winMs / 1000), n = Math.max(1, Math.floor((x.length - win) / hop) + 1), out = new Float32Array(n);
  for (let j = 0; j < n; j++) { let s = 0; const a = j * hop, b = Math.min(x.length, a + win); for (let i = a; i < b; i++) s += x[i] * x[i]; out[j] = C.rmsDb(s / Math.max(1, b - a)); }
  return { db: out, hop: hop / sr };
}
function splitPhrases(x, sr, o) {
  o = Object.assign({ mode: 'pauses', minPause: 0.45, minClip: 1.0, maxClip: 20, pad: 0.15 }, o || {});
  const dur = x.length / sr;
  if (o.mode === 'whole' || dur < 0.3) return [{ t0: 0, t1: dur }];
  const F = frameDb(x, sr, 10, 20), db = F.db, n = db.length, sorted = C.sortedCopy(db), floor = C.pctSorted(sorted, 0.1), ref = C.pctSorted(sorted, 0.92);
  const thr = Math.max(floor + 8, ref - 35);
  if (ref < floor + 12) return [{ t0: 0, t1: dur }];
  const minFr = Math.round(o.minPause / F.hop), segs = []; let i = 0;
  while (i < n) {                                                  // speech runs separated by pauses of at least minPause
    while (i < n && db[i] < thr) i++;
    if (i >= n) break;
    let a = i, lastLoud = i;
    while (i < n) {
      if (db[i] >= thr) lastLoud = i;
      else if (i - lastLoud >= minFr) break;
      i++;
    }
    segs.push([a * F.hop, (lastLoud + 2) * F.hop]);
  }
  if (!segs.length) return [{ t0: 0, t1: dur }];
  let out = segs.map((s, k) => {                                    // pad into the pauses, but never past their middle
    const prevEnd = k ? segs[k - 1][1] : 0, nextStart = k < segs.length - 1 ? segs[k + 1][0] : dur;
    const t0 = Math.max(0, s[0] - Math.min(o.pad, (s[0] - prevEnd) / 2 + (k ? 0 : o.pad))), t1 = Math.min(dur, s[1] + Math.min(o.pad, (nextStart - s[1]) / 2 + (k < segs.length - 1 ? 0 : o.pad)));
    return { t0, t1 };
  });
  for (let k = 1; k < out.length; k++) if (out[k].t0 < out[k - 1].t1) { const m = (out[k].t0 + out[k - 1].t1) / 2; out[k].t0 = m; out[k - 1].t1 = m; }
  for (let guard = 0; guard < 500; guard++) {                       // merge pieces that are too short into their closer neighbour
    let k = out.findIndex(s => s.t1 - s.t0 < o.minClip && out.length > 1); if (k < 0) break;
    const gl = k > 0 ? out[k].t0 - out[k - 1].t1 : Infinity, gr = k < out.length - 1 ? out[k + 1].t0 - out[k].t1 : Infinity;
    if (gl <= gr) { out[k - 1].t1 = out[k].t1; out.splice(k, 1); } else { out[k + 1].t0 = out[k].t0; out.splice(k, 1); }
  }
  const res = [];
  for (const s of out) {                                            // cut overlong pieces at their quietest point
    let a = s.t0; const b = s.t1;
    while (b - a > o.maxClip) {
      const lo = Math.floor((a + o.maxClip * 0.45) / F.hop), hi = Math.min(n - 1, Math.floor((a + o.maxClip * 0.95) / F.hop)); let best = lo, bv = Infinity;
      for (let j = lo; j <= hi; j++) { const v = db[j] + (db[j - 1] || 0) * 0.5 + (db[j + 1] || 0) * 0.5; if (v < bv) { bv = v; best = j; } }
      const cut = (best + 1) * F.hop; res.push({ t0: a, t1: cut }); a = cut;
    }
    res.push({ t0: a, t1: b });
  }
  return res.filter(s => s.t1 - s.t0 > 0.15);
}

/* ---------- random settings ---------- */
const RANGES = {
  subtle: { gain: 1.5, trim: 1.5, tilt: 1.5, shelf: 1.5, nb: [0, 1], bg: 2.0, bq: [0.7, 1.8], hpf: [0, 70], cp: 0.55, cr: [1.2, 1.8], ct: [-26, -17], ck: [6, 12], ca: [8, 30], cl: [80, 250], ep: 0.45, er: [1.15, 1.6], et: [-52, -45], ea: [2, 8], el: [80, 220], eg: [-6, -12], lp: 0.15, ld: [0.15, 0.35] },
  medium: { gain: 3.5, trim: 2.5, tilt: 3.5, shelf: 3.5, nb: [1, 2], bg: 4.5, bq: [0.7, 3], hpf: [0, 110], cp: 0.8, cr: [1.8, 3.5], ct: [-30, -18], ck: [4, 10], ca: [3, 20], cl: [60, 200], ep: 0.7, er: [1.5, 2.6], et: [-49, -40], ea: [2, 6], el: [60, 180], eg: [-12, -18], lp: 0.3, ld: [0.3, 0.6] },
  bold: { gain: 6, trim: 3.5, tilt: 6, shelf: 6, nb: [2, 3], bg: 8, bq: [0.8, 4.5], hpf: [60, 160], cp: 0.95, cr: [3, 8], ct: [-38, -20], ck: [0, 8], ca: [1, 12], cl: [40, 160], ep: 0.9, er: [2, 5], et: [-46, -34], ea: [1, 4], el: [40, 140], eg: [-18, -30], lp: 0.5, ld: [0.5, 0.9] }
};
function mkSettings(S, seed, o) {
  o = o || {}; const R = C.rng((seed >>> 0) || 1), out = [], mix = o.mix || [0.35, 0.35, 0.30];
  for (let i = 0; i < S; i++) {
    if (i === 0) { out.push({ i: 0, tag: 'original', gain: 0, trim: 0, eq: { hpf: 0, tilt: 0, lo: 0, air: 0, bells: [] }, comp: null, exp: null, lev: null }); continue; }
    const u = R(), tag = u < mix[0] ? 'subtle' : u < mix[0] + mix[1] ? 'medium' : 'bold', P = RANGES[tag], sgn = () => (R() < 0.5 ? -1 : 1);
    const bells = []; for (let b = R.int(P.nb[0], P.nb[1]); b > 0; b--) bells.push({ f: Math.round(Math.exp(R.range(Math.log(150), Math.log(9500)))), g: C.r1(sgn() * R.range(0.4, 1) * P.bg), q: C.r2(R.range(P.bq[0], P.bq[1])) });
    bells.sort((a, b) => a.f - b.f);
    const eq = { hpf: R() < 0.55 ? Math.round(R.range(P.hpf[0], P.hpf[1]) / 5) * 5 : 0, tilt: C.r1(R.range(-1, 1) * P.tilt), lo: C.r1(R.range(-1, 1) * P.shelf * 0.6), air: C.r1(R.range(-1, 1) * P.shelf), bells };
    const comp = R() < P.cp ? { thr: C.r1(R.range(P.ct[0], P.ct[1])), ratio: C.r2(R.range(P.cr[0], P.cr[1])), knee: C.r1(R.range(P.ck[0], P.ck[1])), att: C.r1(R.range(P.ca[0], P.ca[1])), rel: Math.round(R.range(P.cl[0], P.cl[1])) } : null;
    const exp = R() < P.ep ? { thr: C.r1(R.range(P.et[0], P.et[1])), ratio: C.r2(R.range(P.er[0], P.er[1])), att: C.r1(R.range(P.ea[0], P.ea[1])), rel: Math.round(R.range(P.el[0], P.el[1])), range: C.r1(R.range(P.eg[0], P.eg[1])) } : null;
    const lev = R() < P.lp ? { depth: C.r2(R.range(P.ld[0], P.ld[1])), maxUp: C.r1(R.range(3, 8)), maxDown: C.r1(R.range(4, 10)), att: Math.round(R.range(30, 120)), rel: Math.round(R.range(120, 400)), gate: 18 } : null;
    out.push({ i, tag, gain: C.r1(R.range(-1, 1) * P.gain), trim: C.r1(R.range(-1, 1) * P.trim), eq, comp, exp, lev });
  }
  return out;
}
function describeSetting(s) {
  if (!s || s.tag === 'original') return 'original (normalised only)';
  const p = [`${s.tag}`, `gain ${s.gain >= 0 ? '+' : ''}${s.gain} dB`];
  const e = s.eq; if (e.hpf) p.push(`HPF ${e.hpf} Hz`); if (e.tilt) p.push(`tilt ${e.tilt >= 0 ? '+' : ''}${e.tilt} dB`); if (e.lo) p.push(`low ${e.lo >= 0 ? '+' : ''}${e.lo}`); if (e.air) p.push(`air ${e.air >= 0 ? '+' : ''}${e.air}`);
  for (const b of e.bells) p.push(`bell ${b.f} Hz ${b.g >= 0 ? '+' : ''}${b.g} dB Q${b.q}`);
  if (s.comp) p.push(`comp ${s.comp.thr} dB ${s.comp.ratio}:1`); if (s.exp) p.push(`exp ${s.exp.thr} dB ${s.exp.ratio}:1`); if (s.lev) p.push(`leveler ${Math.round(s.lev.depth * 100)}%`);
  return p.join(', ');
}

/* ---------- processing ---------- */
function eqList(eq, sr) {
  const L = []; if (!eq) return L;
  if (eq.hpf) { L.push(C.bqHigh(sr, eq.hpf, Math.SQRT1_2)); }
  if (eq.tilt) { L.push(C.bqLowShelf(sr, 300, -eq.tilt / 2, 1)); L.push(C.bqHighShelf(sr, 3000, eq.tilt / 2, 1)); }
  if (eq.lo) L.push(C.bqLowShelf(sr, 120, eq.lo, 1));
  if (eq.air) L.push(C.bqHighShelf(sr, 9000, eq.air, 1));
  for (const b of eq.bells || []) L.push(C.bqPeak(sr, Math.min(b.f, sr * 0.45), b.g, b.q));
  return L;
}
function applyEq(x, eq, sr) { const L = eqList(eq, sr); return L.length ? C.bqChain(x, L) : Float32Array.from(x); }
function detectorDb(x, sr, i, st) { return 0; }
function compress(x, p, sr) {
  const n = x.length, y = new Float32Array(n), aa = Math.exp(-1 / (Math.max(0.05, p.att) * 1e-3 * sr)), ar = Math.exp(-1 / (Math.max(1, p.rel) * 1e-3 * sr)), pr = Math.exp(-1 / (0.001 * sr));
  const T = p.thr, R = p.ratio, W = p.knee || 0, sl = 1 / R - 1; let e = 0, gs = 0;
  for (let i = 0; i < n; i++) {
    const a = x[i] < 0 ? -x[i] : x[i]; e = a > e ? a : e * pr + a * (1 - pr);
    const L = e > 1e-7 ? 20 * Math.log10(e) : -140, over = L - T; let gr = 0;
    if (2 * over < -W) gr = 0; else if (W > 0 && 2 * Math.abs(over) <= W) gr = sl * (over + W / 2) * (over + W / 2) / (2 * W); else gr = sl * over;
    gs = gr < gs ? aa * gs + (1 - aa) * gr : ar * gs + (1 - ar) * gr;
    y[i] = gs === 0 ? x[i] : x[i] * Math.pow(10, gs / 20);
  }
  return y;
}
function expand(x, p, sr) {
  const n = x.length, y = new Float32Array(n), ao = Math.exp(-1 / (Math.max(0.05, p.att) * 1e-3 * sr)), ac = Math.exp(-1 / (Math.max(1, p.rel) * 1e-3 * sr)), pr = Math.exp(-1 / (0.002 * sr));
  const T = p.thr, R = p.ratio, rng = p.range; let e = 0, gs = 0;
  for (let i = 0; i < n; i++) {
    const a = x[i] < 0 ? -x[i] : x[i]; e = a > e ? a : e * pr + a * (1 - pr);
    const L = e > 1e-7 ? 20 * Math.log10(e) : -140, under = T - L; let g = 0;
    if (under > 0) { g = -(R - 1) * under; if (g < rng) g = rng; }
    gs = g > gs ? ao * gs + (1 - ao) * g : ac * gs + (1 - ac) * g;                 // opening is quick, closing follows the release time
    y[i] = gs > -1e-4 ? x[i] : x[i] * Math.pow(10, gs / 20);
  }
  return y;
}
/* momentary-LUFS leveler: gain follows (target - momentary loudness), measured every 10 ms over a centred 400 ms K-weighted window */
function momentaryLevel(x, p, sr, opt) {
  const meter = C.makeMeter(x, sr), M = C.momentarySeries(meter, 10, 400, true), target = opt && opt.target != null ? opt.target : C.integratedLufs(meter), n = M.length, g = new Float32Array(n);
  const aa = Math.exp(-10 / Math.max(5, p.att)), ar = Math.exp(-10 / Math.max(5, p.rel)); let gs = 0;
  for (let j = 0; j < n; j++) {
    let want = 0;
    if (M[j] > target - (p.gate || 18)) { want = p.depth * (target - M[j]); if (want > p.maxUp) want = p.maxUp; if (want < -p.maxDown) want = -p.maxDown; }
    gs = want < gs ? aa * gs + (1 - aa) * want : ar * gs + (1 - ar) * want; g[j] = gs;
  }
  const y = new Float32Array(x.length), hop = sr / 100;
  for (let i = 0; i < x.length; i++) { const u = i / hop, j = Math.min(n - 1, u | 0), j1 = Math.min(n - 1, j + 1), gd = g[j] + (g[j1] - g[j]) * (u - j); y[i] = x[i] * (gd === 0 ? 1 : Math.pow(10, gd / 20)); }
  return { y, curve: g, lufs: target };
}
function processClip(x, s, sr, o) {
  o = o || {}; const info = { setting: s.i };
  if (!s || s.tag === 'original') return { y: Float32Array.from(x), info };
  let y = Float32Array.from(x);
  if (s.gain) { const k = C.fromDb(s.gain); for (let i = 0; i < y.length; i++) y[i] *= k; }
  y = applyEq(y, s.eq, sr);
  if (s.comp) y = compress(y, s.comp, sr);
  if (s.exp) y = expand(y, s.exp, sr);
  if (s.lev) { const r = momentaryLevel(y, s.lev, sr); y = r.y; info.levCurve = r.curve; }
  const target = (o.targetLufs != null ? o.targetLufs : -23) + (s.trim || 0), l = C.integratedLufs(C.makeMeter(y, sr));
  let mk = l > -69 ? target - l : 0; const pk = C.ampDb(peakOf(y)) + mk; if (pk > -1) mk -= pk + 1;
  const k = C.fromDb(mk); for (let i = 0; i < y.length; i++) y[i] *= k;
  info.makeup = mk; info.lufs = l + mk;
  return { y, info };
}

/* ---------- sigmoid gain curves ---------- */
const SIGK = 10, sgm = u => 1 / (1 + Math.exp(-SIGK * (u - 0.5))), SG0 = sgm(0), SG1 = sgm(1);
function sig(u) { return u <= 0 ? 0 : u >= 1 ? 1 : (sgm(u) - SG0) / (SG1 - SG0); }
/* items: {t0, t1 (s), db, rin, rout (ms)}. The ramp in ends at t0, the ramp out starts at t1; overlapping gains add in dB. */
function gainCurveDb(n, sr, items) {
  const g = new Float32Array(n);
  for (const it of items) {
    if (!it.db) continue;
    const a = it.t0 * sr, b = Math.max(a + 1, it.t1 * sr), ri = (it.rin || 0) * sr / 1000, ro = (it.rout || 0) * sr / 1000, i0 = Math.max(0, Math.floor(a - ri)), i1 = Math.min(n, Math.ceil(b + ro));
    for (let i = i0; i < i1; i++) {
      const w = i < a ? (ri > 0 ? sig((i - (a - ri)) / ri) : 0) : i <= b ? 1 : (ro > 0 ? 1 - sig((i - b) / ro) : 0);
      g[i] += it.db * w;
    }
  }
  return g;
}
function applyGainDb(y, g) {
  const out = new Float32Array(y.length);
  for (let i = 0; i < y.length; i++) { const d = g[i]; out[i] = d === 0 ? y[i] : y[i] * Math.pow(10, d / 20); }
  return out;
}
const DEFAULT_RAMPS = { breath: [60, 120], static: [30, 80], click: [0.5, 2], smack: [1, 4], pop: [3, 20], dropout: [1, 3], noise: [10, 30], sibilant: [4, 12], affricate: [3, 10], fricative: [6, 15], glottal: [15, 30], 'stop-labial': [2, 8], 'stop-coronal': [2, 8], 'stop-dorsal': [2, 8], 'stop-glottal': [1, 4], nasal: [15, 25], liquid: [15, 25], glide: [15, 25], 'click-sound': [1, 4], other: [8, 20] };
function defaultRamps(cat) { const g = VR.ipa.groupOf(VR.ipa.parse(cat).base); return DEFAULT_RAMPS[g] || DEFAULT_RAMPS.other; }

/* ---------- stringing everything together ---------- */
function chooseS(clips, targetMin, gap) { let unit = 0; for (const c of clips) unit += c.dur + gap; return unit > 0 ? Math.max(1, Math.round(targetMin * 60 / unit)) : 1; }
function planSequence(clips, S, o) {
  o = o || {}; const gap = o.gap != null ? o.gap : 0.7, order = o.order || 'phrase', items = [];
  if (order === 'setting') { for (let s = 0; s < S; s++) for (const c of clips) items.push({ clip: c.id, s }); }
  else { for (const c of clips) for (let s = 0; s < S; s++) items.push({ clip: c.id, s }); }
  if (order === 'shuffle') { const R = C.rng((o.seed >>> 0) || 7); for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); const t = items[i]; items[i] = items[j]; items[j] = t; } }
  const dur = {}; for (const c of clips) dur[c.id] = c.dur;
  let t = 0; for (const it of items) { it.start = t; it.dur = dur[it.clip]; t += it.dur + gap; }
  return { items, total: Math.max(0, t - gap), gap };
}

VR.render = { peakOf, normalizeClip, frameDb, splitPhrases, RANGES, mkSettings, describeSetting, eqList, applyEq, compress, expand, momentaryLevel, processClip, sig, gainCurveDb, applyGainDb, defaultRamps, DEFAULT_RAMPS, chooseS, planSequence };
})(typeof self !== 'undefined' ? self : globalThis);
```

## File: chains.json

```json
[{"i":0,"tag":"original","gain":0,"trim":0,"eq":{"hpf":0,"tilt":0,"lo":0,"air":0,"bells":[]},"comp":null,"exp":null,"lev":null},{"i":1,"tag":"bold","gain":-3.4,"trim":1.2,"eq":{"hpf":90,"tilt":1.5,"lo":1,"air":-1.2,"bells":[{"f":678,"g":7,"q":1.89},{"f":3028,"g":4.5,"q":2.14}]},"comp":{"thr":-24.7,"ratio":7.53,"knee":5,"att":9,"rel":142},"exp":{"thr":-41.3,"ratio":2.1,"att":3.8,"rel":100,"range":-22.8},"lev":{"depth":0.6,"maxUp":5.9,"maxDown":7.1,"att":82,"rel":160,"gate":18}},{"i":2,"tag":"medium","gain":3.3,"trim":-0.9,"eq":{"hpf":0,"tilt":0.5,"lo":0.3,"air":1,"bells":[{"f":8561,"g":2,"q":0.78}]},"comp":{"thr":-29.6,"ratio":2.56,"knee":5.2,"att":13.4,"rel":108},"exp":{"thr":-42.1,"ratio":1.83,"att":4,"rel":140,"range":-12.1},"lev":null},{"i":3,"tag":"subtle","gain":-0.7,"trim":-0.2,"eq":{"hpf":0,"tilt":1.3,"lo":0.8,"air":1.5,"bells":[{"f":5926,"g":1.3,"q":1.37}]},"comp":null,"exp":{"thr":-47.5,"ratio":1.34,"att":7.3,"rel":144,"range":-7.9},"lev":null}]
```
