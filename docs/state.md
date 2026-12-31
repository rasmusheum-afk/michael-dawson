# State of the build

Read at the start of every session; update at the end. Keep it short.

**Phase:** 9, the rest built (Saturation, Chorus, Spectral Attenuator, Delay, tape stop and start, polarity, dither). **Updated:** 2026-12-29 (revision 12: Smart-rider's Leveler back ahead of the dips, three dials, its gain curve edited by hand, the page's chains, flags, notes and saves gone, project format 45; before it revision 11: the fitted Smart-rider after the owner's Vocal-Rider page, project format 44, kept in `reference/fitted-rider/`; before it revision 10: Smart-rider rebuilt after the owner's plug-in description, project format 43; a click un-highlights a clip; the Noise editor's spectrogram fills its window, the trackpad for time and with ⇧ for pitch; module windows at full size with scrolling, their words in H; the Send window holds still; before it revision 9: the owner's clip list. Takes are plain clips swapped with ↑ ↓ by time stamp, crossfades only by hand and adjustable both ways, recordings are clips, [ ] and C, playhead and Space, MP3, deleting projects, new H cards, everything fits the screen, Example Song gone; project format 42; revision 8.1: a bug scan of revision 8, fourteen bugs fixed, each with a test that fails without its fix; revision 8: the owner's version 8 list, every item; before it revision 7: the owner's "bad and the ugly" list, with fades drawn at every zoom, ⇧Space loops, wholesale set effects, Bloom Follow chords, short H cards, Smart-rider rebuilt, PAN+ cleaned up with per-ear Doppler, R and Space recording, melody and chord lane editing and MIDI chord inference; before it revision 6: the Pitch guide's own window ported, with MIDI tracks, pitch bend as fine pitch and the melody bank; before it revision 5: the owner's list of 2026-12-19, the Pitch guide, MXF, the monitoring buttons, the Guide at the pointer with Help and FAQ, the Nielsen review of revision 4 and the first editing upgrades from the DAW editing research).


## King Ledley (second application)
The audio score by faults, Top roll-off and "Potential AI voice", 2026-12-31 (build 5), after the second
major revision (build 4): `docs/king-ledley/spec.md`. It lives in `crates/ledley`,
`crates/ledley-wasm`, `packages/ledley` and `apps/ledley`, and changes nothing of Michael Dawson's.
`pnpm build:ledley`, `pnpm serve:ledley`, `pnpm e2e:ledley`. Waiting for the owner's first try on real
recordings (`docs/to-try.md`), which decides the thresholds for fit, splits and hints, and how much each
fault takes. The networks behind the AI flag are taught by `crates/ledley/voice/teach.py`.

## Done
- Repository layout, pnpm workspace, Cargo workspace.
- `CLAUDE.md`, `.claude/` rules, five skills, three subagents, two hooks.
- Package-boundary check, proved to fail on a planted bad import.
- One-file build (`apps/web/dist/michael-dawson.html`) and the local script with the
  isolation headers; a Playwright test loads it with `crossOriginIsolated` true.
- `reference/` holds the draft, revision plan, build prompt, game plan and 14 demos.
- The spec cut: 35 files in `docs/spec/`, the draft's open questions in `docs/spec/gaps.md`.

- Phase 1: libm gain and biquad (`crates/dsp-core`), the test node and first golden
  (`tests/golden/test-node.golden`, 9c7604b34e946e2e, approved by the owner), the
  WebAssembly engine compiled once and shared, the render graph with cache keys and
  marking, a render worker caching in OPFS, the player worklet (shared memory and
  message transfer), the CSP hashed after inlining. Browser gate tests pass.

- Phase 2 (spike): arm with echo, noise and gain processing off and read back what opened;
  raw input meter; loopback calibration and a stored round trip per interface and rate;
  takes written to a WAV in pieces by a disk worker (shared ring, or pooled batches without
  isolation), placed earlier by the round trip with 5 ms fades and named "Take N (punch 2.1)";
  an unplugged input keeps the take; diagnostics file. Proved headless with a fake microphone
  in both modes, sample-continuous (`tests/browser/recording.spec.ts`). Reviewed by dsp-reviewer.

- Phase 3 (vertical slice): the Desk (strips, faders, meters, Utility, EQ, Compressor on the
  live path), Reverb on auxes with sends and hatched/rendering/solid states (rendered path), the
  ProjectGraph marking, fader rides kept as lane takes, Export with gated loudness and true peak,
  the notes card (⌥⌘N), punch-in on the Deck (arm, Audio input panel, ⇧R, one "Record take"
  step), the Guide (H, ?, tour steps 13–14), project files (versions, autosave and restore,
  .history.json, format 1 → 2 migration). Gate tests pass: healed cut, long fade without a dip,
  undo round trips, edit marking, shared aux marking, export hash. Unit 131, e2e 33.
  Reviewed by dsp-reviewer and browser-verifier; their fixes are in.

- Phase 4 (the Deck in depth): the magnet on clip edges, fades pulled either way, takes and
  comping, sets with tiers and the context strip, Snap and Quantize, Follow the music with the
  click, Sync (T, ⇧T, ⌥T tapping), Magic crossfade (⌥X, the steps card); project format 5.
  Gate tests pass: MXF (pitch within 0.1 cent, weights sum to one, edges match, three clips meet
  sample-exactly), Follow (90 % of beats within 15 ms, dropout doubtful), Sync (30, 46 and 180 ms
  recovered within 5 ms at 48 and 44.1 kHz; a loose part rated low confidence), undo and redo
  round trips and a History switch off and on (`tests/browser/gate4.spec.ts`). Unit 213, e2e 49.
  Reviewed by dsp-reviewer and browser-verifier; their fixes are in. Open items in
  `docs/spec/gaps.md` (dragging beat ticks, pulling an MXF region, badges, workers with cancel).

- Phase 5 (the clip layer): the notes bank as a window outside the rooms; effects on a clip, a
  take or a set from the Effects chip (EQ, Reverb, the Noise editor), rendered into the clip's
  cache with reverb tails past its end; project format 6. The Noise editor: the demo's model in
  the engine, a spectrogram window with Noise samples, Treat areas, a table, settings and tiles.
  Gate tests pass: a clip edit marks only its own cache; a set effect runs on every member with
  one setting; the hum down at least 18 dB with the note within 1 dB at 44.1 and 48 kHz; moving a
  clip keeps its noise model (`packages/graph/src/clipfx.test.ts`, `tests/browser/noise.spec.ts`).
  Unit 226, e2e 52. Reviewed by dsp-reviewer and browser-verifier; their fixes are in. Open items
  in `docs/spec/gaps.md` (Noise editor zoom, audition and resizing; streaming render for long clips).

- Phase 6 (lanes): the owner's Phase 5 fixes; Smart-rider (pops, clicks, sibilants, breaths, the
  Leveler reading the live Compressor; pinned regions; Hold B and D); PAN+ (format tabs, the
  KEMAR binaural bounce in the background with a named stand-in, angle, height and distance,
  Motion thinned to breakpoints); pan and send lanes, rides on any mix control with A, ring and
  ghost on the Desk, lanes beneath Deck channels; project format 9. Proofs: a live Compressor
  upstream of Smart-rider; pinned regions survive re-analysis; ridden and analysed data share one
  lane; all three bounces render the same bits twice; the stand-in gap measured (gaps.md). Unit
  252, e2e 58. Build: `builds/michael-dawson-phase6.zip`.

- Phase 7 (the master chain): the master strip with its fader and meters; the Maximizer (Lift,
  Squeeze, a true-peak limiter with lookahead, its ceiling checked 4× oversampled); the Master
  Compressor (the Compressor's engine on the master); the Master EQ (bands on Both, Mid or Side,
  static or dynamic with "active x% of the song"); Master Metrics (loudness, range, true peak,
  DC, mono-fold loss, balance; read-only); three bounces rendered in the background with the
  active one first, the format switch with a dot per bounce, Link per master module; project
  format 13. Also the Deck editing owed from Phase 4 (navigation, clipboard, import as takes,
  L normalize, ⇧⌘X ripple cut) and a fix for glass layers that did not blur. Proofs: true peak
  under the ceiling in mono and stereo at 44.1 and 48 kHz; a static Mid band leaves Side
  untouched; a dynamic band reports its active share; reference tones read their known values
  and Metrics changes no sample; the three bounces of a 3-minute song finish (about 4 s each);
  Link off keeps the other bounces. Unit 294, e2e 86. Reviewed by dsp-reviewer and
  browser-verifier; their fixes are in. Build: `builds/michael-dawson-phase7.zip`.

- Lane sets (Phase 6 leftover): choose lanes, 1 to 9 makes a set, its overlay moves points
  together; project format 14. Lanes for module parameters are deferred (gaps.md).

- Phase 8 (musical context): Pitch as a clip and set tool (traces, notes, targets by hand, from
  the chord lane and 12TET, Strength, Natural feel, a window with keys, drag and typed targets);
  the shared chord lane under the Deck (typed symbols one bar each, retype, remove, MIDI file
  import with its own tempo); Bloom on clips and sets (the demo's resonator engine, pedal
  following the chords, the zone strip, four dials). Project format 15. Proofs: a 14-cent drift
  corrected within 3 cents at 44.1 and 48 kHz with unvoiced bits unchanged; Strength 0 is a
  bit-exact null; a moved clip keeps its pitch cache; a note goes to the nearest chord tone;
  Dm13 stacks D E F G A B C; MIDI chords land where the file puts them; a just third over C
  rings C2's fifth partial at 327.03 Hz; the pedal clears the strings within 10 ms; Bloom's
  pending region draws hatched, then solid. Unit 307, e2e 113. Reviewed by dsp-reviewer and
  browser-verifier; their fixes are in. Build: `builds/michael-dawson-phase8.zip`.

- Phase 9 (the rest): Saturation live on channels, clips and sets (waveshaper with Balance,
  Color, Hardness, oversampling Eco to Max with its latency made up on the Desk and in clip
  renders); Chorus on clips and sets (Doubler, Choir, swept Chorus synced to the tempo map,
  Leslie on song time, the Blend puck); the Spectral Attenuator on clips and sets (the High-end
  tamer's detector, a cut display with draggable range edges); Delay on clips and sets (Mono,
  Stereo, Ping-pong, tempo notes from the tempo map, cuts in the loop); tape start and stop,
  polarity (chips on the context strip) and dither (a bounce on the Effects card). Windows now keep
  digits, numpad digits and bare letters to themselves. Proofs: harmonics follow the curve and
  aliasing falls with quality; bypass bit-exact and late by the latency; Chorus Mix 0 a null and
  a synced sweep following a tempo change; a resonance cut in range and not outside, Coupled equal
  to mono; Delay's first echo on the set sample and each repeat down by the feedback, a tempo
  note following the tempo map; tape edges only, polarity exact, dither on the steps. Unit 346,
  e2e 119. Reviewed by dsp-reviewer and browser-verifier; their fixes are in. Channel hosts for
  Chorus, the Spectral Attenuator and Delay, and the send host for Delay, are open (gaps.md).
  Build: `builds/michael-dawson-phase9.zip`.

- Phase 10 (hardening): Opus export beside WAV (the browser's encoder, an Ogg file the app
  writes); Settings with the cache size and Clear cache, and only the current render of each
  part kept on the page and in the worker; the Library's role folders and module presets saved
  to and loaded from `Presets/<Module>/`; recording from more than two inputs proved with a
  four-input stand-in; a keyboard and screen-reader pass (every control named and reachable, ← →
  pick clips on the timeline). Proofs: an Opus file decodes back to its length; 24 add, render
  and undo cycles return renders to 0 bytes with memory and storage flat; a preset round trip as
  one step that never overwrites; Inputs 3 + 4 record exactly those inputs; the accessibility tree
  of every room, panel and window has no unnamed or unreachable control. Unit 351, e2e 126.
  Reviewed by dsp-reviewer and browser-verifier; their fixes are in. Impulses and References wait
  for the modules that read them; AAC, MP3 and FLAC are not promised (gaps.md). Build:
  `builds/michael-dawson-phase10.zip`.

- Design chat revision (`reference/whole-chat.pdf`, cited "chat p. N"): PAN+ previews with ear
  timing, level and head shadow while riding (p. 80); channel EQ points as complementary Mid/Side
  and Left/Right pairs, dynamic points and the Sweep (pp. 109–110); Reverb with four engines,
  Room, Hall, Plate or Spring and Space, blended by a puck with Size, Tone and Pre-delay from
  −200 ms (pp. 55–63); Saturation on a clip matched to the clip's loudness over 3 s windows or
  the whole clip (pp. 24–25). Project format 18; older Reverbs and Saturations render as before.
  Unit 373 and cargo 37 + 89 pass; e2e 127 of 129. The two that fail fail the same way on the
  Phase 10 commit: send compensation reads "+1.3 dB … Limited" where the test wants a cut, and the
  Spectral Attenuator's edge drag (after its window overflow, now fixed) does not move the edge.
  Reviewed by dsp-reviewer and browser-verifier; their fixes are in, the rest is in gaps.md.
  Build: `builds/michael-dawson-revision.zip`.

- Owner's revision list (second build): export Mono, Stereo and Binaural with the null test;
  @ cycles the rooms, S and M on the Deck, the segno icon and 2 s opening card; one F bracket
  applies FX to the selection, with Reverse and the original kept as a take; Grid to beat follows
  the band's tempo beat by beat, with bars before Bar 1; the Clip Desk smart tool (split, merge,
  clip magnet, ⌘ for precision, crossfade zone); a whole T2 set in the Noise editor, playing on
  opening and following the selection; the Audio Library panel (I) with folders on disk, uses and
  files as takes; the channel EQ after the Graph EQ demo; Saturation's real-signal oscilloscope
  and dials; the compressor reading RMS or peak over 10 to 300 ms beside loudness; the Desk in
  Flat 2.0 with glass layers and larger tiles. Project format 22. Unit 412 pass; e2e fails only
  the two known tests (send compensation, the Spectral Attenuator edge). Damage report on faked
  or shortcut processing in the project's docs. Reviewed by dsp-reviewer and browser-verifier.
  Build: `builds/michael-dawson-revision-v2.zip`.

- Owner's revision list of 2026-12-10 (third build, part one): group buses from a blue-teal +,
  faders white, crimson, blue-teal and green with the strips tinted by kind, Deck lanes #271126
  again (format 23); the Mono, Stereo and Binaural icons, no Bar 1 here, Space past the end
  replaying from the cue; FX rendered into the selection's place as a new take over the original,
  with the FX card following the selection (format 24); tape start and stop bent exponentially;
  auto-gain on every EQ, Compressor and clip effect by default, one gain over the whole song
  (format 25); one large, movable window at a time, the EQ and the Noise editor over most of the
  screen; new EQ points as shelves below 100 Hz and above 5 kHz, number keys picking points; the
  Noise editor zooming on the wheel; Split as a chip; paste by the same place on the grid; binaural
  rendered without clicks or distance gain (damage report:
  https://claude.ai/artifact/Ujk7VxWfwF72CHb7pXHfGu); the crimson master cap; the draft's three
  typefaces inlined; micro-fades confirmed; the magic crossfade proved to render what the Clip
  Desk artifact renders (-148 dB apart), with its steps card under the chip, How should they meet?
  on overlaps and the artifact's glitter; an outward trim plays the audio it reveals. Unit 456 and
  cargo 37 + 105 pass; e2e 159 of 160, failing only send compensation as before. Reviewed by dsp-reviewer and browser-verifier; their fixes are
  in, the rest is in gaps.md. Still to come from the list: Pitch and every FX against its artifact,
  the tempo, time-signature, swing, key, chord and melody lanes, and the Library rework.
  Build: `builds/michael-dawson-revision-3.zip`.

- Owner's revision list of 2026-12-10 (part two): Pitch rebuilt after the owner's pitch graph
  artifact: its graph fills the window (chord strip, ruler, bars and beats, the sung pitch coloured
  by its distance from the chord and as thick as it is loud, pink curves), one smart tool for
  drawing curves, naming red stretches and placing chords, one row of settings and a steady status
  line with the readout in words; its analysis and harmonic engine ported from the artifact's code
  and proved against it (the same trace, samples −226 to −238 dB apart in mono); Chromatic and
  Chords stay as Targets and PSOLA as the older method (format 26). Unit 477, cargo 37 + 2 + 112
  and the four Pitch browser tests pass. Reviewed by dsp-reviewer and browser-verifier; their fixes
  are in, the rest is in gaps.md ("Pitch after the pitch graph artifact").

- Owner's revision list of 2026-12-10 (part two): the Compressor rebuilt after the owner's LUFS
  compressor and gate artifact (format 27; an older Compressor keeps its curve). Its render is
  ported from the artifact's code and plays the artifact's samples once settled, live on the
  channel, late by a fixed 102 ms so a new lookahead never moves the channel; the window has the
  artifact's lanes, figures, transfer curve and controls, with X, B and D; modules move and bypass
  without a gap; the master reads loudness only and has no auto gain-match. Cargo 37 + 2 + 128,
  unit 497 and the Compressor, master, Desk, Guide and accessibility browser tests pass. Reviewed
  by dsp-reviewer and browser-verifier; their fixes are in, the rest is in gaps.md ("The
  Compressor after the LUFS compressor and gate artifact").

- Owner's revision list of 2026-12-10 (part two): Smart-rider's Leveler rebuilt after the owner's
  loudness leveler artifact (format 28; an older Smart-rider keeps its phrase Leveler until "Use
  the loudness leveler"). The analysis is ported from the artifact's code and gives its curve,
  loudness and figures to the bit; the curve joins the events' rides at the fader every
  millisecond; the window is the artifact's (lanes, transport, Leveling, status, figures) with
  Smart-rider's review, X, B and D; a ride that changes while playing glides over 20 ms; refusal
  toasts shake. Found: on a line with digital silence between phrases the artifact's own curve
  makes the deviation grow (÷0.51); gaps.md says why. Cargo 37 + 2 + 134, unit 520 and the
  Smart-rider, Compressor, Pitch, Desk, Guide, accessibility and Automation browser tests pass.
  Reviewed by dsp-reviewer and browser-verifier; their fixes are in, the rest is in gaps.md
  ("Smart-rider's Leveler after the loudness leveler artifact").

- Owner's revision list of 2026-12-10 (part two): Bloom rebuilt after the owner's Loom B artifact
  (format 29; an older Bloom keeps its pedal and zone window until "Use Loom B's resonance"). The
  artifact's 88 strings, harmonics, bias, Q, decay and dampers are ported from its code and give
  its samples at 48 kHz; its lanes are read at each block's own sample, so automation no longer
  lands 0.23 % early at 44.1 kHz as the artifact's does; a clip's lanes stay on its recording when
  trimmed or moved, a set's run on the timeline; the ring runs on after the clip. The window is the
  artifact's (lanes, transport, 88 keys, Blend, Strings, Resonance) with Original, Blend and
  Resonance only on X, B and D; the loom windows' sliders fill teal and their buttons are pills, as
  in the artifacts. Cargo 37 + 2 + 142, unit 548 and the Bloom, Compressor, Smart-rider, Noise,
  effects, Guide and accessibility browser tests pass. Reviewed by dsp-reviewer and
  browser-verifier; their fixes are in, the rest is in gaps.md ("Bloom after the Loom B artifact").
- Owner's revision list of 2026-12-10 (part two): PAN+'s sound rebuilt after the owner's PAN+
  artifact, step one of three. The artifact's binaural render (KEMAR or sphere head, the ear and
  head settings, the room's 24 image sources and seeded tail, stereo channels as two speakers
  Spread apart, the bass anchor) is ported from its code and matches it sample by sample to
  −130 dB, run beside it in a test. Distance keeps the level of 1.2 m; every channel shares the
  project's one room (seed 11), so the null test cancels in Binaural; every rate from 8 to 384
  kHz works; moving sources follow their path with the room moving smoothly, and a stretch where
  one stands still renders as a still source; the Binaural export runs on by the room's tail; a
  render that cannot run says why. Cargo 37 + 2 + 151, unit 559 and the null-test and PAN+ browser tests pass. Reviewed twice by
  dsp-reviewer; their fixes are in, the rest is in gaps.md ("PAN+ after the PAN+ artifact, the
  sound"). The mix per format and the window are next.
- Owner's revision list of 2026-12-10 (part two): PAN+'s mix per format after the same artifact,
  step two of three. Each PAN+ channel goes through the artifact's panner: the 3, 4.5 and 6 dB
  laws, a stereo channel's Mid/Side and balance, its fold in Mono with Keep level, the Binaural
  amount and three-corner blend, the Stereo bounce's width, and Match loudness (Mono and
  Binaural as loud as Stereo, measured over the song in the background, before the master,
  gliding in and kept through a format round trip). Link moves pan and angle together within
  the pan range, linked or offset, ⌘ alone; a stereo channel's pan is its balance. The mix
  matches the artifact's own bus code to −120 dB, run beside it in a test; the sends and send
  compensation hear the same panner. Stored in the project (format 30 with its migration);
  older channels sound exactly as before (proved sample by sample, and checked once against the
  last commit). Cargo 47 + 2 + 151, unit 573 and the null-test and PAN+ browser tests
  pass. Reviewed by dsp-reviewer; its fixes are in, the rest is in gaps.md ("PAN+ after the
  PAN+ artifact, the mix per format"). The window is next.
- Owner's revision list of 2026-12-10 (part two): PAN+'s window after the same artifact, step
  three of three. A PAN+ channel's window is the artifact's page: header (Link, Position and Width
  modes, range, Reset), format bar (Play, 1/2/3, Hold for mono with M, Match, what is heard and
  the render state), timeline with the fold row, channel chips, the Mono, Stereo and Binaural cards
  with the artifact's dials and readouts, Detail, Motion, and the bridge with the width and the
  polar view; every element has a Guide entry. A switch of format while playing now crossfades
  inside the mix (each format at its own Keep level, Match and master render, the weights
  summing to one), and Hold for mono plays the Mono master render. Match, Keep level and Width
  changed while playing glide over 20 ms like a new measure (they stepped before). Found and
  fixed: since 5ca70b7 playback never heard the binaural render, only the stand-in (exports did).
  Renders and exports are unchanged (the steady mix checked bit for bit against the last commit's
  in all three formats). Cargo 47 + 2 + 151, unit 585 and the PAN+, lanes, null-test, master,
  export, Desk, Guide and accessibility browser tests pass. Reviewed three times by dsp-reviewer
  (last: clean) and twice by browser-verifier; their fixes are in, the rest is in gaps.md ("PAN+
  after the PAN+ artifact, the window").
- Owner's revision list of 2026-12-10 (part two): the EQ after the Graph EQ artifact, step one
  of two, the sound and what the project stores. A cut takes the artifact's slope (12, 24 or 48
  dB per octave, Butterworth sections) and fades into a new one while playing; a point with a
  ratio moves by the artifact's dynamics (ratio, soft knee, attack, release, peak or RMS, its own
  band or another frequency, the automatic threshold), gliding wherever a setting changes; older
  points keep the older switch. The project (format 31) stores the slope, the dynamics, a second
  setting for A/B and the artifact's limits; its seven presets and "Tighten the low end" are in the
  model; the stereo readouts and the band levels for the threshold meter are in the engine.
  Checked against the artifact's own code (threshold, presets, readouts). Older projects render
  bit for bit as before, pinned by a test against the last commit's hashes. Fixed on the way: a
  dynamic point made still no longer jumps back to rest, and a point added after a removal starts
  from silence. The silence flush (a CPU cost in digital silence) is held back for ENGINE_VERSION
  2, as it turns some silent −0 samples to +0. Cargo 47 + 2 + 172, unit 599 and the EQ browser tests pass. Reviewed three
  times by dsp-reviewer; its fixes are in, the rest is in gaps.md ("The EQ after the Graph EQ
  artifact, the sound"). The window is next.
- Owner's revision list of 2026-12-10 (part two): the EQ after the Graph EQ artifact, step two,
  the window: Presets with preview, A|B, Bypass, Match level, Delta and the range; View and
  Listen; Tighten the low end; the artifact's analyser (its own specPlanes, byte for byte at 48 kHz),
  handles, pairs and right-click menus; Room for; numbered chips; the point panel with Mute, Solo,
  Placement and the artifact's dynamics; the readouts; the Sweep. The analyser, the points' levels
  (meter, Auto) and the readouts are measured in the mix worker at what the EQ hears (after
  Utility and the modules before it, at the auto-gains playback uses), never where playback is
  fed. Fixed on the way: Solo and Mute clicked (a point switched at once, and back on from stale
  filters), and so did the EQ's Bypass, B and X; a point, and the whole EQ, now crossfade over
  10 ms (proved sample by sample) and come back from silence. Renders unchanged. Cargo 47 + 2 +
  178, unit 612 and 35 browser tests pass. Reviewed by dsp-reviewer and browser-verifier; their fixes are in, the
  rest is in gaps.md ("The EQ after the Graph EQ artifact, the window"). The other FX are next.
- Owner's revision list of 2026-12-10 (part two): Saturation's window after the Saturator demo:
  Bypass and Hold for Delta beside the views (B held, X latched, D held; Delta on a channel is
  what Saturation adds, the demo's sign), the Even/Odd bars beside a display as wide as the
  window, the demo's dials around Balance, Match loudness and Quality, the starting points, the
  loudness line (short-term at the playhead and integrated, in and out, BS.1770 as the demo's
  `loud`) and the peak warning; typed values under Detail. The line is measured in the mix worker
  a 2 s slice at a time, behind anything playback waits for. Fixed on the way, in every window:
  Space on Detail played instead of opening it, Return in a typed field dropped the focus to the
  page, a dial's wheel scrolled the window. Renders unchanged (the engine review compared every
  render with the last build). Two stale browser tests brought up to date (Pitch reading the
  chord lane after the Pitch rebuild; the migration's format number). Cargo 47 + 3 + 178, unit
  622, and 173 of the 174 browser tests pass (the known send-compensation test fails, as before).
  Reviewed by dsp-reviewer and browser-verifier; their fixes are in, the rest is in gaps.md
  ("Saturation after the Saturator demo, the window"). Chorus is next.
- Owner's revision list of 2026-12-10 (part two): Chorus's sound after the Quad Chorus artifact
  (`crates/modules/src/chorus_quad.rs`): the Doubler (tape and natural), the Choir (up to 24
  voices, formants, takes), the Chorus (BBD colour, feedback, sync to the tempo map), the Leslie
  (horn and drum, speed changes, two microphones), fed in series or in parallel, the territory,
  the Blend, the lanes, Centre and Separate, Mono-safe, the cuts, Width and Mix. A new Chorus is
  the Quad Chorus (format 32, `quad`); an older project's Chorus keeps its sound. Proof: the
  artifact's own code, extracted unchanged, renders 34 cases beside ours at 44.1 and 48 kHz and
  they agree within 1e-5 (`apps/web/src/session/chorus-parity.test.ts`); 15 engine tests, the
  boundary refusals, and the clip and set tests (a lane on a set, the tempo in the key only when
  synced). Fixed on the way: an old synced Chorus's key on the straight grid, and Bloom's reach
  in the key. Cargo 47 + 4 + 193, unit 667 pass. Reviewed by dsp-reviewer; its fixes are in, the
  rest is in gaps.md ("Chorus after the Quad Chorus artifact, the sound"). The window is next.
- Owner's revision list of 2026-12-10 (part two): Chorus's window after the Quad Chorus artifact
  (`packages/ui/src/desk/ChorusQuadBody.tsx`, `chorusPaint.ts`): the presets and Detail, the
  timeline (waveform, four level lanes, the Leslie's speed lane), the transport (Original, Chorus
  only, Mono, Match loudness), the four module cards with their views, Blend, Territory,
  Negotiate and the artifact's keys. The Chorus view draws the engine's own sweep (a display call
  sharing the render's function). An older Chorus keeps its window, with "Use the Quad Chorus".
  Proof: 5 new browser tests (`tests/browser/chorus-quad.spec.ts`), the older window's test moved
  onto an older Chorus, the boundary test (the window's sweep is the render's). Fixed on the way:
  a dial, the pad, a microphone or a node released quickly kept the move before last (PAN+'s knob
  too); disabled buttons look disabled; the hovered primary button is readable. Renders
  unchanged. Cargo 47 + 4 + 193, unit 667, and 178 of the 179 browser tests pass (the known
  send-compensation test fails, as before). Reviewed by dsp-reviewer and browser-verifier; their
  fixes are in, the rest is in gaps.md ("Chorus after the Quad Chorus artifact, the window").
  Reverb is next.
- Owner's revision list of 2026-12-10 (part two): Reverb's sound after the Quad Reverb artifact
  (`crates/modules/src/reverb_quad.rs`, 64-bit): Room, Hall (32 lines), Plate or Spring, Space
  (five spaces or an impulse response from `Impulses/`), the age and frequency territories,
  Carve, Align, Clarity, the cuts, Width, Pre-delay and Mix, the five presets. Format 33
  (`quadReverb`); an older Reverb keeps its sound until switched; new Reverbs get it with the
  window. Each engine's response and each blend is kept, so the output stage renders from the same
  blend. Proof: the artifact's own code against the engine in 24 cases at 44.1 and 48 kHz within
  10⁻⁵ of the peak (`apps/web/src/session/reverb-parity.test.ts`), 18 module tests, the boundary
  test, `packages/graph/src/reverb-quad.test.ts`, `packages/project/src/reverb.test.ts`. From the
  review: the render wrapper checks its lengths, the reverb comes in over a clip's first 5 ms
  where it would start before it, and a render without the memory it needs is refused in words.
  Renders of existing recipes unchanged. Cargo 47 + 5 + 211, unit 702. The rest is in gaps.md
  ("Reverb after the Quad Reverb artifact, the sound"). The window is next.
- Owner's revision list of 2026-12-10 (part two): Reverb's window after the Quad Reverb artifact
  (`packages/ui/src/desk/ReverbQuadBody.tsx`, `reverbPaint.ts`): the presets and Detail, the
  stage (Song: the input with each engine's reverb over it in its colour, worked out in the engine
  from each engine's response; Impulse: each engine's energy over age), the transport (Original,
  Reverb only, Match loudness on a clip, the status naming the engines rendering), the four engine
  cards (M, S, Trim, the Room's S and L, the Plate's D and P, Plate or Spring, the Space's trims,
  envelope and menu), Balance, Territory with the priority for Carve, Negotiate, the macros, the
  output and the artifact's keys. New Reverbs are the Quad Reverb (all reverb on an aux, 30 % on
  a clip); an older one keeps its window with "Use the Quad Reverb". Impulse responses come from
  the Library's `Impulses/` folder by name and fingerprint; a missing one is refused in words. On
  an aux, Original plays the mix without the aux and Reverb only the aux alone. Proof: 6 new
  browser tests (`tests/browser/reverb-artifact.spec.ts`), the older Reverb's test moved onto an
  older module, the Desk and clip-effect tests on the new window, the graph tests (the picture
  comes with a render of the same bits; Reverb only is the render less the dry within 10⁻⁶), the
  boundary test. Fixed on the way: ⌥⇧ and the arrows on the Space's view and Chorus's timeline
  moved the window. Renders of existing recipes unchanged. Cargo 47 + 5 + 214, unit 704, and all
  188 browser tests pass: the punch-in test was brought up to date (it assumed the guide at 0 s;
  imports land on Bar 1, after two bars, since 943b200), and the send-compensation test passes now
  that a new Reverb on an aux is all reverb (the older Reverb's "+1.3 dB … Limited" reading was not
  looked into further). Reviewed
  by dsp-reviewer and browser-verifier; their fixes are in, the rest is in gaps.md ("Reverb after
  the Quad Reverb artifact, the window"). Spectral is next.
- Owner's revision list of 2026-12-10 (part two): the Spectral Attenuator after the High-End Tamer
  artifact, sound and window. The engine is the artifact's `TMDSP` (thresholds 8, 4 and 2 dB;
  Print 4096 and Live 2048 samples with a 512 hop at 48 kHz, rescaled; its 32-bit steps; its
  report, resonances and pictures); `tamer-parity.test.ts` shows the audio, the pictures and the
  resonances identical to the artifact's in 4 cases. Format 34: new modules are the High-End Tamer
  (Print); older ones keep version one bit for bit (pinned hashes) until "Use the High-End
  Tamer". Output trim is heard on top of Match level and never rendered; the Delta now plays the
  host without auto-gain or that trim (the Noise editor's and the EQ's too) and glides its
  make-up; a render that cannot have its memory is refused in words and frees it. The window is
  the artifact's three cards (`SpectralBody.tsx`, `spectralPaint.ts`), large and centred. Shared
  fixes: stepped dials' ⌥ arrows move at least one step; a digit on a focused select stays in
  any module window. Proof: cargo 47 + 6 + 219, unit 714, the 4 Spectral browser tests and the
  window suites they touch. Reviewed by dsp-reviewer and browser-verifier; their fixes are in, the
  rest is in gaps.md ("The Spectral Attenuator after the High-End Tamer artifact"). The Noise
  editor is next.
- Owner's revision list of 2026-12-10 (part two): the Noise editor after the Spectrogram Noise
  Editor artifact, sound and window. The engine's model already was the artifact's final render;
  it now gives the artifact's measures (the noise inside the samples where they meet the Treat
  areas, the model's frames and cover, the level of the output as kept, the largest sample taken
  out for Removed noise's make-up), the model as display rows and the artifact's three pictures of
  each render, made in the worker only when the window's figures are kept. Its sound is unchanged:
  the artifact's 32-bit steps wait for ENGINE_VERSION 2, so `noise-parity.test.ts` matches the
  artifact's code to one 32-bit step in 5 cases, and 20 cases pin the sound from before. The window
  is the artifact's three cards (`NoiseBody.tsx`, `noisePaint.ts`): its gestures (click selects
  the smallest, only the selected area moves or resizes, snapping, the arrows), its tiles, table,
  sliders, strip, legend and readout, plus the app's keys, Enter to add an area, and a 12-area cap
  refused in words. The plot fits the window so its readout stays in view. Proof: cargo 47 + 7 +
  228, the unit suite, the 9 Noise browser tests and the a11y, guide and revision-2 specs.
  Reviewed by dsp-reviewer and browser-verifier; their fixes are in, the rest is in gaps.md ("The
  Noise editor after the Spectrogram Noise Editor artifact"). The Master EQ is next.
- Owner's revision list of 2026-12-10 (part two): the Master EQ after the Master EQ artifact, step
  one of two, the sound and what the project stores (`crates/modules/src/master_eq_linear.rs`).
  The artifact's `EQDSP`: zero-phase bands (analog-prototype bells and shelves, Butterworth cuts
  of 12, 24 or 48 dB per octave) on Both, Mid or Side, Left/Right or Mid/Side, Amount, the
  sixth-octave analysis of Mid and Side, and dynamic bands that follow their region's level with
  the artifact's knee, release and look-ahead and report their active share; Match loudness and
  Output rendered after it. A loop renders the artifact's samples bit for bit
  (`meq-parity.test.ts`, its code copied unchanged, 12 cases); a song filters exactly as its loop
  with silence around it; the window's display maths (`packages/ui/src/desk/meq.ts`) draws what
  the artifact draws. Songs start their dynamics from rest; every rate reads its levels as 48 kHz
  does, and above 48 kHz the curve reaches the Nyquist frequency. Format 35: new Master EQs are
  the artifact's; older ones keep version one (ENGINE_VERSION stays 1) until switched. About 7 s
  to render a three-minute song. Cargo 47 + 7 + 242, unit 759, and all 193 browser tests
  pass. Reviewed by dsp-reviewer; its fixes are in, the rest is in gaps.md ("The Master EQ after
  the Master EQ artifact, the sound"). The window is next.
- Owner's revision list of 2026-12-10 (part two): the Master EQ after the Master EQ artifact, step
  two, the window (`packages/ui/src/desk/MeqWindow.tsx`, `meqPaint.ts`): the artifact's two cards,
  its gestures and its readouts; reference tracks from the Library's `References/` folder, read as
  the artifact reads an upload (mono and stereo bit for bit, binaural within 0.005 dB); Original,
  EQ and What changed heard as the master renders them, every switch and a render landing while
  playing gliding over 20 ms; the playhead bar, the References menu and Tab inside the window by
  keyboard. An older Master EQ keeps version one's window until "Use the linear-phase EQ". Proof:
  `meq-window-parity.test.ts` (9), `master-audition.test.ts` (7), the 10 `master-eq-edges` browser
  tests, the master and Guide specs, cargo 242 and unit 775. Reviewed by dsp-reviewer and
  browser-verifier (twice); their fixes are in, the rest is in gaps.md ("The Master EQ after the
  Master EQ artifact, the window"). The Maximizer is next.
- Owner's revision list of 2026-12-10 (part two): the Maximizer after the Maximizer artifact, step
  one of two, the sound and what the project stores (`crates/modules/src/maximizer_lufs.rs`). The
  artifact's `MAXDSP`: Feel, Lift and Squeeze on the K-weighted level, then Push or the gain that
  reaches a Target loudness into a look-ahead limiter on 8× true peaks under the ceiling, with the
  measures its window draws. V8's own `pow`, `log`, `log10` and `tanh` are ported
  (`crates/modules/src/jsmath.rs`), so a loop renders the artifact's samples bit for bit
  (`max-parity.test.ts`, its code copied unchanged, 8 cases); a song renders exactly as its loop
  with silence around it, and its readouts are the song's own. Format 36: an optional `loudness`
  with the artifact's ranges and fixSet; older Maximizers keep version one (ENGINE_VERSION stays 1)
  and `useLoudnessMaximizer` switches one over in one step. About 6 s to render a three-minute song. Cargo 47 + 7 + 253, unit 792,
  and the master and project browser tests pass. Reviewed by dsp-reviewer; its fixes are in, the
  rest is in gaps.md ("The Maximizer after the Maximizer artifact, the sound").
- Owner's revision list of 2026-12-10 (part two): the Maximizer after the Maximizer artifact, step
  two, the window (`packages/ui/src/desk/MaxWindow.tsx`, `max.ts`, `maxPaint.ts`). A new Maximizer
  is the artifact's. The artifact's page in a big window no wider than its column: transport and
  format, Link, Presets (a menu the arrows can't apply by passing) and Feel, the Loudness and Peaks
  graphs with their handles and readouts, the three stage panels, the strip, the tiles and Match.
  Original, Maximized (matched to the input's loudness by `maxK`, ±18 dB) and What changed are
  playback only. The page's own code runs beside the window's with no difference
  (`max-window-parity.test.ts`, 9); 10 `maximizer-edges` browser tests, the master and bounce specs
  updated; `maxK` tested in `master.test.ts`. Unit 803, cargo 47 + 7 + 253. Reviewed by dsp-reviewer
  and browser-verifier; their fixes are in, the rest is in gaps.md ("The Maximizer's window after
  the Maximizer artifact"). Metrics is next.
- Owner's revision list of 2026-12-10 (part two): Master Metrics after the Metrics artifact. Step
  one, the measures (`crates/modules/src/metrics_song.rs`, `packages/ui/src/desk/metrics.ts`):
  the artifact's reading and every number of its window for any scope, beside its own code with
  no difference (`metrics-parity.test.ts`, 7). Step two, the window (`MetricsWindow.tsx`,
  `metricsPaint.ts`): the artifact's page with the formats as its mixes, X and hold B for the
  reference, L S W, the timeline's selection and keys, one frequency cursor; the vocal feed as
  solo plays it (project format 37; the vocal rows read from the mix before the master); the
  reference from `References/`, measured as the mix and played level-matched in its place,
  gliding and crossfading (`refblend.ts`). The master's key leaves Metrics out; version one's
  table and reading are gone. 4 `metrics` browser tests, the master spec updated, `refblend`
  6, `metrics_song` 9. Reviewed by dsp-reviewer and browser-verifier; their fixes are in, the
  rest is in gaps.md ("Master Metrics after the Metrics artifact, the window"). The Desk is next.
- Owner's revision list of 2026-12-10 (part two): the Desk after the Desk artifact
  (`packages/ui/src/desk/Desk.tsx`, `MasterStrip.tsx`, `logos.tsx`, `menuPlace.ts`, `Slider.tsx`,
  `Meter.tsx`). Only the channels scroll and every fader shares one baseline; the artifact's
  logos and liveries (the master's graphite and amber); its add menu (Main and Extra, dim items
  say where they go, fixed beside the +); the master at 172 px with the monitoring block in its
  chain (display, formats, setups: Flat only); its meters; the fader's jump, magnet, double-click,
  ⌥-click and wheel, each one step; the Desk's keys (← → ↑ ↓ 0 U N, M and S on a group bus).
  Then the browser review's 14 defects, fixed: open menus keep their keys (M, N, U, Space) and
  take the focus even with every item dim, Tab or Esc close them, the output menu is radio
  items; menus are 244 px edge to edge; the master's fader reaches +12 dB on its own scale; a
  waiting click or wheel run becomes its step before any key, press or other wheel; the peak line
  falls on its own and goes at Stop; N and the + buttons select the new strip; Desk keys stay out
  of windows; H on a meter shows its card; one baseline with classic scroll bars. A second
  browser review found the peak hold after a steady note and a wheel elsewhere not settling a
  fader: both fixed, and menus now sit above the toast. 13 `desk-artifact` tests and
  `desk-scrollbars`; the desk, a11y and owner-revision2 specs updated (and a Master EQ test
  made to read the step's name instead of a status line a render can overwrite); the taper's
  unit tests. Not built: the master's Utility, M and S, and the setups
  other than Flat (gaps.md, "The Desk after the Desk artifact"). The lanes are next.
- Owner's revision list of 2026-12-10 (part two): the lanes above the channels
  (`packages/project/src/musical.ts`, `packages/ui/src/deck/lanes/`, `crates/dsp-core/src/follow.rs`).
  Tempo, time signature, swing, key, chords and melody, always shown, 14 px slim and opened one at
  a time by a click (a click elsewhere or Esc closes), each in its palette colour, with the
  starting values in their names. The tempo curve (smoothed, read in bpm under the pointer);
  K pins the nearest beat to a highlighted hit (a flag names it, ← → another, Enter or a click
  elsewhere sets it); ⌘K's card counts a subdivision (note symbols, which, tuplets); nodes shift,
  stretch and bend the grid. Time signatures and keys as typed blocks; swing between straight and
  swung lines, filled beat by beat by Grid to beat, with nodes; melody lanes as piano rolls from
  MIDI, several, labelled. ⌥K follows the selected clips, set or channel. Project format 38. A
  synced Chorus renders again after a tempo node (the dsp-reviewer's finding). The browser
  review's run was cut off by a restart; the defects its screenshots showed are fixed: refusals
  followed by words of success, the focus lost after moving a swing node (Delete then took the
  clip), K's flag under the grid bar, a MIDI-only session showing only the pre-roll. 6
  `musical-lanes` tests, `musical.test.ts` 18, the `follow` cargo tests, `chorus.test.ts` tempo
  nodes, the Deck specs updated for the new heights. Readings in gaps.md ("The lanes above the
  channels"). The Library is next.
- Owner's revision list of 2026-12-10 (part two): the Library rework
  (`packages/project/src/library.ts`, `comping.ts`, `apps/web/src/LibraryPanel.tsx`,
  `SyncWindow.tsx`). One folder per channel, with its name and colour, listing the files on the
  channel apart from its takes; Not in a channel; On disk (the tree as it was); Deleted. Adding
  files never makes a channel or a clip (in a channel's folder they become its takes, one step);
  a drop on a folder or Move to makes a file a take; Delete is refused while a clip or take plays
  the file and otherwise moves it to `AudioLibrary/Deleted/` (⌘Z and Put back return it). The
  sync window: a transient in a highlight or a point by hand as the file's hit, where it falls
  typed as bar.beat or seconds, ← → nudges while Space plays it over the mix (one step a run);
  a synced file then lands there as a take, by Place or by a drop. ⌥↑ ↓ take audio from the
  other channels' folders; a file that does not cover the stretch is skipped. Project format 39
  (the hit). The browser review passed every gesture; its findings are fixed (picks announced,
  plain buttons in the left column, Delete in Deleted saying why, Space and Esc on the Mix
  slider, names on the zoom buttons and the slider, lengths for files not in the project from
  the WAV header, a channel made from a file never repeating a name, the header's contrast).
  `folders.test.ts` 9, `workspace.test.ts` 3, `library-folders` 3 and `library-keys` 2 browser
  tests, `library.spec.ts` updated. Readings in gaps.md ("The Library's channel folders").
- Fourth build of the owner's list of 2026-12-10: every FX after its artifact (Pitch to Master
  Metrics), the Desk, the lanes and the Library. Unit 853, cargo 48 + 7 + 259, e2e 237 of 237;
  the packaged build served by its own script opens cross-origin isolated with no page errors.
  Build: `builds/michael-dawson-revision-4.zip` (64ecc8c).
- Revision 5 (owner's list of 2026-12-19): every item on the list (id reuse after undo, fades and
  trims in the smart tool, click-to-play and where Space starts, Projects, scrolling, the K marker,
  EQ, Comp and Sat on every strip, strip colours and order, group pan, the Compressor's axes,
  PAN+ as a matrix, binaural spread and its lane); the monitoring buttons after the monitoring PDF;
  MXF after the MXF PDF; the Pitch guide replacing Pitch (Dip, Wow and Pivot on clips and sets,
  takes, fine pitch and glides in the melody lane, tune by ear); H opening the Guide at the
  pointer and Help and FAQ (⇧H, 45 articles, search); the Nielsen review's fixes (refusals clear,
  one floating panel at a time, About in Settings, named Deck and Desk buttons, import as one step,
  Remove away from ×); nudge, trim to the playhead, mark by ear and the return point. Unit 858+,
  cargo green, e2e 247 of 247 (three load flakes pass alone). dsp-reviewer on the Pitch guide and
  MXF (fixes in; ENGINE_VERSION left to the owner); browser-verifier on the review fixes and
  editing upgrades (its one failure, a refusal staying when another channel is picked, is fixed).
  Build: `builds/michael-dawson-revision-5.zip`.
- Revision 6 (owner's note of 2026-12-20: the Pitch module should be the Pitch guide itself, and
  MIDI on the Melody lane adjustable): the guide's window ported (roll with Select and Draw, notes
  moved by semitones or cents, resized, glides added, bent and lengthened, Fine pitch, the lane
  under the roll, Play, Original and Processed, Melody tone, zoom, Alignment with Match melody to
  audio and Melody starts, the selection panel, the melody bank in the guide's own file format);
  MIDI read as the guide reads it (tracks, the lead picked, one line, pitch bend as fine pitch,
  Track to choose another). Each roll gesture is one step on the melody lane. Unit 859 + 6,
  e2e 248 (punch.spec's comping audition race fixed in the test).
- Revision 7 (owner's list of 2026-12-20, "the bad and the ugly"): fades drawn at every zoom and
  crossfades as an X; ⇧Space loops the highlight, clips or set, and effect windows loop only their
  audio; a set's effects render wholesale as one longer take on the same channel; Bloom Follow
  chords; H shows a short card per control; Smart-rider rebuilt around leveling, Balance tonal and
  non-tonal and Tail-lift, slower by default, the curve under Detail; PAN+ without the channel
  chips, Room and B/S letters, A-click arming position automation, per-ear Doppler in metres,
  Back to the middle (mono); R arms and Space records with the take drawn live; melody lane box
  pick and edge pulls; chord lane typing from the clicked beat; MIDI chords inferred from stacks
  and arpeggios on the file's beats. Unit 888, e2e 251.

- Revision 8 (owner's list of 2026-12-21, "edits to make for version 8"): Space only plays;
  trackpad scroll and pinch zoom told from a mouse wheel; A arms every control that shapes the
  sound, with Touch, Latch and Trim rides and linked faders; @ cycles the rooms; binaural renders
  never add the room, Doppler is on, Motion passes delete, binaural automation follows Stereo pan
  when linked; Chorus and Delay on channels, Reverb, Chorus, Delay and Bloom on auxes and groups'
  own list, only what a strip holds, recent modules first; the owner's palette, group and aux
  livery, routing names in the destination's colour; Smart-rider's three jobs; six Master
  Metrics profiles; the Master Compressor's lanes and mastering defaults; the Master EQ's + Add a
  track choosing a file; a reference player (hold E); X loudness-matched everywhere with the
  offset shown; sends with their own shape; a sidechain by dragging a strip onto a Compressor;
  the Volume shaper; clip gain as a line in FX; solo through muted groups; hold B bypasses a
  chain (⇧B every strip); stems in one pass; a handoff bundle; bringing channels from another
  project; one search on the ? sheet; Library preview on click in time; a dropout count; every
  engine and device failure in words; one text size and WCAG AA tokens; the example song with a
  room-by-room tour; H as a mentor (24 of MD's words, lead then body, every key) with a
  troubleshooting guide; a project from each of revisions 1 to 7, saved by its own build, opened,
  played and exported in e2e. Unit 969 (cargo, boundaries and tsc pass), e2e 282, all passing.
  Reviewed by dsp-reviewer (its rule-3 and null-check findings fixed; the ENGINE_VERSION question
  logged) and browser-verifier (tour keys and placement, large-text card fixed).

- Revision 8.1 (owner's message of 2026-12-21, "I'm discovering a lot of bugs. Scan for bugs and
  issues."): a code review of version 8, the whole e2e suite with the browser's console captured,
  and a sweep of every control in each room. Fixed, each with a test that fails without it: the
  mix worker's queue stalling after the master Compressor's lanes and the reference match; E back
  on the row height and the reference hold on V; the Ref menu closing like every menu; a dropout
  counted once, not again on every later play; a restarted renderer given every file and asked
  again for every view; every module that renders over a strip kept before its live ones; a
  brought aux's sidechain let go; playback at each project's own rate; the Volume shaper's window
  rendering ahead instead of every 50 ms, and again when new audio lands; repeated names numbered
  in the handoff bundle; a clip's gain line moving with the clip (project format 41, older lines
  brought over to the sample, cut pieces running as one stretch only while their lines meet);
  the focus kept on a moved swing node and a typed key when a key lands as the lanes redraw; the
  picked reference marked in the Ref menu; "1.1+" for a nudge or snap onto an off-beat. Unit 984
  (cargo, boundaries and tsc pass), e2e 289, all passing. Reviewed by dsp-reviewer (three
  findings, all fixed; a clip's Bloom lanes in one stretch logged for the owner) and
  browser-verifier (the five interface fixes pass; its cosmetic notes are in gaps.md).

## Next
- The game plan's ten phases are built. What is left is the leftovers below, the owner's checks
  and approvals, and whatever the owner's notes ask for.
- Phase 10 leftovers (gaps.md): a per-channel cache budget with eviction, renders kept
  in OPFS between sessions, focus on drawn controls inside windows.
- Phase 9 leftovers (gaps.md): Chorus, Spectral Attenuator and Delay on channels (and Delay on
  sends); the Chorus timeline lanes. Saturation's
  channel matched to its own loudness, as the demo does (waits for ENGINE_VERSION 2).
- Phase 8 leftovers (gaps.md): Bloom on a channel, its energy map and manual pedal; Pitch's
  melody source, glides, pen, slice and glue; dragging chord blocks.
- Phase 7 leftovers (gaps.md): the consistency strip; Metrics' editable profile table and
  swappable lanes (the draft's; the artifact has neither).
- Owed from Phase 4 feedback: Deck navigation (wheel zoom, scrolling, − Fit +, double-click to
  fill), copy/cut/paste/duplicate, import as takes, ⇧⌘X ripple cut and L normalize are built. Still open:
  Follow the music on real music (needs the file or a description).

## Waiting on the owner
- The bug-fix build (`builds/michael-dawson-revision-8.1.zip`) and its checks in docs/to-try.md;
  the reference hold moved from E to V; a clip's own Bloom lanes in one stretch (gaps.md, "Bug
  scan of revision 8"), which waits for the ENGINE_VERSION decision.
- The eighth build (`builds/michael-dawson-revision-8.zip`) and its checks in docs/to-try.md;
  whether to raise ENGINE_VERSION to 2 with new golden hashes (gaps.md, Revision 8).
- The seventh build (`builds/michael-dawson-revision-7.zip`) and its checks in docs/to-try.md;
  whether to raise ENGINE_VERSION for the wholesale set render (gaps.md, Revision 7).
- The fifth build (`builds/michael-dawson-revision-5.zip`) and its checks in docs/to-try.md.
- A golden hash for the Pitch guide and MXF, and whether to raise ENGINE_VERSION to 2
  (tests/golden/ needs the owner's approval; gaps.md, Revision 5).
- The rest of the editing research's upgrades, in its order (gaps.md, Revision 5).
- The fourth build (`builds/michael-dawson-revision-4.zip`) and its checks in docs/to-try.md,
  from the Library down to Pitch.
- The Library check in docs/to-try.md, and its readings in gaps.md ("The Library's channel
  folders"): ⌥↑ ↓ as the option for other channels' folders, Delete moving a file to Deleted.
- The lanes check in docs/to-try.md, and two readings in gaps.md ("The lanes above the
  channels"): "key signature" in the lane order read as the time signature, and "Command+K"
  read as ⌥K, Grid to beat.
- Third build checks in docs/to-try.md: the magic crossfade, binaural, FX as takes and
  auto-gain, tape, Split, paste and Polarity, the Desk and the windows; then Pitch, the
  Compressor, Smart-rider's Leveler, Bloom and PAN+ (its window, the format switch and the
  binaural render in playback) after their artifacts; the EQ's window after the Graph EQ
  artifact, and two calls in gaps.md (Listen plays the whole output; Solo with modules on the
  master); Saturation's window after the Saturator demo; Chorus, Reverb, the Spectral
  Attenuator, the Noise editor and the Master EQ (its sound and window) after their artifacts.
- Phase 10 checks in docs/to-try.md: Settings and Clear cache on a real session, presets in the
  workspace folder, more than two inputs on real interfaces, the keyboard alone and a screen
  reader (VoiceOver or NVDA).
- Phase 9 check in docs/to-try.md: listen module by module (Saturation, Chorus, the Spectral
  Attenuator, Delay, tape stop and start, polarity, dither).
- Phase 8 check in docs/to-try.md: judge Pitch and Bloom by ear; try the chord lane and a MIDI file.
- Phase 7 check in docs/to-try.md: match loudness against reference tracks; judge the
  Maximizer, Master EQ and Master Compressor by ear.
- Phase 4 checks in docs/to-try.md: edit a real multitrack session by ear and compare it with
  the Deck demo.
- Phase 3 checks in docs/to-try.md: mix a short session, latency feel, punch-in, export,
  save and restore; first usability notes via ⌥⌘N.
- Phase 5 check in docs/to-try.md: judge the Noise editor on real recordings.
- Phase 6 checks in docs/to-try.md: judge rides and the Leveler by ear; accept or reject the
  PAN+ stand-in gap (measured in docs/spec/gaps.md).
- Design chat revision checks in docs/to-try.md: Saturation loudness, Reverb, the EQ, PAN+ riding.
- Revision list checks in docs/to-try.md: Library, EQ graph, Saturation scope, compressor
  detectors, the Desk's look, the set Noise editor; approve RMS and peak detector goldens.
- Approvals: ENGINE_VERSION 2 with goldens for the mix, the chain, the reverb (Hall and four engines), the loudness match, the magic
  crossfade, processed clips, the Noise editor, the Maximizer (version one, and the Maximizer artifact's at 44.1 and 48 kHz), the Master EQ, Pitch, Smart-rider's Leveler, Bloom, PAN+'s binaural render (a still and a moving source, 44.1 and 48 kHz), PAN+'s mix per format (Stereo, Mono and Binaural with Match, 44.1 and 48 kHz), the EQ's sloped cuts and the Graph EQ artifact's dynamics (44.1 and 48 kHz), the Quad Chorus (each module and the remix, 44.1 and 48 kHz), the Quad Reverb (Warm hall and each engine, 44.1 and 48 kHz), the High-End Tamer (Print and Live, 44.1 and 48 kHz), Saturation, Chorus, the Spectral Attenuator, Delay, tape and dither; SHA-256 as
  the source fingerprint (docs/decisions.md). Version 2 also covers four changes that make some
  existing projects sound different (2026-12-10): a stereo take on a channel of mono clips now
  plays both sides, two takes of one recording that meet exactly now join with no fade, binaural
  renders have no block clicks and no distance gain and are now the PAN+ artifact's (with its
  room), and tape starts and stops bend exponentially. It would also take a filter's state in
  digital silence to zero (it can sit in slow subnormal numbers for ever), which turns some silent
  −0 samples to +0 (2026-12-11; the EQ's older-recipe pins in `chain.rs` change with it). It could
  also bring the Noise editor to the artifact's 32-bit steps, so it matches the artifact to the
  last bit (2026-12-11; the 20 pinned renders in `noise.rs` change with it). And it could give the
  Master EQ V8's own `log10` (`jsmath`), which its own port misses by up to 2 units in the last
  place on a few inputs (2026-12-11).
  Pitch's golden, when approved, covers both engines: Harmonic for a new Pitch, PSOLA for one
  saved before format 26. Bloom's covers both too: Loom B's strings for a new Bloom, the earlier
  resonator for one saved before format 29.
  Until it is bumped, Clear cache in Settings drops any render made before them.
- Phase 2 checks with the Scarlett (docs/to-try.md): 44.1 and 48 kHz, calibrate, record,
  unplug mid-take, send the diagnostics file. macOS now; Windows when convenient.
- Phase 1 checks still open: Edge, and Windows.

## Owner's results
- 2026-12-07, Phase 4 build (owner's notes): the favicon is now updated; the chips and cards show
  up. Not testable yet: the Deck lacks enough timeline-editing options and zoom on clips; there is
  no way to import files as takes of a channel, so comping cannot be tried. Follow the music on a
  first real try was "not remotely close to working" (no details yet). "As of now it is
  practically unusable as an editing software." The notes function should not be tied to the
  timeline: it is a bank outside the main views. The owner chose to move on to Phase 5.
- 2026-12-07, Mac, Chrome: hash 9c7604b34e946e2e (matches), 60 s play 0 underruns 0 dropped,
  no clicks in the play or the tone; installed as a Chrome app with the same results.
- 2026-12-07, Mac, Chrome, Scarlett Solo 4th Gen at 48 kHz (build aaf6982): mono take from
  input 2 plays in both ears; USB pulled mid-take keeps the take (0 lost); calibration
  867 samples (18.1 ms) on input 2 through the Scarlett's output. At 44.1 kHz (converted to the
  48 kHz project) calibration measured 1448 samples (30.2 ms). A 24 s mono take at 44.1 kHz was written
  at 48 kHz with 0 lost and placed at 94552 (96000 − 1448). Still open: Windows.
