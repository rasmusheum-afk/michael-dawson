import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript module without types
import { guard } from "../.claude/hooks/guard-owner-files.mjs";
// @ts-expect-error plain JavaScript module without types
import { commandsFor } from "../.claude/hooks/check-after-edit.mjs";

const root = process.cwd();
const edit = (file_path: string) => ({ tool_name: "Edit", tool_input: { file_path } });

describe("guard hook (owner's files)", () => {
  it("asks before an edit to tests/golden/", () => {
    expect(guard(edit(`${root}/tests/golden/gain.hash`), root)?.hookSpecificOutput.permissionDecision).toBe("ask");
  });
  it("asks before an edit to docs/decisions.md", () => {
    expect(guard(edit("docs/decisions.md"), root)?.hookSpecificOutput.permissionDecision).toBe("ask");
  });
  it("lets other edits through", () => {
    expect(guard(edit("packages/graph/src/index.ts"), root)).toBeNull();
  });
  it("fires as a real process with hook input on stdin", () => {
    const r = spawnSync("node", [".claude/hooks/guard-owner-files.mjs"], {
      input: JSON.stringify(edit("docs/decisions.md")),
      encoding: "utf8",
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    });
    expect(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision).toBe("ask");
  });
});

describe("after-edit hook", () => {
  it("type-checks and tests the touched package", () => {
    const cmds = commandsFor("packages/graph/src/index.ts").map(([c, a]: [string, string[]]) => `${c} ${a.join(" ")}`);
    expect(cmds).toContain("pnpm exec tsc -b packages/graph");
    expect(cmds).toContain("pnpm exec vitest run --passWithNoTests packages/graph/");
  });
  it("runs cargo test for a crate", () => {
    expect(commandsFor("crates/dsp-core/src/lib.rs")).toEqual([["cargo", ["test", "--quiet", "-p", "dsp-core"]]]);
  });
  it("exits 2 with the failure when a check fails", () => {
    // An edit to a crate that does not exist makes cargo fail, as a broken edit would.
    const r = spawnSync("node", [".claude/hooks/check-after-edit.mjs"], {
      input: JSON.stringify(edit("crates/no-such-crate/src/lib.rs")),
      encoding: "utf8",
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/Check failed after editing crates\/no-such-crate/);
  }, 60_000);
});
