import { describe, expect, it } from "vitest";
import {
  GEMINI_4_SLUGS,
  GEMINI_4_TARGETS,
  gemini4TargetsFor,
} from "./gemini-4-targets";
import { servingModeFor } from "./frontier-targets";
import { isV4FamilyVersionLabel } from "./frozen-exam";
import { rankBaseAndSystemPairs } from "./base-and-system";
import { priceForModel } from "./pricing";

describe("GEMINI_4_TARGETS", () => {
  it("registers the plain model and the v4.5 system for Argon and Carbon", () => {
    expect(GEMINI_4_SLUGS).toEqual([
      "gemini-4-argon",
      "gemini-4-argon-rag-v4-5",
      "gemini-4-carbon",
      "gemini-4-carbon-rag-v4-5",
    ]);
  });

  it("uses Google's model ids, one per variant", () => {
    for (const t of GEMINI_4_TARGETS) {
      expect(t.provider).toBe("google");
      expect(t.baseModelId).toBe(`gemini-4-${t.variant}`);
    }
  });

  it("omits temperature and leaves the thinking trace room", () => {
    for (const t of GEMINI_4_TARGETS) {
      expect(t.decodingParams).toEqual({ temperature: null, maxTokens: 32768 });
    }
  });

  it("marks shapes consistently, and the system row is one the exam serves", () => {
    for (const t of GEMINI_4_TARGETS) {
      if (t.kind === "baseline") {
        expect(t.ragEnabled).toBe(false);
        expect(t.versionLabel).toBeNull();
        expect(servingModeFor(t)).toBe("baseline");
        expect(t.parentSlug).toBeNull();
      } else {
        expect(t.kind).toBe("rag");
        expect(t.ragEnabled).toBe(true);
        expect(isV4FamilyVersionLabel(t.versionLabel)).toBe(true);
        expect(t.parentSlug).toBe("gemini-3-1-pro-rag-v4-5");
      }
    }
  });

  it("gives each variant a base-and-system pair on its own model", () => {
    const pairs = rankBaseAndSystemPairs(GEMINI_4_TARGETS);
    expect(pairs.map((p) => [p.base.slug, p.system.slug])).toEqual([
      ["gemini-4-argon", "gemini-4-argon-rag-v4-5"],
      ["gemini-4-carbon", "gemini-4-carbon-rag-v4-5"],
    ]);
  });

  it("is priced at the Gemini 4 rate, not the default", () => {
    for (const t of GEMINI_4_TARGETS) {
      expect(priceForModel(t.baseModelId)).toEqual({ input: 4, output: 20 });
      expect(priceForModel(t.slug)).toEqual({ input: 4, output: 20 });
    }
  });
});

describe("gemini4TargetsFor", () => {
  it("returns every row when no variant is named", () => {
    expect(gemini4TargetsFor([])).toHaveLength(4);
  });

  it("narrows to the variants asked for", () => {
    expect(gemini4TargetsFor(["carbon"]).map((t) => t.slug)).toEqual([
      "gemini-4-carbon",
      "gemini-4-carbon-rag-v4-5",
    ]);
  });

  it("refuses a variant it does not know", () => {
    expect(() => gemini4TargetsFor(["hydrogen"])).toThrow(/unknown Gemini 4/);
  });
});
