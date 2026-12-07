# Gaps

Where the sources are silent, disagree, or the owner has not decided. Each entry names the
default built and where. Provisional defaults may be overturned by the owner.

## Open questions from the revision plan (build prompt section 16)

| Question | Default to build | Built in |
| --- | --- | --- |
| Which sample rate does a project use? | Set when the project is made, stored with it, imports converted once into the Library | Section 6, phase 3 |
| Does an effect on a set apply to each clip or to the set as one? | To each member with one linked setting; the sum goes through a group bus | Section 13 |
| Where does a clip's chain sit in the order? | Before the channel chain: Noise editor and Pitch first, then tape and polarity, then the rest in the channel's fixed order | Section 13 |
| Which history does a clip edit belong to? | The clip's channel. A set spanning channels writes one linked, named step on each | Section 13 |
| Which key does fine adjustment use? | ⌥ on a control, with ⌥ on an object still meaning copy. Test in phase 3 | Section 9 |
| Which letters stay? | Module letters only open a window from its strip. A/B compare takes X, Chorus takes a new letter | Sections 9, 12 |
| Where does the Master Compressor sit? | Master EQ, Master Compressor, Maximizer, Metering | Section 11 |
| Which key makes a set? | ⌘G stays | Sections 9, 10 |
| How many inputs can the browser deliver? | The interface's first two. Test more before promising them | Section 13 |
| Is dither a clip tool at all? | Yes, as a bounce option; Export applies it whenever it lowers the bit depth | Sections 11, 13 |
| Which chord opens the notes card? | ⌥⌘N, checked against browser shortcuts, left out of every key list | Section 13 |
| How big may a project grow? | Measure in phase 3, then a cache budget per channel, evicting least recently used renders | Section 7, phase 10 |
| Which export formats ship? | WAV and Opus first. Test AAC, MP3 and FLAC before promising them | Section 11 |
| How is the app installed? | The local-script route; test early whether the browser keeps folder permission between launches | Section 4, phase 1 |
| Can every gesture be done from the keyboard? | Every drawn thing gets a table route through the context strip; a screen-reader pass is part of each module's sign-off | Sections 9, 14 |

## The draft's own open questions

| Question | Source | Default built | Status |
| --- | --- | --- | --- |
| Scope of "per channel": rendered per channel, with groups, auxes and master computed at play and export? ⌘Z follows all changes in order, with per-channel undo in History? | p. 9 | Yes to both, as written (build prompt §7, §9) | Settled by the build prompt |
| History across sessions: is `.history.json` saved with the project? | p. 9 | Saved (build prompt §6) | Settled by the build prompt |
| Export formats: is WAV enough for version one? | p. 9 | WAV and Opus first; others tested before promising (build prompt §16) | Provisional |
| How it starts: is a one-time local script acceptable? | p. 9 | Yes, the local-script route; Phase 1 tests offline and folder permission | Provisional |
| Fades: pulled outwards past the clip edge, crossfade and MXF ends independent; may a fade also pass through the clip it fades? | p. 40 | The alternatives as chips on the context strip; the draft's reading is the default | Decided by the owner (`docs/decisions.md`) |
| Magnet targets: does a trimmed edge also snap to neighbouring clips' edges? | p. 40 | Grid lines by default; hold an extra key (proposed S) to add neighbouring clip edges | Decided by the owner; the key is provisional |
| Section sets: does dissolving leave the pieces cut apart? | p. 40 | Left cut apart, as written (build prompt §10) | Provisional |
| Follow the music source: Drums by default, or the clearest percussive channel found automatically? | p. 40 | Drums; Shift on the button follows the selected channel (build prompt §10) | Provisional |
| The fixed order of channel modules, and the master order | pp. 12–13 | No fixed order: added modules are draggable; new ones drop at the drawn default position | Decided by the owner (`docs/decisions.md`) |

## Unconfirmed proposals

See `docs/decisions.md`, "Proposals not yet confirmed by the owner".

## Build gaps found so far

- **Offline app and the isolation headers.** The installed app must get COOP/COEP when the
  local script is not running; a service worker is a second file. Phase 1 decides how the
  one-file promise is kept. Until then every feature must also work through message transfer.
- **Colour meanings.** Orange is both the Compressor family and warnings; green is both aux faders and success. Settle at the Phase 1 specimen sheet (build prompt §8).
- **Listening setups.** How Mix Cubes, NS10s and the three rooms sound is not specified (build prompt §11).
- **Utility.** Its layout is empty in the draft (p. 40); the soft-limiter has no parameters.
- **Path to decide.** Spectral Attenuator, Chorus, Delay and Aux: live or rendered (game plan, module table).
- **Key collisions to check.** Chorus needs a letter; the Choir's R re-roll (p. 63), Saturation's 1/2/3 views (p. 52), the Master Compressor's 1/2/3 and M (p. 72), and Smart-rider's N/P (p. 69) must be checked against the key map (build prompt §9).
- **Aliases.** Spectral Tamer = Spectral Attenuator; Spectrogram Editor = Noise editor; LUFS Compressor+ = the Leveler; Master Metrics = Metering (p. 1; build prompt §12).
- **Delay.** The whole layout is provisional (build prompt §13).
- **Free module order, follow-ups.** Smart-rider's Leveler reads the Compressor's output only when it sits after it; the module card must say what it reads in any order. The clip chain order (Noise editor and Pitch first) is not covered by the owner's answer and stays as built (build prompt §16).
- **Snap-to-clips key.** S is proposed because it is free at every focus; confirm against the key map in Phase 3.
- **CSP, two allowances.** `script-src` carries `blob:` because the AudioWorklet module loads from a blob URL under script-src, and `'wasm-unsafe-eval'` so the engine can compile. Both are needed by design; the network ban is untouched (game plan risks).
- **Offline installed app (decided by the owner 2026-12-07; see `docs/decisions.md`).** The app stays one HTML file. The local script also serves a service worker, a manifest and an icon, which live inside the script as text. After one visit, the service worker keeps a copy of the app and re-serves it with COOP/COEP when the script is not running; navigation is network-first, so running the script with a new file updates the app. Proved headless: offline reload is isolated, renders the golden and plays with zero underruns. Not provable here: Chrome's Install prompt and whether folder permission survives relaunch (owner check).
- **Message-transfer feeding.** The page estimates playback from the AudioContext clock, which can run ahead of the worklet; the worklet queues early chunks (bounded at two ring lengths) instead of dropping them. Phase 3 may replace the estimate with worklet-reported position.
- **Recording, transfer mode allocates one message per batch.** Without isolation the recorder worklet hands the disk worker a pooled 4096-frame batch (eight in flight, returned after writing); the message object is the only allocation on the audio thread. If all eight are in flight the frames count as lost and the take reports a gap. Shared mode allocates nothing.
- **Recording, lost frames are reported, not padded.** If the ring or the pool overflows, the take says how many samples were lost; later audio is not padded with silence, so it plays early by that much. Padding needs the clip layer (Phase 5).
- **Recording, the Library is a stand-in.** Takes go to an origin-private folder (`md-library`) until the Audio Library and the workspace folder arrive in Phase 3. They are not visible in Finder yet.
- **Recording, fixed punch.** The spike punches in at bar 2, beat 1 (2.0 s). The Deck supplies the punch from Phase 3.
- **Recording, the 4 GB WAV limit.** WAV sizes are 32-bit, so a stereo 48 kHz float take stops being valid after about 3.1 hours. Not guarded yet; Phase 3 must refuse or split (RF64) before that point.
- **Recording, the interface's rate.** When the interface runs at another rate (the headless fake runs at 44.1 kHz), the browser converts the input to the project rate and the panel says so. Whether a Scarlett at 44.1 kHz into a 48 kHz project sounds clean is an owner check.
- **Recording, no per-take undo yet.** A take is one named undo step in the build prompt; the spike has no project or undo stack, so this waits for Phase 3.
- **Recording, which inputs a take records.** The sources say "the first two inputs" and "record one and two inputs" (build prompt §13) but not how they map to a take. Built: a "Record from" choice of Input 1, Input 2 (each a mono take, which plays in both ears) or Inputs 1 and 2 (a stereo take); default Input 1, with a level meter per input. Found by the owner on 2026-12-07: a stereo take of one live input played in one ear only. The real Audio input panel (Phase 3) should keep this choice per channel.
- **Recording, calibration listens on the chosen input.** The owner's first Scarlett Solo run (2026-12-07) had the signal on input 2 (right) only, and the diagnostics showed a round trip of 0: calibration had listened on input 1. It now listens on the input chosen under "Record from" (input 1 of a pair), and the panel and diagnostics show the result or the reason it failed.
- **Updating the test build.** The owner's second Scarlett run (2026-12-07) still ran the old build, most likely because the first script window kept serving the old file. The page now shows its build (commit and time) under the title and in the diagnostics, the script prints the build it serves, and a new script on macOS stops an older Michael Dawson script holding the port. Windows still needs the old window closed by hand.
- **Recording, the calibration click's output.** The owner's calibration (2026-12-07) heard no click: the Mac's default output was another device, so the click never reached the Scarlett. The recorder now plays through the output in the same device group as the chosen input when the browser offers one (`setSinkId`), and the panel names the output. Not provable headless: the fake device has no matching output.
- **Undo depth.** The draft's demo stopped at 200 entries; the draft asks for far more (p. 4). History keeps every entry for now; snapshots share untouched parts. A limit, if needed, is set when `.history.json` is written.
- **Clip inside a clip.** Overlaps crossfade as p. 23 says, each clip against the earlier clip that ends latest. A clip lying wholly inside an earlier one is not covered by the draft: it plays over the longer clip with its own fades (both heard). Revisit with takes and comping (Phase 4).
- **Minimum clip length.** Not stated for clips. Built as 20 ms, the draft's minimum for an area (p. 20), so both default fades fit and no edit leaves a click.
- **Shortest fade.** A user-set fade replaces the 10 ms default (p. 23) but is never shorter than it, so every edge that is not a join stays click-free (the p. 39 test). Revisit if the owner wants hard edits.
- **Resolve, not yet built.** Swaps (Phase 4), the 1.5 ms fade on drum onsets (needs onsets, Phase 4) and fade offsets (with fades pulled both ways).
- **Pan on a stereo channel.** The draft gives the equal-power law for mono channels (p. 24). Built for stereo channels: balance, with the far side turned down along a quarter cosine and unity in the centre.
- **Join tolerance.** The draft treats edges meeting within 0.1 ms as a join (p. 23); positions are now whole samples, so a join must meet exactly. MXF's tag joins (`ml`/`mr`) arrive with MXF in Phase 4.
- **Mix golden.** The mix render (pieces, fades, pan) has a healed-cut null test but no golden hash yet. A golden needs the owner's approval; it is proposed at the Phase 3 gate.
- **Deck zones not yet built.** The area grabber (lift and move an area's audio) and the crossfade zone with the seam chip ("How should they meet?") follow later in Phase 3 or Phase 4. Fade offsets (a fade starting in from the edge) and sliding a fade's body wait for fades pulled both ways.
- **Magnet anchor.** The magnet snaps the clip's anchor, the first clear transient (p. 21). Onsets arrive with Follow the music (Phase 4); until then the anchor is the clip's start.
- **Fingerprint (proposed).** SHA-256 of the file's bytes. To be confirmed by the owner and recorded in `docs/decisions.md`.
- **Import conversion.** WAV files are read exactly. Other formats (AIFF, FLAC, MP3) and files at another rate go through the browser's decoder and resampler, which may differ by a few bits between browsers. A rate-converted source is converted on each open, not saved. An own resampler (the draft's 16-tap windowed sinc, p. 28) can replace it.
- **Fonts.** Manrope and DM Mono are not embedded yet; system fonts stand in. Embedding needs the subsetted WOFF2 files and their licences.
- **Before a workspace folder is chosen** imports go to the browser's private storage, and the top bar says so. Moving them to the folder when one is chosen is not built.
- **Playback renders on the page.** The mix is rendered in 50 ms chunks on the main thread just ahead of the worklet. Render workers and the cache take over with the Desk's rendered path.
- **Desk, no master strip yet.** The master strip, its chain and the format switch are Phase 7 (`docs/spec/rooms/desk.md`). Until then the channels sum straight to the output, with no master fader.
- **Desk, fader range.** The draft says only that 0 dB sits about four-fifths up (p. 13). Built with the Desk demo's taper: off (−∞, the bottom) to +6 dB.
- **Utility, gain range and the soft-limiter.** The draft gives Utility's window only as a gain block feeding a soft-limiter block (p. 40), with no ranges or limiter settings. Built: gain from −24 to +24 dB; no soft-limiter.
- **Pan+ is a plain pan for now.** The fixed Pan+ tile opens a pan bar (−100 to +100) until the Pan+ module is built.
- **Added modules offered.** The + slot lists only the modules that exist (EQ and Compressor under Main). Smart-rider and the Extra list appear as each is built.
- **Default position of a new module.** EQ before the Compressor (the Desk demo's order); the owner's decision lets either be dragged anywhere afterwards.
- **Compressor curve range and defaults.** The draft does not give the graph's range or a starting curve (pp. 48–49). Built: −60 to 0 LUFS on both axes, end anchors at the edges, and a new Compressor starts on the diagonal (no change), with attack 10 ms, release 100 ms, output 0 dB. Not built yet: knee, Bézier handles, histogram, level-history strip, hold, lookahead, auto release, sidechain, Fast catch, the Speed and Amount row, RMS, peak and true-peak measures, and the snaps to round ratios.
- **EQ, not built yet.** Mid/Side and Left/Right placement, dynamic points, Sweep, Room for a region, the spectrum, presets, Bark ticks, the range buttons (±18 dB fixed), A/B (X) and Delta (D).
- **Smoothing.** A Utility change ramps over 10 ms so it never clicks. EQ coefficient changes, the Compressor's output gain and fader moves still step at the next 50 ms render chunk. A crossfade or coefficient interpolation is still to build.
- **Live path latency.** Live modules run in the page's chunked render, which stays about 400 ms ahead of the speakers, so a fader or EQ move is heard up to about 0.4 s later. Moving live modules into the AudioWorklet is the fix if the owner finds this too slow (the Phase 3 latency check).
- **Engine version and a chain golden (proposed).** The chain changes what a render can sound like, so the engine version should go to 2 and a golden hash should cover a fixed EQ and Compressor recipe. Both touch `tests/golden/` and wait for the owner's approval at the Phase 3 gate.
- **Meters.** The strip meters show each strip's post-fader sample peak per render chunk (50 ms), timed to the playhead. Peak-hold time and fall rate follow the Desk demo.
- **Guide entries for the Desk.** Built with the Guide (Phase 3): every Desk control has an entry.
- **Reverb, one engine.** Phase 3 builds the Hall (a 16-line feedback delay network with a Hadamard matrix and distinct prime delays, 64-bit, seeded) with Decay, Density, Pre-delay and Mix. Not built: Room, Plate and Space, the puck, Territory, Carve, Align, Clarity, Motion (modulation), Hall's decay-by-frequency curve (a fixed gentle damping near 7 kHz stands in), negative pre-delay, Match loudness, the Stage and presets.
- **Reverb, where it runs.** In Phase 3 the + slot offers Reverb on auxes only, and auxes hold Reverb only (the game plan's "Reverb on an aux"). A new Reverb starts at Decay 2 s, Density 70 %, Pre-delay 20 ms and Mix 100 %; the draft gives no defaults.
- **Aux order.** An aux runs its rendered Reverb first and its Utility after it. Both are linear, so the order does not change the sound.
- **Sends.** A send taps the channel after its inserts and before its fader (p. 69), follows the channel's pan, and is set from −∞ to +6 dB in the Send tile's window. A muted channel does not send. Not built (Phase 6): the send chain's four slots, the tap at the raw clip, compensation for level and tone, and Lock.
- **Solo and auxes.** Auxes are solo-safe: soloing a channel keeps the auxes heard, so its reverb stays with it. Soloing an aux keeps only soloed auxes and soloed channels. The draft does not say.
- **Rendered path, swap and cache.** An aux renders in a worker 250 ms after the last change (p. 67). While playing, the new render waits for the next start instead of the 40 ms crossfade; renders live in memory, not yet in the disk cache.
- **Render states shown.** Hatched (out of date) and progress (rendering) on the Reverb tile and on each feeding channel's Send tile, in pattern and in the tile's name. Draft renders (outlined) are not used yet.
- **Recording test under load.** The non-isolated recording test (posted pieces) failed twice in full browser runs, each time while the 60 s engine test ran beside it, and passed three times out of three alone. The jump it measures suggests a lost or late piece when the page is busy. To investigate before the recording path is used on the Deck (punch-in).
- **Fader lane, Phase 3 depth.** One ridden lane per strip, the fader's. Hold A and click the fader to create and arm it (a second A-click disarms). A pass is recorded while the hand is on the armed fader during playback, shifted by the browser's output latency; when playback stops a strip offers Detail (Low, Medium, High: the largest error a dropped point may leave, 1.5, 0.5 and 0.1 dB), Return keeps it as a take and Esc discards it. One ride is kept per stop. Not built: the Automation room and drawn lanes (Phase 6), tapping A to go to the room, switching passes with ↑/↓, lanes for other controls, and showing the lane under the channel on the Deck.
- **Glide back.** The draft says the control glides back when the hand lets go (p. 78) but not how fast. Built: a straight line back to the earlier value over 100 ms in the kept pass. While riding, the moment the hand lets go the lane takes over at the next 50 ms chunk, without a glide.
- **Ride timing and the render lead.** The live fader is heard through the chunked render, about 0.4 s after the hand moves; the recorded points are placed where the hand moved relative to what was heard. Whether this feels right is part of the Phase 3 latency check.
- **Export, Phase 3 depth.** Mix only, stereo, WAV 16-bit, 24-bit (default) or 32-bit float, of the whole project (with every aux's tail) or the highlighted area. Not built: the loop range, Stems, Channel or clip, the Project bundle, mono and binaural (Phase 7), and remembering choices across sessions (with project files).
- **Export, where it goes.** In Chrome and Edge the save dialog opens in the workspace's Renders folder when a folder is chosen (Music otherwise). Where the browser has no save dialog, the file goes through the browser's downloads, which ask or use the downloads folder. The confirmation names the folder when the file lands inside the workspace; otherwise it says "the folder you chose", because a web page cannot see the path.
- **Export, cancel.** Cancelling the render writes nothing. A write that fails after the save dialog is aborted, but the browser may already have created an empty file at the chosen name.
- **Export, dither.** TPDF dither of ±1 LSB from a fixed seed (1), so the same export gives the same bytes. No noise shaping.
- **True peak.** Measured with an own 4× windowed-sinc oversampler (Hann, 12 taps per phase), not the BS.1770 annex filter; readings can differ from other meters by a few tenths of a dB.
- **Notes card.** ⌥⌘N (provisional chord) opens a one-line card over any room; Return appends a dated entry to `Notes/usability.md` in the workspace (private storage before a folder is chosen) with the room, selection, open modules and their settings, the name of what is under the pointer (its screen-reader name), the last five steps, the build and the engine version. Esc closes without writing. Module settings are written as their recipe.
- **Arming a channel.** The draft names arming but not its control. Built: an R button on each Deck channel header (red when armed, named "Arm <channel> for recording"); one channel armed at a time; the first arm opens the input. No key for arming.
- **Punch-in timing.** The player and the recorder share one audio context once a channel is armed; each worklet notes the context frame of its first sample, so recorded sample k sits at project time play-start + (record frame − play frame) − round trip + k. The round trip is 0 until calibrated or typed in, and is stored per interface and rate.
- **Punch-in pre- and post-roll.** 2 s before the area and 1 s after it; the sources give no lengths. ⇧R or Esc stops early. Without a level above the trigger after the pre-roll, nothing is placed and the recording stays in the Library.
- **Take numbering and family.** Takes are numbered across the project ("Take N" counts every punch take in the pool), and the bar.beat comes from the fixed 100 bpm 4/4 grid. Take families, ↑↓ between takes and "Original back" arrive with the take layer (Phase 4–5); the punch covers what was under it with a cut, so undo is the way back for now.
- **Punch-in context strip.** The "Punch in ⇧R" chip and the Recording mode strip wait for the Deck's context strip; ⇧R works without them.
- **Take file.** The recording is written first to the browser's private recording folder, then copied once into the workspace's Audio Library. The private copy is not removed yet.
- **Punch-in on a page without shared memory.** Built on the posted-pieces path too, but the punch test runs on the isolated page only; the Phase 2 test covers the posted path for recording itself.
- **Punch-in with lost frames.** If the recorder had no room for some frames, the file has fewer samples than were played and the take would drift; it is not placed, and the recording stays in the Library. Padding the file with silence where frames were lost would let it be placed; not built.
- **Guide bar.** The draft names the card, not how the shortcut sheet and the tour are reached with the mouse. Built: while the Guide is on, a small glass bar under the transport holds Shortcuts, Tour and Close.
- **Tour.** The draft's 15 steps are written for the demo's own session (Drums, Bass, Keys, Guitar, Lead). Only steps whose feature is built can be set up: 13 (punch in: arms the selected channel and highlights bars 3–4 on it) and 14 (switch one edit off: opens History). The others are listed and marked "arrives with its feature". Done marks are kept in the browser between visits; Reset session, which clears them, waits for a demo session to reset to. The tour card sits at the lower left, clear of the channel column, so it never blocks the interface.
- **Shortcut sheet.** Lists only keys that work in this build, in the draft's groups, plus a Desk group the draft's Deck table does not have.
- **Guide focus.** Focus moves the card as the pointer does; the card is placed by the focused element's middle.
- **Project format 2.** The Desk's fields (Utility, modules, sends, lanes, auxes) were added during Phase 3 before any file was written. Format 2 names them, and the 1 → 2 migration fills them with neutral values for a Deck-only project. The Deck fields the build prompt lists for later phases (takes, sets, grid, shared lanes, arm, take family) arrive with their own format steps.
- **⌘S on an older version.** "⌘S updates the current version" and "older versions are never overwritten" meet when an older version is open: ⌘S then saves a new version and says so.
- **A project's name.** Asked at the first save; the folder is made then, not at ⌘N. Renaming a project is not built.
- **Autosave of an untitled project.** Written to `Projects/.untitled.autosave.json` and offered back after a crash if the last session was untitled. Switching away from an untitled project autosaves it rather than asking for a name.
- **Autosave delay.** 3 s after the last change ("a few seconds").
- **History file.** `.history.json` holds every step with the project before it, written at each save and autosave. It is used only with the exact project it leads to; otherwise the project opens without history and the status says so. It grows with the session; no limit yet.
- **Reopen last session.** A button in the Projects panel opens the version that was open last; the app does not reopen it by itself at launch.
- **Remembered folder.** The chosen workspace folder's handle is kept in the browser's database. When Chrome asks again after a restart, the folder button reads "Allow <name>" and one click lets it in.
- **⌘N and ⌘O in a browser tab.** Chrome keeps ⌘N (new window) for itself in a tab; in the installed app it reaches the page. ⌘O works in both. The Projects panel has New project as well.
- **Missing audio on open.** Sources are found by fingerprint in the Audio Library; a missing one is counted in the open message and its clips stay silent. The red mark and Relink arrive with the Audio Library panel.
- **Project Browser.** The Projects panel (⌘O, or the project button) stands in for the start screen: projects with versions and last edit, New project, Reopen last session. Duplicate Project is not built.
- **Punch-in ends.** The take's 5 ms fades meet the 10 ms shortest fade, so each end of a punched take is a 10 ms crossfade: what was there stays under the take for 10 ms at each end. A plain butt join would dip to silence at the seam.
- **Crossfade law and uncorrelated takes.** The draft's crossfade (cosine out, its square root in) adds to at least full level for the same material in time, which the "no level dip" test proves. For unrelated material (a new take over a different one) the summed power dips by up to 1.25 dB in the middle of the crossfade. Left as the draft gives it.
- **Projects panel and the Audio Library.** "Show Audio Library" waits for the Audio Library panel.
- **Diagnostics file on the Deck.** The Phase 2 spike page (`?spike`) still writes the diagnostics file; the Audio input panel on the Deck does not have the button yet.
- **Owner's Phase 3 notes (2026-12-07), built:**
  - @ switches between the Deck and the Desk (read as the typed character, so it works on Norwegian and US keyboards alike).
  - The icon is a gold segno (#E0C050) on the plum background.
  - Copying a tile's settings to another strip: ⌥-drag the tile onto the other strip (the grammar's "Option copies"), or ⌘C on a focused tile and ⌘V with the target strip selected. A module replaces the settings of the target's first module of the same kind, or is added at its default place; Utility and Pan copy their values. One step, "Copy · EQ · Bass → Keys".
  - Audio input lists every input the browser opens from the interface (up to 32), each alone as a mono take and each neighbouring pair 1+2, 3+4… as a stereo take; the meters show every input. Browsers give the interface's name but not the names of its inputs, so inputs are numbered. This replaces the build prompt's "first two inputs only".
  - Recording without an area: with a channel armed and no area on it, ⇧R records from the playhead until Space, ⇧R or Esc stops it, and the whole take is kept. Plain Space still only plays, so listening back with a channel armed never records. A recording stops by itself after an hour.
  - The add-module menu sits above the neighbouring strip; ruler bar numbers skip (every 2, 4, 8… bars) so they never overlap.
- **Seeing automation.** On the Desk an automated fader moves with its lane while playing, wearing a blue ring. Drawing the lanes is the Automation room (Phase 6).
- **Magnet on clip edges (Phase 4).** Built as specified (p. 21): an edge snaps to the nearest eighth it can reach, stops at the source's audio or the shortest clip without snapping, and never snaps to a line that leaves the clip under 50 ms; free trimming keeps the 20 ms shortest clip. Pressing or releasing ⌘ takes effect at the next pointer move. The seam chip after an overlapping trim waits for the context strip.
- **Fades pulled either way (Phase 4, p. 39).** A fade has three parts in the top 24 px of a clip: the outer end (7 px either side), the ramp, and the inner end. In the fade band the outer end takes the clip's edge from trim; below the band the edge is still trim. Pulled outwards the outer end grows the clip with the audio in time and refuses past the source; pulled inwards the ramp starts later (ends earlier) with silence before (after) it, and the inner end stays put until the outer end reaches it. The ramp slides as one piece between the clip's edge and the other fade. Trimming an edge keeps a pulled-in ramp on the same audio. The hint line reads the fade's start, end and length in ms from the clip's start while dragging. Project format 3 stores the two offsets; 2 → 3 sets them to 0, which renders bit-identically.
  - The silence is the clip shortened to its ramps, so an earlier overlapping clip keeps playing under it rather than being muted there. The draft is silent on this.
  - Crossfades (left end, right end, body) wait for the crossfade zone and seam chips.
  - The 0.5 s red shake on a refused drag is not drawn on the canvas yet; the toast and status say why.
  - The zone tint is faint (10%) and the gain pill sits over the bottom of a long fade-in; both are left for the design pass.
- **Takes and comping (Phase 4, pp. 23, 30–31).** Built: take families (a channel's family and the pool sources in it), ↑ ↓ on a strip (an area on one channel, a selected clip, or a selected take's fence) through Original and each take, wrapping; a mix of takes goes to the first take on ↓ and Original on ↑; a run of presses on one strip is one undo step; each press plays the strip from 0.3 s before, for at most 6 s. Takes are drawn over clips (28% fill, 1.6 px outline, name chip, paler overlay); the header reads "N takes · ↑ ↓". A take's edges trim it (pushing other takes aside), its lower half slides its audio, Delete removes it, ⌘X cuts takes with clips. Resolve rule 2 is worked out on clips before the other rules, so a take put in at a cut point crossfades without a click. Project format 4.
  - **Source origin.** The draft's sources are aligned to the timeline. A recorded take is not, so a source keeps `origin`, the timeline sample of its sample 0 (0 for an imported file, where capture began for a take; it may be below zero). A take's window is strip start − origin + sync offset.
  - **A channel's first family.** The first take recorded on a channel names its family after the channel; recorded takes join it. Adding an imported file to a family is not built: the draft's demo has its families ready-made. Waits for the Audio Library panel.
  - **Strip wider than the take.** Where a take has no audio for part of the strip, it goes in for the part it has; with none it refuses ("Take 2 has no audio for that stretch.").
  - **Automatic sync on the first try** (step 1 of a press) waits for Sync (T). Recorded takes are already synced, and they are the only takes there are yet.
  - **Original back** as a chip waits for the context strip; ↑ to Original, or Delete on a take, does it now.
  - Tour steps 9 and 10 (guitar take 2, comping the lead) need the demo session's families and stay unavailable until the tour session is built.
  - ⇧ on a take's lower half ("only this stretch") is not built.
- **Sets with tiers and the context strip (Phase 4, pp. 17, 22, 33–34).** The draft's "groups" are built as sets. Built: tier bar (tiers in use plus one spare, counts), 1–9, picking a whole set in its tier, ⇧-click and ⇧-drag with sets, ⇧-click editing a selected set, ⌘G on clips or on an area (cut at the edges, the pieces inside become the set; plays bit-for-bit as before), ⇧⌘G, set drawing (outline, top bar, name chip, veil, mates in blue on hover), pieces of a cut staying in their sets, sets of one dissolving at the next step.
  - **Naming right after ⌘G** joins the Make set step ("Make set · Chorus"), so one ⌘Z takes back both; renaming later is its own step.
  - **Set colours.** Seven of the eight channel hues, in turn; the blue is kept for selections and hovered mates. The draft says nine.
  - **Context strip.** Built with the chips of what exists: Take ↑↓, Make set or the set's name and Break set, the jump to another tier's set, Original back, Punch in. Snap, Quantize, Sync, Normalize, Magic crossfade and ✦ How it worked join as they are built; modifier relabelling with them.
  - **Tier bar past the spare.** A digit can switch to a tier beyond the bar's spare; the bar then grows to show it.
  - **Keyboard picking of clips.** Clips on the canvas cannot yet be reached with Tab; selection is by pointer. Logged for the Phase 10 accessibility pass.
- **Snap and Quantize (Phase 4, pp. 25–26).** Built on the straight 100 bpm grid until Follow the music: onsets, gaps and audible ends run in the engine on a mono sum, cached per file; hold G previews (dashed clips with their move in ms, the target line with its bar.beat), release applies as one step, ⇧G earlier, ⌥G later, Esc cancels; an area inside a clip picks its strongest hit as the anchor; diamonds show anchors (hollow automatic, filled chosen). Q and ⇧Q cut in the gaps, move each hit onto its eighth, keep 15 ms after the previous tail, and make the pieces a set named after the clip.
  - **Onset placement.** The draft walks forward to 20 % of the local peak; the walk starts one step before the detecting step, so a hit is placed within about 0.2 ms of where it starts at any rate.
  - **"Keep the hit playing."** Release plays from 0.3 s before the line for 2 s; Quantize plays from 0.5 s before the biggest move for 2 s.
  - **A piece with no clear hit** is moved by its start. A first piece at time 0 cannot move earlier.
  - **The quantized badge**, the amber ghost for held-back pieces, the Quantize chip on an area, and modifiers relabelling the Snap and Quantize chips wait for the badge row and the chip relabelling pass.
  - **Swing-aware lines** wait for Follow the music, which brings the swing.
