/**
 * Ordering and selection logic for the chat model picker.
 *
 * The picker used to be a wall of toggle pills in registry order, which made
 * the leading model invisible and made it easy to select six billed API calls
 * by accident. This module fixes both with three rules, kept pure so they can
 * be tested without a DOM:
 *
 * 1. ORDER: candidates sort by live Community Agreement Score, best first.
 *    The score comes from the same computation as the scoreboard
 *    (computeMethodMetrics via /api/public/method-metrics) - never from a
 *    hardcoded name. When scores are unavailable the fallback is versionLabel
 *    descending, so newer serving versions still float up.
 *
 * 2. DEFAULT: with no selection in the URL, the top-ranked model is selected
 *    alone. "The leading model" is whatever the data says today.
 *
 * 3. SELECTION: tapping a row replaces the selection (radio-like); a separate
 *    "+ compare" affordance adds up to MAX_COMPARE_MODELS total. The chat
 *    grid renders three columns well; more than that turns comparison into
 *    skimming. Legacy share links may still carry up to MAX_CHAT_MODELS
 *    (chat-selection.ts) - the cap here governs what the picker ADDS, not
 *    what an old URL may resolve.
 */

/** What the picker knows about a candidate before scores arrive. */
export interface PickerCandidate {
  slug: string;
  name: string;
  kind: string;
  ragEnabled: boolean;
  /** Human method label ("retrieval v4", "fine-tuned", ...), derived
   * server-side by approachLabel so client and scoreboard cannot drift. */
  approach: string;
  versionLabel: string | null;
}

/** A candidate joined with its live score (null = not scored yet). */
export interface RankedCandidate extends PickerCandidate {
  score: number | null;
}

/** Hard cap on models the picker will assemble: the chat grid renders up to
 * three columns legibly, and each model is a separate billed API call. */
export const MAX_COMPARE_MODELS = 3;

/**
 * Join candidates with their live scores and sort best-first.
 *
 * Scores are keyed by candidate NAME because that is how computeMethodMetrics
 * keys its scoreboard rows. Ties and unscored rows fall back to versionLabel
 * descending (so "rag-v4" outranks "rag-v3"), then name, so the order is
 * total and stable. Unscored rows always sort below scored ones.
 */
export function rankChatCandidates(
  candidates: readonly PickerCandidate[],
  scoreByName: ReadonlyMap<string, number | null> | null,
): RankedCandidate[] {
  return candidates
    .map((c) => ({ ...c, score: scoreByName?.get(c.name) ?? null }))
    .sort((a, b) => {
      if (a.score !== null || b.score !== null) {
        if (a.score === null) return 1;
        if (b.score === null) return -1;
        if (a.score !== b.score) return b.score - a.score;
      }
      const av = a.versionLabel ?? "";
      const bv = b.versionLabel ?? "";
      if (av !== bv) return bv.localeCompare(av);
      return a.name.localeCompare(b.name);
    });
}

/**
 * The default selection when the URL names no models: the current leader,
 * alone. One model is the honest default - it answers fastest, costs one API
 * call, and comparison is an explicit choice, not an accident.
 */
export function defaultChatSelection(
  ranked: readonly RankedCandidate[],
): string[] {
  return ranked.length > 0 ? [ranked[0].slug] : [];
}

/** Tap a row: the selection becomes exactly that model (radio semantics). */
export function selectOnly(slug: string): string[] {
  return [slug];
}

/**
 * "+ compare": add one more model, preserving order, refusing duplicates and
 * anything past the cap. Returns a fresh array either way so callers can
 * treat the result as the next state.
 */
export function addCompare(
  selected: readonly string[],
  slug: string,
): string[] {
  if (selected.includes(slug) || selected.length >= MAX_COMPARE_MODELS) {
    return [...selected];
  }
  return [...selected, slug];
}

/** Remove one model from the selection (the chip's x). */
export function removeModel(
  selected: readonly string[],
  slug: string,
): string[] {
  return selected.filter((s) => s !== slug);
}

/**
 * Split the ranked list into the rows worth reading first and the long tail
 * behind "show all models".
 *
 * Primary = scored, non-baseline arms: the candidates that might actually be
 * deployed, with evidence attached. Everything else - untuned baselines and
 * unscored legacy arms - collapses. When nothing qualifies as primary (e.g.
 * scores unavailable), everything is primary: a fully collapsed picker would
 * hide all the models.
 */
export function partitionPicker(ranked: readonly RankedCandidate[]): {
  primary: RankedCandidate[];
  tail: RankedCandidate[];
} {
  const primary = ranked.filter(
    (r) => r.score !== null && r.kind !== "baseline",
  );
  if (primary.length === 0) return { primary: [...ranked], tail: [] };
  return {
    primary,
    tail: ranked.filter((r) => r.score === null || r.kind === "baseline"),
  };
}

/**
 * What the picker calls one arm: the model it runs on, and the short label
 * that tells it apart from the other arms on that model. The registered names
 * all open with the same words ("Gemini 3.1 Pro + Igala RAG v4.5"), so a list
 * of them reads as one name repeated; grouped by model, only "v4.5" is left
 * to read. Same reading of the name as the Benchmark chart's row labels.
 */
export function armParts(c: Pick<PickerCandidate, "name" | "approach">): {
  model: string;
  label: string;
} {
  const name = c.name.replace(/\s*\(no repair\)\s*$/i, "");
  const rag = name.match(/^(.*?)\s*\+\s*(?:Igala\s+)?RAG(?:\s+v[\d.]+)?$/i);
  if (rag) {
    const version = c.approach.match(/^retrieval (v[\d.]+)( \(no repair\))?$/);
    return {
      model: rag[1].trim(),
      label: version
        ? version[1] + (version[2] ? ", no repair" : "")
        : c.approach,
    };
  }
  if (c.approach === "untouched") return { model: c.name, label: "Plain" };
  return { model: c.name, label: c.approach };
}

export interface PickerGroup {
  model: string;
  arms: (RankedCandidate & { label: string })[];
}

/**
 * The ranked list as one row per model, each holding its arms in ranked
 * order. Rows are ordered by their best arm, so the leader's model is first.
 * A model with a scored method arm is primary; a model that only has its
 * plain baseline, or nothing scored, waits behind the disclosure. As in
 * partitionPicker, when nothing qualifies everything is primary.
 */
export function groupPicker(ranked: readonly RankedCandidate[]): {
  primary: PickerGroup[];
  tail: PickerGroup[];
} {
  const groups = new Map<string, PickerGroup>();
  for (const c of ranked) {
    const { model, label } = armParts(c);
    const g = groups.get(model) ?? { model, arms: [] };
    g.arms.push({ ...c, label });
    groups.set(model, g);
  }
  const all = [...groups.values()];
  const primary = all.filter((g) =>
    g.arms.some((a) => a.score !== null && a.kind !== "baseline"),
  );
  if (primary.length === 0) return { primary: all, tail: [] };
  return { primary, tail: all.filter((g) => !primary.includes(g)) };
}

/**
 * The comparison most people open this page for: the leading method beside
 * the same model with no method. Null when the leader has no plain sibling.
 */
export function plainSibling(
  ranked: readonly RankedCandidate[],
  slug: string,
): RankedCandidate | null {
  const of = ranked.find((c) => c.slug === slug);
  if (!of || of.kind === "baseline") return null;
  const model = armParts(of).model;
  return (
    ranked.find((c) => c.kind === "baseline" && armParts(c).model === model) ??
    null
  );
}
