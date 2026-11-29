import { describe, it, expect } from "vitest";
import {
  pickBaseAndSystem,
  rankBaseAndSystemPairs,
  underlyingModelKey,
  type PairCandidate,
} from "./base-and-system";

const row = (over: Partial<PairCandidate> & { slug: string }): PairCandidate => ({
  name: over.slug,
  kind: "rag",
  provider: "google",
  baseModelId: "gemini-3.1-pro-preview",
  versionLabel: null,
  ragEnabled: true,
  inPairingPool: false,
  archived: false,
  ...over,
});

const baseline = (slug: string, over: Partial<PairCandidate> = {}) =>
  row({ slug, kind: "baseline", ragEnabled: false, ...over });

/** The registry as it stood on 2026-11-29, reduced to what matters here. */
const REGISTRY: PairCandidate[] = [
  baseline("gemini-3-1-pro", { inPairingPool: true }),
  row({ slug: "gemini-3-1-pro-rag-v3", versionLabel: "rag-v3", inPairingPool: true }),
  row({ slug: "gemini-3-1-pro-rag-v4", versionLabel: "rag-v4" }),
  row({ slug: "gemini-3-1-pro-rag-v4-4", versionLabel: "rag-v4-4", inPairingPool: true }),
  row({ slug: "gemini-3-1-pro-rag-v4-5", versionLabel: "rag-v4-5", inPairingPool: true }),
  baseline("gemini-3-1-pro-tonestrip", {
    provider: "derived",
    baseModelId: "derived:gemini-3.1-pro-preview",
  }),
  baseline("claude-opus-5", {
    provider: "openrouter",
    baseModelId: "anthropic/claude-opus-5",
  }),
  row({
    slug: "claude-opus-5-rag-v4",
    versionLabel: "rag-v4",
    provider: "openrouter",
    baseModelId: "anthropic/claude-opus-5",
  }),
  row({
    slug: "claude-opus-5-rag-v4-1",
    versionLabel: "rag-v4-1",
    provider: "openrouter",
    baseModelId: "anthropic/claude-opus-5",
  }),
  row({
    slug: "claude-opus-5-rag-v4-1-norepair",
    versionLabel: "rag-v4-1-norepair",
    provider: "openrouter",
    baseModelId: "anthropic/claude-opus-5",
  }),
  baseline("gpt-4o-baseline", { provider: "openai", baseModelId: "gpt-4.1" }),
  row({
    slug: "gpt-4-1-rag-v4",
    versionLabel: "rag-v4",
    provider: "openai",
    baseModelId: "gpt-4.1",
  }),
  baseline("gpt-4o-mini-baseline", {
    provider: "openai",
    baseModelId: "gpt-4.1-mini",
  }),
  // A system on a model with no baseline: nothing to compare it with.
  row({
    slug: "llama-rag-v4",
    versionLabel: "rag-v4",
    provider: "openai-compatible",
    baseModelId: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
  }),
  // A baseline on a model with only an old system: not a v4-family pair.
  baseline("gemma-baseline", {
    provider: "openai-compatible",
    baseModelId: "google/gemma-4-31B-it",
  }),
  row({
    slug: "gemma-rag-v2",
    versionLabel: "rag-v2",
    provider: "openai-compatible",
    baseModelId: "google/gemma-4-31B-it",
  }),
];

const slugs = (pairs: { base: PairCandidate; system: PairCandidate }[]) =>
  pairs.map((p) => [p.base.slug, p.system.slug]);

describe("rankBaseAndSystemPairs", () => {
  it("gives one pair per underlying model, newest version of the system first", () => {
    expect(slugs(rankBaseAndSystemPairs(REGISTRY))).toEqual([
      ["gemini-3-1-pro", "gemini-3-1-pro-rag-v4-5"],
      ["claude-opus-5", "claude-opus-5-rag-v4-1"],
      ["gpt-4o-baseline", "gpt-4-1-rag-v4"],
    ]);
  });

  it("never calls an ablation arm our system", () => {
    // "v4.1 (no repair)" sits above v4.1 in the family list, and is the same
    // system with a part switched off.
    const systems = rankBaseAndSystemPairs(REGISTRY).map((p) => p.system.slug);
    expect(systems).not.toContain("claude-opus-5-rag-v4-1-norepair");
  });

  it("pairs a system only with a baseline on the very same model", () => {
    for (const pair of rankBaseAndSystemPairs(REGISTRY)) {
      expect(underlyingModelKey(pair.base)).toBe(underlyingModelKey(pair.system));
      expect(pair.base.kind).toBe("baseline");
      expect(pair.base.ragEnabled).toBe(false);
      expect(pair.system.ragEnabled).toBe(true);
    }
  });

  it("ignores scoring devices and archived rows", () => {
    const withArchived = REGISTRY.map((c) =>
      c.slug === "gemini-3-1-pro-rag-v4-5" ? { ...c, archived: true } : c,
    );
    expect(slugs(rankBaseAndSystemPairs(withArchived))[0]).toEqual([
      "gemini-3-1-pro",
      "gemini-3-1-pro-rag-v4-4",
    ]);
    const derivedOnly = REGISTRY.filter(
      (c) => c.provider === "derived" || c.slug === "gemini-3-1-pro-rag-v4-5",
    );
    expect(rankBaseAndSystemPairs(derivedOnly)).toEqual([]);
  });

  it("skips a model that has a system but no baseline, or only an old system", () => {
    const models = rankBaseAndSystemPairs(REGISTRY).map((p) => p.system.baseModelId);
    expect(models).not.toContain("meta-llama/Llama-3.3-70B-Instruct-Turbo");
    expect(models).not.toContain("google/gemma-4-31B-it");
  });

  it("prefers the row speakers are judging when two share a version", () => {
    const twins = [
      baseline("base-b"),
      baseline("base-a"),
      row({ slug: "sys-z", versionLabel: "rag-v4-5" }),
      row({ slug: "sys-y", versionLabel: "rag-v4-5", inPairingPool: true }),
    ];
    expect(slugs(rankBaseAndSystemPairs(twins))).toEqual([["base-a", "sys-y"]]);
  });

  it("does not depend on the order the registry is read in", () => {
    const reversed = [...REGISTRY].reverse();
    expect(slugs(rankBaseAndSystemPairs(reversed))).toEqual(
      slugs(rankBaseAndSystemPairs(REGISTRY)),
    );
  });

  it("is empty for an empty registry", () => {
    expect(rankBaseAndSystemPairs([])).toEqual([]);
  });
});

describe("pickBaseAndSystem", () => {
  it("is the first pair", () => {
    const pair = pickBaseAndSystem(REGISTRY);
    expect(pair?.base.slug).toBe("gemini-3-1-pro");
    expect(pair?.system.slug).toBe("gemini-3-1-pro-rag-v4-5");
  });

  it("is null when the registry has no pair", () => {
    expect(pickBaseAndSystem([baseline("only-a-baseline")])).toBeNull();
  });
});
