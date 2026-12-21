// The Phase 1 engine spike panel (game plan, sessions 3–5). Temporary: it exists so the gate
// tests can drive render, cache and playback with real clicks. Phase 3 replaces it with rooms.
import { useEffect, useRef, useState } from "react";
import { GOLDEN_TEST_NODE, type TestNodeRecipe } from "@md/engine-wasm";
import { RenderGraph, type RenderState } from "@md/graph";
import { Player, type PlayerStats } from "@md/audio";
import { EngineClient, type Rendered } from "./engine-client.ts";

const NODE = "test-node";

export function Spike() {
  const client = useRef<EngineClient | null>(null);
  const graph = useRef<RenderGraph | null>(null);
  const player = useRef<Player | null>(null);
  const rendered = useRef<Rendered | null>(null);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<RenderState>("hatched");
  const [last, setLast] = useState<Pick<Rendered, "hash" | "fromCache" | "key"> | null>(null);
  const [stats, setStats] = useState<PlayerStats | null>(null);
  const [message, setMessage] = useState("Starting the engine…");

  useEffect(() => {
    let live = true;
    EngineClient.start().then(
      (c) => {
        if (!live) return;
        client.current = c;
        const g = new RenderGraph(c.version);
        g.add({ id: NODE, recipe: GOLDEN_TEST_NODE, upstream: [] });
        graph.current = g;
        setReady(true);
        setMessage(`Engine ${c.version} ready.`);
      },
      (e: unknown) => setMessage(`The engine could not start: ${String(e)}`),
    );
    return () => {
      live = false;
    };
  }, []);

  async function render() {
    const c = client.current;
    const g = graph.current;
    if (!c || !g) return;
    for (const id of g.outOfDate().length ? g.outOfDate() : [NODE]) {
      g.setState(id, "progress");
      setState("progress");
      const r = await c.render(g.key(id), g.recipe(id) as TestNodeRecipe);
      rendered.current = r;
      g.setState(id, "solid");
      setState("solid");
      setLast({ hash: r.hash, fromCache: r.fromCache, key: r.key });
      setMessage(r.fromCache ? "Read from the cache." : "Rendered and cached.");
    }
  }

  async function clearCache() {
    await client.current?.clearCache();
    setMessage("Cache deleted. The recipe is kept, so nothing is lost.");
  }

  function changeGain() {
    const g = graph.current;
    if (!g) return;
    const r = g.recipe(NODE) as TestNodeRecipe;
    g.edit(NODE, { ...r, gainDb: r.gainDb === -3 ? -6 : -3 });
    setState(g.state(NODE));
    setMessage("Gain changed. The node is out of date until it renders.");
  }

  async function ensurePlayer(): Promise<Player | null> {
    const c = client.current;
    if (!c) return null;
    if (!player.current) {
      const context = new AudioContext({ sampleRate: 48_000 });
      await context.resume();
      player.current = await Player.create({ context, workletUrl: EngineClient.workletUrl(), module: c.module, shared: self.crossOriginIsolated });
    }
    return player.current;
  }

  async function playTone() {
    const p = await ensurePlayer();
    p?.tone(48_000);
    setMessage("Playing a one-second 440 Hz tone made by the engine inside the audio thread.");
  }

  async function play() {
    const p = await ensurePlayer();
    const r = rendered.current;
    if (!p || !r) {
      setMessage("Render first, then play.");
      return;
    }
    const seconds = Number(new URLSearchParams(location.search).get("seconds") ?? "60");
    setStats(null);
    await p.play(r.samples, seconds * 48_000);
    setMessage(`Playing ${seconds} s.`);
    const poll = setInterval(async () => {
      const s = await p.stats();
      setStats(s);
      if (s.ended) {
        clearInterval(poll);
        setMessage(`Played ${seconds} s with ${s.underruns} underruns.`);
      }
    }, 250);
  }

  return (
    <section aria-label="Engine spike" style={{ display: "grid", gap: 12, maxWidth: 560 }}>
      <h2 style={{ margin: 0, fontSize: "calc(15px * var(--md-type, 1))", fontWeight: 600 }}>Engine spike (Phase 1)</h2>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button disabled={!ready} onClick={() => void render()}>Render</button>
        <button disabled={!ready} onClick={() => void clearCache()}>Delete cache</button>
        <button disabled={!ready} onClick={changeGain}>Change gain</button>
        <button disabled={!ready} onClick={() => void playTone()}>Play tone</button>
        <button disabled={!ready} onClick={() => void play()}>Play</button>
      </div>
      <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px", margin: 0 }}>
        <dt>Node state</dt>
        <dd data-testid="state">{state}</dd>
        <dt>Hash</dt>
        <dd data-testid="hash">{last?.hash ?? "–"}</dd>
        <dt>From cache</dt>
        <dd data-testid="from-cache">{last ? String(last.fromCache) : "–"}</dd>
        <dt>Memory</dt>
        <dd data-testid="memory">{self.crossOriginIsolated ? "shared" : "message transfer"}</dd>
        <dt>Underruns</dt>
        <dd data-testid="underruns">{stats ? String(stats.underruns) : "–"}</dd>
        <dt>Dropped</dt>
        <dd data-testid="dropped">{stats ? String(stats.dropped) : "–"}</dd>
        <dt>Playback</dt>
        <dd data-testid="playback">{stats ? (stats.ended ? "ended" : "playing") : "–"}</dd>
      </dl>
      <p role="status" data-testid="message" style={{ margin: 0, color: "var(--md-text-dim)" }}>{message}</p>
    </section>
  );
}
