// PreToolUse hook: before any edit to tests/golden/ or docs/decisions.md, stop and ask the owner.
// (Build prompt section 16: "Never edit tests/golden/ or docs/decisions.md without asking.")
import { relative, resolve } from "node:path";

export function guard(input, projectDir) {
  const path = input?.tool_input?.file_path ?? input?.tool_input?.notebook_path;
  if (!path) return null;
  const rel = relative(projectDir, resolve(projectDir, path)).split("\\").join("/");
  if (rel.startsWith("tests/golden/") || rel === "docs/decisions.md") {
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "ask",
        permissionDecisionReason: `${rel} belongs to the owner. Golden renders and the decided table change only with the owner's yes.`,
      },
    };
  }
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  const out = guard(JSON.parse(raw || "{}"), process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
  if (out) process.stdout.write(JSON.stringify(out));
}
