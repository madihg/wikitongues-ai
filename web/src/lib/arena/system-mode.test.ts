import { describe, it, expect } from "vitest";
import {
  SYSTEM_MODES,
  modeOfSlugs,
  roleOfSlug,
  slugsForMode,
} from "./system-mode";

const pair = { base: "plain-model", system: "plain-model-rag" };

describe("slugsForMode", () => {
  it("puts the base model on the left and our system on the right", () => {
    expect(slugsForMode("both", pair)).toEqual(["plain-model", "plain-model-rag"]);
  });

  it("asks one model alone in the other two modes", () => {
    expect(slugsForMode("system", pair)).toEqual(["plain-model-rag"]);
    expect(slugsForMode("base", pair)).toEqual(["plain-model"]);
  });
});

describe("modeOfSlugs", () => {
  it("is the inverse of slugsForMode", () => {
    for (const { mode } of SYSTEM_MODES) {
      expect(modeOfSlugs(slugsForMode(mode, pair), pair)).toBe(mode);
    }
  });

  it("does not care which of the two is listed first", () => {
    expect(modeOfSlugs(["plain-model-rag", "plain-model"], pair)).toBe("both");
  });

  it("is null for any other selection", () => {
    expect(modeOfSlugs([], pair)).toBeNull();
    expect(modeOfSlugs(["someone-else"], pair)).toBeNull();
    expect(modeOfSlugs(["plain-model", "someone-else"], pair)).toBeNull();
    expect(
      modeOfSlugs(["plain-model", "plain-model-rag", "someone-else"], pair),
    ).toBeNull();
    expect(modeOfSlugs(["plain-model", "plain-model"], pair)).toBeNull();
  });
});

describe("roleOfSlug", () => {
  it("names the two roles and nothing else", () => {
    expect(roleOfSlug("plain-model", pair)).toBe("Base model");
    expect(roleOfSlug("plain-model-rag", pair)).toBe("Our system");
    expect(roleOfSlug("someone-else", pair)).toBeNull();
  });
});

describe("SYSTEM_MODES", () => {
  it("offers the comparison first, then each side alone", () => {
    expect(SYSTEM_MODES.map((m) => [m.mode, m.label])).toEqual([
      ["both", "Side by side"],
      ["system", "Our system"],
      ["base", "Base model"],
    ]);
  });
});
