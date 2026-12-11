/**
 * The December 2026 Gemini 4 arms: Argon and Carbon, each as the plain model
 * and as the plain model with version 4.5 of our system around it.
 *
 * WHY TWO MODELS. "Gemini 4" is a family. Argon (gemini-4-argon, October
 * 2026) is the general model, Carbon (gemini-4-carbon, November 2026) the one
 * that reasons longest. Nobody has measured either on Igala, so both take the
 * frozen exam plain and the better one becomes the base our system runs on
 * (Halim's call, 2026-12-11). Model ids read on ai.google.dev that day.
 *
 * WHY temperature null. Gemini 4 ignores temperature, top_p and top_k. null
 * is this registry's sanctioned opt-out (parseDecoding omits the field), the
 * same one the Claude Opus 5 rows carry, and it says the truth: these arms
 * are not pinned to a sampling setting, because the model no longer takes
 * one. An exam on them is not byte-reproducible the way a temperature 0 exam
 * on Gemini 3.1 Pro is.
 *
 * WHY maxTokens 32768. The thinking trace bills against the output budget,
 * and Google's migration note asks for at least 32,768 on this family. At
 * 4096, the budget the Gemini 3.1 Pro rows carry, a long trace leaves the
 * answer no room (the Gemma and Opus 5 empty-answer trap, frontier-targets.ts).
 *
 * WHY ONLY rag-v4-5. Version 4.5 is the system in front of the community
 * today. The question this registration answers is "what does changing the
 * base model do", so everything else is held still: same label, same
 * retrieval, same prompt, same repair round.
 *
 * Lives in src/lib so the shape rules are unit-tested, like
 * frontier-targets.ts. Registered by scripts/register-gemini-4.ts.
 */

import type { FrontierTarget } from "@/lib/arena/frontier-targets";

export const GEMINI_4_DECODING = { temperature: null, maxTokens: 32768 };

/** The system version every Gemini 4 system row serves. */
export const GEMINI_4_SYSTEM_VERSION = "rag-v4-5";

/** The row a Gemini 4 system row descends from: the same system, older base. */
export const GEMINI_4_SYSTEM_PARENT_SLUG = "gemini-3-1-pro-rag-v4-5";

export type Gemini4Variant = "argon" | "carbon";

export interface Gemini4Target
  extends Omit<FrontierTarget, "decodingParams" | "versionLabel"> {
  variant: Gemini4Variant;
  versionLabel: typeof GEMINI_4_SYSTEM_VERSION | null;
  decodingParams: typeof GEMINI_4_DECODING;
}

function pair(
  variant: Gemini4Variant,
  label: string,
  colors: [string, string],
): Gemini4Target[] {
  const baseModelId = `gemini-4-${variant}`;
  return [
    {
      variant,
      slug: baseModelId,
      name: `Gemini 4 ${label}`,
      family: "gemini",
      provider: "google",
      baseModelId,
      kind: "baseline",
      ragEnabled: false,
      versionLabel: null,
      decodingParams: GEMINI_4_DECODING,
      color: colors[0],
      parentSlug: null,
    },
    {
      variant,
      slug: `${baseModelId}-rag-v4-5`,
      name: `Gemini 4 ${label} + Igala RAG v4.5`,
      family: "gemini",
      provider: "google",
      baseModelId,
      kind: "rag",
      ragEnabled: true,
      versionLabel: GEMINI_4_SYSTEM_VERSION,
      decodingParams: GEMINI_4_DECODING,
      color: colors[1],
      parentSlug: GEMINI_4_SYSTEM_PARENT_SLUG,
    },
  ];
}

export const GEMINI_4_TARGETS: Gemini4Target[] = [
  ...pair("argon", "Argon", ["#0f5c4d", "#3f9483"]),
  ...pair("carbon", "Carbon", ["#3b2a6b", "#7b68b5"]),
];

export const GEMINI_4_SLUGS = GEMINI_4_TARGETS.map((t) => t.slug);

/** The rows for the variants asked for; every variant when none is named. */
export function gemini4TargetsFor(
  variants: readonly string[],
): Gemini4Target[] {
  if (variants.length === 0) return GEMINI_4_TARGETS;
  const known = new Set<string>(GEMINI_4_TARGETS.map((t) => t.variant));
  const unknown = variants.filter((v) => !known.has(v));
  if (unknown.length > 0) {
    throw new Error(
      `unknown Gemini 4 variant: ${unknown.join(", ")} (known: ${[...known].join(", ")})`,
    );
  }
  return GEMINI_4_TARGETS.filter((t) => variants.includes(t.variant));
}
