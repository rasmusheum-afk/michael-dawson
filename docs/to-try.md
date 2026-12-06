# To try

What the owner should listen to or try next. Newest first.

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
