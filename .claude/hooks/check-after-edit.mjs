// PostToolUse hook: after each edit, type-check and run the unit tests of the touched package.
// A failure exits 2, so Claude sees the output and fixes it before moving on.
import { spawnSync } from "node:child_process";
import { relative, resolve } from "node:path";

/** Which commands prove an edit to this path. Returns [] for files no check covers. */
export function commandsFor(rel) {
  const parts = rel.split("/");
  if (parts[0] === "packages" && parts[1]) {
    return [
      ["pnpm", ["exec", "tsc", "-b", `packages/${parts[1]}`]],
      ["pnpm", ["exec", "vitest", "run", "--passWithNoTests", `packages/${parts[1]}/`]],
      ["node", ["scripts/check-boundaries.mjs"]],
    ];
  }
  if (parts[0] === "apps" && parts[1]) {
    return [
      ["pnpm", ["exec", "tsc", "-b", `apps/${parts[1]}`]],
      ["pnpm", ["exec", "vitest", "run", "--passWithNoTests", `apps/${parts[1]}/`]],
    ];
  }
  if (parts[0] === "crates" && parts[1]) {
    return [["cargo", ["test", "--quiet", "-p", parts[1]]]];
  }
  if (parts[0] === "scripts" || (parts[0] === ".claude" && parts[1] === "hooks")) {
    return [["pnpm", ["exec", "vitest", "run", "scripts/"]]];
  }
  return [];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  const input = JSON.parse(raw || "{}");
  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const path = input?.tool_input?.file_path;
  if (!path) process.exit(0);
  const rel = relative(projectDir, resolve(projectDir, path)).split("\\").join("/");
  for (const [cmd, args] of commandsFor(rel)) {
    const r = spawnSync(cmd, args, { cwd: projectDir, encoding: "utf8" });
    if (r.status !== 0) {
      process.stderr.write(`Check failed after editing ${rel}: ${cmd} ${args.join(" ")}\n${r.stdout}${r.stderr}`.slice(-6000));
      process.exit(2);
    }
  }
}
