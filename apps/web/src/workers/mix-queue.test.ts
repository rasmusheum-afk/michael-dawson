import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The mix worker runs one job at a time from its queue (`drain`). A job that awaits (the master,
// Metrics, PAN+, the master Compressor's lanes, the reference's loudness match) holds the queue
// while it runs, so the queue must go on when it ends: a bug scan of revision 8 found the master
// Compressor's lanes and the reference's match never restarted it, and every job asked for while
// they ran waited until some later request happened to wake the queue.

const src = readFileSync(new URL("./mix.worker.ts", import.meta.url), "utf8");
const asyncJobs = [...src.matchAll(/^async function (run\w+)\(/gm)].map((m) => m[1]!);
const drainAt = src.indexOf("function drain(): void {");
const drain = src.slice(drainAt, src.indexOf("\n}\n", drainAt));

describe("the mix worker's queue goes on after every job that awaits", () => {
  it("finds the queue and the jobs that await", () => {
    expect(drainAt).toBeGreaterThan(0);
    expect(asyncJobs).toEqual(expect.arrayContaining(["runMixLoud", "runMasterCompView", "runMetrics", "runMaster", "runFormats", "runPanPlus"]));
  });

  for (const job of ["runMixLoud", "runMasterCompView", "runMetrics", "runMaster", "runFormats", "runPanPlus"]) {
    it(`${job} restarts the queue when it ends, and drain waits for it`, () => {
      const calls = [...drain.matchAll(new RegExp(`void ${job}\\(engine, m\\)(.*)\\n(.*)`, "g"))];
      expect(calls.length).toBe(1);
      expect(calls[0]![1]).toBe(".then(() => setTimeout(drain, 0));");
      expect(calls[0]![2]!.trim()).toBe("return;");
    });
  }

  it("no job that awaits is started anywhere without the queue waiting for it", () => {
    for (const job of asyncJobs) {
      for (const m of src.matchAll(new RegExp(`void ${job}\\(([^)]*)\\)(.*)`, "g"))) {
        // Exports and stems restart the queue in their own finally; every other job is drain's.
        if (job === "exportMix" || job === "exportStems") continue;
        expect(m[2], `${job}(${m[1]})`).toBe(".then(() => setTimeout(drain, 0));");
      }
    }
  });
});
