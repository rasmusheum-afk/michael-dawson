import { describe, expect, it } from "vitest";
import { unsupportedReason } from "./browser.ts";

describe("browser check (draft p. 2)", () => {
  it("accepts a browser with the folder picker", () => {
    expect(unsupportedReason({ showDirectoryPicker: () => undefined })).toBeNull();
  });
  it("gives a plain message otherwise", () => {
    expect(unsupportedReason({})).toMatch(/Chrome or Edge/);
  });
});
