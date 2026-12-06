# Architecture and code conventions

**Status:** Built through Phase 1: package layout, boundary check, one-file build with the worker, worklet and WebAssembly inlined, CSP hashed after inlining, local script with headers (and `--no-isolation`). Offline install spiked: the local script serves a service worker that re-serves the app with the headers offline (`tests/browser/offline.spec.ts`).
**Sources:** draft p. 2; build prompt §4–5; game plan, "Where the DAW runs", "The stack and the repository", "The engine".

## Purpose
One inlined HTML file that runs on four kinds of thread and never touches a network (p. 2; build prompt §4).

## Controls
None for the user. Install is a one-time double-click script that starts a local server; the owner chooses Install in Chrome, and running the script with a new file updates the app (p. 2).

## Runs on
| Thread | Owns | Must never (build prompt §4) |
| --- | --- | --- |
| Page | Rooms, store, canvas painters, file pickers; compiles the WebAssembly once and hands the module on | Run DSP or an analysis that can outlast a frame |
| Render workers | Graph nodes in WebAssembly: offline passes, analysis, export | Touch the interface |
| AudioWorklet | Plays cached audio, runs live modules in 128-frame blocks, receives input | Allocate, wait on another thread, call the page |
| Disk worker | Library reads, chunked take writes, cache and project files | Block the worklet |

Packages and the one-way import rule (build prompt §4), enforced by `scripts/boundaries.mjs`:

| Package | May import |
| --- | --- |
| crates/dsp-core | nothing |
| crates/modules | dsp-core |
| packages/project | nothing |
| packages/features | project, the WebAssembly bindings |
| packages/graph | project, the WebAssembly bindings |
| packages/audio | project, graph |
| packages/ui | all of the above; nothing imports ui |

## Version-one depth
- **One file** (p. 2): scripts, styles, fonts as data, icons as drawings, audio code, workers from inline text, Guide and tour text. No CDN, analytics or update check.
- **No network** (p. 2): a strict CSP allows only inline code and blob workers. The build hashes the final script and styles into the policy (build prompt §4; game plan).
- **Isolation headers**: the local script sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (build prompt §4).
- **Two builds**: development (served with headers, source maps) and release (`michael-dawson.html`, opened by a test with no network) (build prompt §4).
- **Engine version**: each project records it; a newer engine is offered, never applied silently (p. 2).
- **Code conventions** (build prompt §5): strict TypeScript, no `any`, ES modules, discriminated unions for recipes and history steps, disk data narrowed at the boundary; Rust with no `unsafe` outside the WebAssembly boundary and no panic or allocation in the render path; few dependencies, each justified in `docs/decisions.md`; the release build prints a size breakdown (p. 8); comments say why and cite the spec or draft page; one feature per commit.

## Tests
- Boundary check fails on a planted engine-to-interface import (`scripts/boundaries.test.ts`). **Passing.**
- Release build writes exactly one file (`scripts/report-size.mjs`). **Passing.**
- Chromium loads the file from the local script with `crossOriginIsolated` true and no outside request (`tests/browser/one-file.spec.ts`). **Passing.**
- Phase 1: no blocked resource under the CSP; worklet loads from a blob; WebAssembly compiles on the main thread and reaches the worklet through constructor options (game plan, session 5).
- Phase 1: the whole suite passes with and without SharedArrayBuffer (game plan, engine rules).

## Gaps
- Offline installed app: spiked; the service worker lives in the local script, not as a second app file. Owner to confirm (gaps.md).
- Whether the browser keeps folder permission between launches (build prompt §16).
