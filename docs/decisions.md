# Decisions

The decided table from the revision plan (build prompt section 3). Owned by the owner:
a hook asks before any edit to this file. Rank: below the owner's instruction, above the build prompt.

## Settled decisions

| Decision | What it means for the build | Status |
| --- | --- | --- |
| Leveler | Smart-rider's LUFS leveling is the Leveler. The Compressor keeps its name and its loudness input | Decided |
| Sets and group buses | They are two systems and never merge | Decided |
| Live and rendered | Utility, EQ, Compressor and Saturation run live. Noise editor, Pitch, Bloom, Reverb, Smart-rider, PAN+ and the master chain render | Agreed; test the Smart-rider downstream of a live Compressor |
| Determinism | The same recipe on the same engine version gives identical bits. A project pins its engine version, and an upgrade re-renders on request | Decided |
| Binaural | The active format renders first and the other two in the background. Export waits for all three | Decided |
| Latency | One project-wide account compensates automatically and shows its total in the status line | Agreed for now; needs testing |
| Audio in | A take records into the Library as a new source. A one-time calibration measures the round trip and feeds the latency account | Agreed for now; needs testing |
| Chords and MIDI | MIDI file import and typed symbols first, into one shared chord lane. No host sync. The lane may grow more complex | Decided |
| Panels | Library, History, Guide and Export open over any room, in the module window's frame | Decided |

## Owner's answers to the draft's open questions (2026-12-06)

| Question | Owner's answer | What it means for the build |
| --- | --- | --- |
| May a fade pass through the clip it fades? (p. 40) | Give the user the alternatives as chips | While a fade is selected, the context strip offers the fade behaviours as chips (the draft's reading, and passing through the clip). The draft's reading is the default chip. Choosing one is one named undo step |
| Does a trimmed edge also snap to neighbouring clips' edges? (p. 40) | Offer it with an extra key | Trimming snaps to grid lines by default. Holding an extra key while trimming adds neighbouring clip edges as snap targets. The key is proposed as S (free in every focus); the owner may overturn it |
| Fixed order of channel modules and the master order (pp. 12–13) | Not a fixed order; the user's discretion | Added modules can be dragged to any position in a channel, bus, aux or master chain. A new module still drops in at the drawn default position. Utility (first), Send and Pan+ stay as the strip's fixed tiles. Reordering is one named undo step and marks the chain out of date from the earlier of the two positions |

## Offline installed app (owner, 2026-12-07)

The app stays one HTML file. The local script also serves a service worker, a manifest and an icon from text inside the script. After one visit the service worker keeps a copy of the app and re-serves it with COOP/COEP when the script is not running; navigation is network-first, so running the script with a new file updates the app. Proved by `tests/browser/offline.spec.ts`, and by the owner on a Mac: installed as a Chrome app with the script closed, it rendered the golden hash and played without clicks.

## Proposals not yet confirmed by the owner

Working plan; each is also flagged in `docs/spec/gaps.md`.

- Lane groups in the Automation room are also called sets.
- Polarity inversion is a chip on the context strip.
- Dither applies only at the last bit-depth reduction.
- The Delay module follows the outline in build prompt section 13.
- The notes chord is ⌥⌘N.

## Build decisions (game plan)

| Layer | Choice | Reason |
| --- | --- | --- |
| Language | TypeScript, strict | The type checker catches wiring mistakes before any test runs |
| Engine maths | Rust to WebAssembly, `libm` for every maths function | One implementation, so output does not depend on the browser |
| Interface | React, with canvas painters for timeline, waveforms, meters, hero views | Redraw only when state changed (p. 38) |
| Build | Vite + vite-plugin-singlefile, plus a step inlining workers, worklet and WebAssembly | One HTML file |
| Unit tests | Vitest, cargo test | One command per side, run by a hook |
| Browser tests | Playwright, Chromium, real pointer and key events | As the draft's demo was tested (p. 39) |
| Repository | Private GitHub repo `rasmusheum-afk/michael-dawson` | Owner's choice, 2026-12-06 |

## Dependencies

Each runtime dependency must be justified here, because the app must stay one file.

| Package | Used by | Why |
| --- | --- | --- |
| react, react-dom | `packages/ui`, `apps/web` | Panels and windows (build prompt section 5) |
| libm | `crates/dsp-core` | Deterministic maths on every machine (engine rule 4) |
