// How it holds up with many recordings and long ones. Slow, so only on request: SCALE=1.
import { expect, test } from "@playwright/test";
import { band } from "./band.ts";

test.skip(!process.env.SCALE, "set SCALE=1 to run");
for (const [bars, copies, few] of [[8, 4, false], [100, 1, true]] as const) test(few ? "four minutes" : "many files", async ({ page }) => {
  test.setTimeout(600_000);
  page.on("console", (m) => m.text().startsWith("took") && console.log(m.text()));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "King Ledley" })).toBeVisible();
  const t0 = Date.now();
  await page.evaluate(band, { bars, copies, few });
  const t1 = Date.now();
  const r = await page.evaluate(async () => {
    const st = (window as any).klStore;
    const took: Record<string, number> = {};
    const time = async (n: string, f: () => Promise<unknown>) => {
      const a = performance.now();
      await f();
      console.log(`took ${n} ${Math.round(performance.now() - a)} ms`);
      took[n] = Math.round(performance.now() - a) / 1000;
    };
    await time("midi", async () => st.addHandles(await (window as any).showOpenFilePicker()));
    await time("import", () => st.addFolder());
    await time("analyse", () => st.analyse());
    const c = st.sorted.categories;
    await time("sort again", async () => (st.heard++, st.sorted));
    st.edit({ ok: true, name: "Tick", session: { ...st.s, out: { ...st.s.out, tiers: Object.fromEntries(c.map((x: any) => [x.id, [1, 2, 3, 4, 5, 6]])) } } });
    await time("plan", async () => st.needs(st.stems()));
    await time("export", () => st.export());
    return { took, files: st.s.files.length, workers: st.pool.size, cats: c.map((x: any) => `${x.name} ${x.files.length}`), loose: st.sorted.loose.length, bad: st.bad.size, made: st.made, toast: st.toast?.text };
  });
  console.log(`made in ${(t1 - t0) / 1000} s`, JSON.stringify(r, null, 1));
  expect(r.bad).toBe(1);
});
