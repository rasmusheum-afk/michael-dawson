import { checkBoundaries } from "./boundaries.mjs";
const problems = checkBoundaries(process.cwd());
if (problems.length) {
  console.error("Package boundaries broken:\n" + problems.map((p) => "  - " + p).join("\n"));
  process.exit(1);
}
console.log("Package boundaries hold.");
