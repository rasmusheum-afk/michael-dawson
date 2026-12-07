# To try

What the owner should listen to or try next. Newest first.

- **Phase 2 gate, recording (with the Scarlett):** start the app as before, scroll to
  "Recording spike (Phase 2)".
  1. Choose the Scarlett under **Input** (press **Arm** once first if the list is empty, and
     allow the microphone), then press **Arm**. "Processing" must read `echo false, noise false, gain false`.
  2. Speak or play into one jack: the level for that input should move. Under **Record from**,
     pick that input (a mono take, heard in both ears), or Inputs 1 and 2 for a stereo take.
  3. **Calibrate:** connect a cable from an output to the input chosen under Record from, turn its gain up a little,
     press **Calibrate**. Note the round trip it reports. Remove the cable.
  4. Press **Record**, play or sing for about ten seconds, press **Stop**. It should say
     "Saved Take 1 (punch 2.1).wav to the Library", with no gap warning. Press **Play take**
     and listen for clicks, gaps or a wrong pitch. **Download take** saves it so you can open
     it in another app.
  5. Press **Record** again and, mid-take, unplug the Scarlett's USB cable. It should say the
     take so far is kept.
  6. Press **Save diagnostics** and send the file in the project thread.
  7. Repeat 1–6 with the Scarlett set to **44.1 kHz** in Focusrite Control (or Audio MIDI
     Setup on the Mac). Later, the same on Windows.

- **Phase 1 gate:**
  1. `pnpm install && pnpm build && pnpm serve`, open http://127.0.0.1:4173/ in Chrome.
  2. Press **Play tone**: one second of 440 Hz made by the engine in the audio thread. Listen
     for a click at the start or end (there should be none).
  3. Press **Render**, then **Play**: 60 s of the test signal (a low hum, a high whistle and
     soft noise). Listen for clicks or gaps; the panel should end with 0 underruns, 0 dropped.
  4. Do the same in **Edge**, and on your **second computer** (macOS or Windows). The hash
     must read `9c7604b34e946e2e` everywhere. Send the hash and underrun count from each.
  5. **Install and offline:** with the script running, choose Install in Chrome's address
     bar. Stop the script (Ctrl+C), open the installed app: it should still say "Shared
     memory is on." and render and play. Then quit and reopen it once more.

- **Phase 0:** run `pnpm install && pnpm build && pnpm serve`, open http://127.0.0.1:4173/
  in Chrome or Edge, and check it says "Shared memory is on." Then read the specs of three
  modules you care about in `docs/spec/modules/`, and answer the open questions in `docs/spec/gaps.md`.
