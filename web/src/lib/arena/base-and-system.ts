import { V4_FAMILY_VERSION_LABELS } from "@/lib/arena/frozen-exam";

/**
 * "The base model" and "our system", chosen from the candidate registry.
 *
 * The Chat and translate pages compare two things a visitor can understand
 * without knowing the registry: the model as it comes, and the same model
 * with everything this project built around it. Which rows those are is
 * derived here, not written into a page, so registering a newer version of
 * the system moves both pages to it with no code change.
 *
 * OUR SYSTEM is the newest registered version of the retrieval system (the
 * v4 family: the only versions the translate route knows how to serve).
 * THE BASE MODEL is the plain baseline that runs on the very same underlying
 * model, so the comparison changes one thing only.
 *
 * MORE THAN ONE PAIR. The system is registered on several underlying models
 * (Gemini 3.1 Pro, Claude Opus 5, GPT-4.1), each behind its own provider
 * account. The pairs are ranked, best first, so that when the first model's
 * account cannot answer (out of credit, on 2026-11-29) the pages can fall
 * back to the next pair instead of showing an error (provider-health.ts).
 *
 * Pure: the registry rows are passed in.
 */

export interface PairCandidate {
  slug: string;
  name: string;
  kind: string;
  provider: string;
  baseModelId: string;
  versionLabel: string | null;
  ragEnabled: boolean;
  inPairingPool?: boolean | null;
  archived?: boolean | null;
}

export interface BaseAndSystem<T extends PairCandidate> {
  base: T;
  system: T;
}

/** Newest version last in the registry's own list, so a higher index is newer. */
function versionRank(label: string | null): number {
  return (V4_FAMILY_VERSION_LABELS as readonly string[]).indexOf(label ?? "");
}

/**
 * Ablation arms: a version of the system with one part switched off,
 * registered to measure what that part is worth. Never "our system".
 */
const ABLATION_LABELS: ReadonlySet<string> = new Set(["rag-v4-1-norepair"]);

/** A row a person can actually talk to. */
function servable(c: PairCandidate): boolean {
  // provider "derived" is a scoring device (tone-stripped copies of another
  // row's answers): nothing behind it can answer a question.
  return c.archived !== true && c.provider !== "derived";
}

/** Rows a speaker is currently judging come first, then a stable order. */
function byPreference(a: PairCandidate, b: PairCandidate): number {
  const pool = Number(b.inPairingPool === true) - Number(a.inPairingPool === true);
  if (pool !== 0) return pool;
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

/** The underlying model a row runs on: one provider account, one model. */
export function underlyingModelKey(c: {
  provider: string;
  baseModelId: string;
}): string {
  return `${c.provider}|${c.baseModelId}`;
}

/**
 * Every base-and-system pair the registry holds, best first: one pair per
 * underlying model, made of the newest version of the system on that model
 * and the plain baseline on the same model. A model with no baseline has no
 * pair (there would be nothing to compare the system with).
 *
 * "Best first" is newest version first. That is also the order of the
 * measured scores today (v4.5 on Gemini 3.1 Pro, then v4.1 on Claude Opus 5,
 * then v4 on GPT-4.1).
 */
export function rankBaseAndSystemPairs<T extends PairCandidate>(
  candidates: readonly T[],
): BaseAndSystem<T>[] {
  const live = candidates.filter(servable);
  const systems = live
    .filter(
      (c) =>
        c.ragEnabled &&
        versionRank(c.versionLabel) >= 0 &&
        !ABLATION_LABELS.has(c.versionLabel ?? ""),
    )
    .sort(
      (a, b) =>
        versionRank(b.versionLabel) - versionRank(a.versionLabel) ||
        byPreference(a, b),
    );
  const out: BaseAndSystem<T>[] = [];
  const taken = new Set<string>();
  for (const system of systems) {
    const model = underlyingModelKey(system);
    // An older version on a model that already has its pair.
    if (taken.has(model)) continue;
    const base = live
      .filter(
        (c) =>
          c.kind === "baseline" &&
          !c.ragEnabled &&
          underlyingModelKey(c) === model,
      )
      .sort(byPreference)[0];
    if (!base) continue;
    taken.add(model);
    out.push({ base, system });
  }
  return out;
}

/**
 * The first pair, or null when the registry has no version of the system
 * with a plain baseline on the same model (then the pages fall back to the
 * full model picker rather than compare two unrelated models).
 */
export function pickBaseAndSystem<T extends PairCandidate>(
  candidates: readonly T[],
): BaseAndSystem<T> | null {
  return rankBaseAndSystemPairs(candidates)[0] ?? null;
}
