import { describe, expect, it } from "vitest";
import { inputChoices, sourcesOf } from "./inputs.ts";

describe("input choices", () => {
  it("lists every opened input alone and each neighbouring pair", () => {
    expect(inputChoices(1).map((c) => c.value)).toEqual(["1"]);
    expect(inputChoices(4).map((c) => c.value)).toEqual(["1", "2", "3", "4", "1+2", "3+4"]);
    expect(inputChoices(3).map((c) => c.label)).toEqual(["Input 1 (mono)", "Input 2 (mono)", "Input 3 (mono)", "Inputs 1 + 2 (stereo)"]);
  });
  it("maps a choice to zero-based inputs and refuses anything else", () => {
    expect(sourcesOf("3")).toEqual([2]);
    expect(sourcesOf("7+8")).toEqual([6, 7]);
    expect(sourcesOf("1+3")).toBeNull();
    expect(sourcesOf("0")).toBeNull();
    expect(sourcesOf("x")).toBeNull();
  });
});
