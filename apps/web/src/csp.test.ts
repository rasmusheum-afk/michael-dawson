import { describe, expect, it } from "vitest";
import { insertPolicy, policyFor } from "../csp.ts";

describe("content security policy", () => {
  const html = `<html><head><style>b{}</style></head><body><script type="module">go()</script></body></html>`;
  it("lists a hash for each inline script and style, and nothing for the network", () => {
    const p = policyFor(html);
    expect(p).toMatch(/script-src 'sha256-[^']+' 'wasm-unsafe-eval' blob:/);
    expect(p).toMatch(/style-src 'sha256-[^']+'/);
    expect(p).toContain("connect-src 'none'");
    expect(p).toContain("default-src 'none'");
    expect(p).not.toMatch(/unsafe-inline|https?:/);
  });
  it("puts the policy first in the head", () => {
    expect(insertPolicy(html)).toMatch(/<head>\s*<meta http-equiv="Content-Security-Policy"/);
  });
});
