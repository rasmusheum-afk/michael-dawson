# Michael Dawson

A browser-based DAW for people who edit and mix by ear. It runs in Chrome or Edge as one
HTML file, works offline, and keeps everything in a folder you choose.

Status: Phase 0 (Ground). See `docs/state.md` and `docs/plan.md`.

## Run it

```sh
pnpm install
pnpm build      # writes apps/web/dist/michael-dawson.html
pnpm serve      # serves it at http://127.0.0.1:4173/ with the isolation headers
```

Open the address in Chrome or Edge.

## Test it

```sh
pnpm test       # Rust tests, package boundaries, type check, unit tests
pnpm e2e        # builds and drives the app in Chromium
```

Needs Node 22+, pnpm 10 and a Rust toolchain.
