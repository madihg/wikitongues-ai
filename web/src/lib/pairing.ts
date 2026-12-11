/**
 * Annotation queue assignment.
 *
 * Each annotator sees each prompt AT MOST ONCE. Different annotators are
 * assigned DIFFERENT model pairs for the same prompt, so across the whole
 * team every C(n,2) pair combination gets covered, and as an annotator
 * moves through their queue they encounter every model at least once.
 *
 * The assignment is a pure function of (annotatorId, promptId, nOutputs) -
 * no state, no DB round trip needed to know which pair a given annotator
 * would get for a given prompt. /next and /summary both call it fresh, so
 * a queue can be recomputed at any point (e.g. after outputs are
 * regenerated and output order shifts) without the two routes drifting
 * apart from each other.
 *
 * ─── THE 2026-08-20 PIVOT (tasks/annotation-pivot-decision.md) ────────────
 *
 * Pairwise episodes are now drawn only from a PAIRING POOL of strong arms
 * (CandidateModel.inPairingPool, a DB flag - never a hardcoded slug list).
 * When the pool is active:
 *
 *   - Only pool-arm outputs are pairing-eligible (`pairingEligibleOutputs`).
 *     Without this filter, assignedPair would dilute strong pairs across
 *     C(n,2) combinations that include the old weak outputs - the exact
 *     wall (99.3% both_inadequate) the pivot is escaping.
 *   - Held-out (frozen benchmark) prompts leave the pairwise queue: the
 *     frozen 43 stay cold-authored only, forever.
 *   - The queue is LANE-ORDERED (`computeQueueState`):
 *       1. zero-gold prompts first - one episode there mints first gold
 *          (cold) AND a strong-pair preference AND a correction, the
 *          maximum-yield episode;
 *       2. then a deterministic 2:1 interleave of strong-pair prompts
 *          (gold coverage exists, cold-first optional) against long-form
 *          cold-mandatory prompts - which lands the strong-pair lane at
 *          ~60-70% of episodes and the cold lane at ~30-40%, the decided
 *          weighting.
 *   - Whether an episode asks for a cold answer FIRST is `goldFirstFor`:
 *     mandatory on zero-gold and long-form prompts, optional (skipped) once
 *     a prompt has >= 2 gold answers, and the per-bucket default in between.
 *
 * When the pool is empty (pre-pivot state), every behaviour above degrades
 * to the old scheme: all outputs pairable, input order preserved, bucket
 * default for goldFirst.
 */

/**
 * ─── THE PAIRING WHITELIST (option (a) pool prep) ──────────────────────────
 *
 * Single-sourced: this is the ONLY place ALLOWED_PAIRINGS is defined, and
 * assignedPair() and hasAllowedPair() are the only places that read it. When non-empty, a pair of
 * candidate slugs may be drawn for an episode only if it (in either order)
 * appears here - everything else degrades exactly to the old scheme (every
 * C(n,2) combination of pairing-eligible outputs is drawable).
 *
 * Set for the v4.1 human-judgment pool prep: the two comparisons that
 * actually test something (v4.1 vs its predecessor, v4.1 vs the
 * tone-stripped ablation), and nothing else - so adding gemini-3-1-pro-rag-v4-1
 * and gemini-3-1-pro-tonestrip to the pool cannot dilute annotator time into
 * combinations nobody asked to measure.
 *
 * The pair that is ACTUALLY POOLED today (bare Gemini 3.1 Pro vs retrieval
 * v3, the blind-preference comparison running since the 2026-08-20 pivot)
 * is listed first. It was missing from 2026-09-03 to 2026-09-07: the
 * whitelist named only v4.1 pairs while v4.1 was not yet in the pool, so
 * assignedPair returned null for every prompt and /api/annotations/next
 * told every annotator they were done while /api/annotator/summary still
 * counted prompts as remaining. A whitelist that names no pooled pair
 * silently empties the queue - see hasAllowedPair and the `pairable` flag
 * on QueuePrompt, which now keep the two routes in agreement, and
 * loadQueueInputs, which logs loudly when that happens.
 *
 * INVARIANT: at least one entry must name two arms that are BOTH in the
 * pool (CandidateModel.inPairingPool). Unit tests cannot see the pool, so
 * run `npx tsx --env-file=.env.local scripts/check-queue-servable.ts` after
 * changing this list or any inPairingPool flag; it exits 1 when the pool
 * holds pairs the whitelist refuses.
 *
 * DECISION DEFERRED to pool-switch time: once v4.1 and tonestrip are pooled
 * a prompt holding all four arms has THREE drawable pairs, so roughly a
 * third of episodes would go to bare-vs-v3 and prompts without a v4.1
 * output (34 of 96 at the 62/96 fill) would serve only bare-vs-v3. Keeping
 * the entry keeps those prompts servable; removing it concentrates every
 * episode on the v4.1 comparisons. Decide, edit here, re-run the check.
 */
export const ALLOWED_PAIRINGS: readonly (readonly [string, string])[] = [
  ["gemini-3-1-pro-rag-v3", "gemini-3-1-pro"],
  ["gemini-3-1-pro-rag-v4-1", "gemini-3-1-pro-rag-v3"],
  ["gemini-3-1-pro-rag-v4-1", "gemini-3-1-pro-tonestrip"],
  // 2026-09-23, Halim's call after the exam: v4.4 (the v4.2 prompt with
  // twelve community-sourced amendments plus the grammar block) enters the
  // blind round against the two arms the community has already judged, so
  // the first version-to-version human data reads directly off the chart.
  // Enabled by scripts/enable-v44-pool.ts once the arm's train outputs
  // exist; the v3-vs-bare entry stays so prompts without a v4.4 output
  // remain servable.
  ["gemini-3-1-pro-rag-v4-4", "gemini-3-1-pro"],
  ["gemini-3-1-pro-rag-v4-4", "gemini-3-1-pro-rag-v3"],
  // 2026-10-09, Halim's call ("I want the community to start testing v4.5"):
  // v4.5 enters against v4.4, which isolates exactly the fourteen amended
  // lines and the version-scoped rows, and against the bare model, the fixed
  // reference every arm is read against. Not against v3: a third v4.5 pair
  // would thin every pair's judgments for a comparison the other two already
  // bracket. Enabled by scripts/enable-v45-pool.ts after this deploys and
  // after V45_POOL_FLIP_AT (src/lib/arena/era.ts); v4.5 pairs are drawn only
  // on prompts where v4.5 has a train answer (the 2026-10-08 bank first).
  ["gemini-3-1-pro-rag-v4-5", "gemini-3-1-pro-rag-v4-4"],
  ["gemini-3-1-pro-rag-v4-5", "gemini-3-1-pro"],
  // 2026-12-11, Halim's call after the exam ("Yes, blind test in Annotate"):
  // version 4.5 on Gemini 4 Carbon enters against version 4.5 on Gemini 3.1
  // Pro. One pair only: same system, same questions, so the base model is
  // the single thing that moves. The frozen exam could not separate the two
  // (chrF 56.8 against 53.2, n=43); this pair is how speakers do. Enabled by
  // scripts/enable-gemini-4-pool.ts after this deploys and after
  // GEMINI_4_POOL_FLIP_AT (src/lib/arena/era.ts); drawn only on prompts
  // where the Carbon arm has a train answer.
  ["gemini-4-carbon-rag-v4-5", "gemini-3-1-pro-rag-v4-5"],
];

/** Whether the (unordered) slug pair is on the whitelist. */
function pairAllowed(slugA: string, slugB: string): boolean {
  return ALLOWED_PAIRINGS.some(
    ([x, y]) => (x === slugA && y === slugB) || (x === slugB && y === slugA),
  );
}

/**
 * Whether ANY whitelisted combination can be drawn from these slugs. Pure.
 * loadQueueInputs feeds this to computeQueueState as `pairable`, so the
 * queue never counts a prompt as remaining that assignedPair would refuse
 * to serve. With an empty whitelist every 2+ set is pairable (old scheme).
 */
export function hasAllowedPair(slugs: readonly string[]): boolean {
  if (slugs.length < 2) return false;
  if (ALLOWED_PAIRINGS.length === 0) return true;
  for (let i = 0; i < slugs.length; i++) {
    for (let j = i + 1; j < slugs.length; j++) {
      if (pairAllowed(slugs[i], slugs[j])) return true;
    }
  }
  return false;
}

/** All index pairs (i<j) over n outputs, in canonical order. */
function allPairs(n: number): [number, number][] {
  const pairs: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      pairs.push([i, j]);
    }
  }
  return pairs;
}

/**
 * FNV-1a 32-bit hash of a string, returned as an unsigned 32-bit integer.
 * Small, dependency-free, and stable across processes/runs - exactly what a
 * deterministic-but-well-mixed assignment index needs. Not a security hash,
 * just a spreader.
 */
function fnv1a32(str: string): number {
  let hash = 0x811c9dc5; // FNV offset basis
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    // hash = hash * 0x01000193 (FNV prime), via shifts so it stays a 32-bit int
    hash +=
      (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
  }
  return hash >>> 0; // unsigned
}

/**
 * The one model pair this annotator is assigned for this prompt, or null
 * when the prompt doesn't have enough outputs to form a pair.
 *
 * Deterministic: the same (annotatorId, promptId, nOutputs) always yields
 * the same pair, so re-deriving it (e.g. after a page refresh, or after
 * outputs are deleted/regenerated and nOutputs changes) is always safe and
 * never crashes - it just may pick a different pair than before.
 *
 * Which pair a given annotator lands on is chosen by hashing their id
 * together with the prompt id and reducing mod the pair count. Different
 * annotators hash to different indices for the same prompt, which is what
 * spreads C(n,2) coverage of a prompt across the whole team instead of
 * everyone doing the same comparison.
 *
 * Since the pivot, nOutputs is the count of PAIRING-ELIGIBLE outputs (pool
 * arms only when a pool is active) and the returned indices address that
 * filtered, deterministically ordered list.
 *
 * `slugs`, when given (same order/length as the pairable-outputs list this
 * annotator/prompt pair addresses), restricts the drawable pairs to
 * ALLOWED_PAIRINGS whenever that whitelist is non-empty - an empty
 * whitelist, or a missing `slugs` array, is the old behaviour (every
 * combination drawable). A prompt whose pairable outputs contain no
 * whitelisted combination returns null, same as "not enough outputs".
 */
export function assignedPair(
  annotatorId: string,
  promptId: string,
  nOutputs: number,
  slugs?: string[],
): [number, number] | null {
  if (nOutputs < 2) return null;
  let pairs = allPairs(nOutputs);
  if (ALLOWED_PAIRINGS.length > 0 && slugs) {
    pairs = pairs.filter(([i, j]) => pairAllowed(slugs[i], slugs[j]));
  }
  if (pairs.length === 0) return null;
  const index = fnv1a32(`${annotatorId}:${promptId}`) % pairs.length;
  return pairs[index];
}

/**
 * Whether /next shows the assigned pair's second output as A (swapped).
 * Deterministic per (annotator, prompt), from its own hash input (the ":ab"
 * suffix keeps it independent of the pair index), so position bias still
 * averages out across prompts while a reload with an unchanged pair shows
 * the same A and B. The episode draft is keyed on the A/B output ids
 * (src/components/annotation-interface.tsx); a per-request coin flip moved
 * that key on half of all reloads and the draft was not found.
 */
export function abSwap(annotatorId: string, promptId: string): boolean {
  return (fnv1a32(`${annotatorId}:${promptId}:ab`) & 1) === 1;
}

/**
 * Filter a prompt's outputs down to the pairing-eligible ones. Pure and
 * shared: /next and /summary both feed computeQueueState through this, so
 * the two routes cannot drift on WHICH outputs count toward a pair.
 *
 * poolActive=false (no pool arms registered) keeps the pre-pivot behaviour:
 * every output is pairable.
 */
export function pairingEligibleOutputs<T extends { inPool: boolean }>(
  outputs: T[],
  poolActive: boolean,
): T[] {
  return poolActive ? outputs.filter((o) => o.inPool) : outputs;
}

/** A prompt as seen by the queue: its public id and how many outputs it has. */
export interface QueuePrompt {
  /** Public promptId string (e.g. ig_orth_001), not the Prompt.id cuid. */
  promptId: string;
  /**
   * Number of PAIRING-ELIGIBLE model outputs (pool-filtered when the pool is
   * active), counted in the deterministic serving order.
   */
  outputCount: number;
  /**
   * Lane metadata (pivot). Optional: when absent the prompt is treated as a
   * plain pre-pivot queue entry (no lane ordering, no holdout exclusion).
   */
  /** Non-demo cold gold answers this prompt already has. */
  goldCount?: number;
  /** Long-form prompt (provenance carries "longform"): cold stays mandatory. */
  isLongForm?: boolean;
  /** Frozen-benchmark prompt: cold-only forever, never pairwise-served. */
  isHoldout?: boolean;
  /**
   * Whether the pairing-eligible outputs contain at least one ALLOWED_PAIRINGS
   * combination (hasAllowedPair over their slugs). Optional: absent means
   * "unknown, assume yes" (pre-pivot callers). `false` removes the prompt
   * from the queue exactly as assignedPair would, so remaining/total never
   * count a prompt /next cannot serve.
   */
  pairable?: boolean;
}

export type QueueLane = "both" | "strong_pair" | "cold_mandatory";

/**
 * Which lane a prompt belongs to.
 *   - "both": zero-gold - a single episode feeds the cold lane AND the
 *     strong-pair lane. Served first.
 *   - "cold_mandatory": long-form - post-editese bites hardest exactly where
 *     the corpus gap is, so cold-first stays mandatory regardless of coverage.
 *   - "strong_pair": everything else - coverage exists, comparison is the
 *     main event.
 */
export function laneFor(p: {
  goldCount?: number;
  isLongForm?: boolean;
}): QueueLane {
  if ((p.goldCount ?? 0) === 0) return "both";
  if (p.isLongForm) return "cold_mandatory";
  return "strong_pair";
}

/**
 * Whether the episode must ask for the annotator's own (cold, source-free)
 * answer BEFORE any model output is revealed.
 *
 *   - zero-gold or long-form -> always (the cold lane's mandate);
 *   - >= 2 gold answers -> never (the corpus already covers the prompt; the
 *     reclaimed minutes go to the edit step);
 *   - exactly 1 gold -> the per-bucket default the caller passes in
 *     (isGoldFirstBucket, unchanged from the pre-pivot scheme).
 *
 * Kept pure: bucket policy lives in src/lib/buckets.ts and is passed in as a
 * boolean so this module needs no bucket knowledge.
 */
export function goldFirstFor(
  p: { goldCount?: number; isLongForm?: boolean },
  bucketDefault: boolean,
): boolean {
  if (p.isLongForm) return true;
  const gold = p.goldCount;
  if (gold === undefined) return bucketDefault; // no lane metadata: old scheme
  if (gold === 0) return true;
  if (gold >= 2) return false;
  return bucketDefault;
}

/**
 * Deterministic lane-weighted ordering of the remaining queue:
 * zero-gold ("both") prompts first, then strong-pair and cold-mandatory
 * prompts interleaved 2:1. Relative order within each lane is preserved
 * (stable), so the ordering is a pure function of the input - no randomness,
 * and /next and /summary agree call after call.
 */
export function orderQueueByLane(prompts: QueuePrompt[]): QueuePrompt[] {
  const both: QueuePrompt[] = [];
  const strong: QueuePrompt[] = [];
  const cold: QueuePrompt[] = [];
  for (const p of prompts) {
    const lane = laneFor(p);
    if (lane === "both") both.push(p);
    else if (lane === "cold_mandatory") cold.push(p);
    else strong.push(p);
  }
  const interleaved: QueuePrompt[] = [];
  let s = 0;
  let c = 0;
  while (s < strong.length || c < cold.length) {
    // 2 strong-pair episodes, then 1 cold-mandatory episode: ~67% / ~33%,
    // inside the decided 60-70% / 30-40% split.
    if (s < strong.length) interleaved.push(strong[s++]);
    if (s < strong.length) interleaved.push(strong[s++]);
    if (c < cold.length) interleaved.push(cold[c++]);
  }
  return [...both, ...interleaved];
}

// ─── The editing ground (2026-08-26, tasks/editing-ground-spec.md) ──────────
//
// The Corrections lane serves one already-judged OUTPUT at a time for span-
// level correction. It is a separate surface (never interleaved into the
// pairwise queue - switching between "compare two answers" and "fix one
// answer" mid-flow is exactly the cognitive whiplash the lane ordering was
// built to avoid), but its STATE derives inside computeQueueState so
// /api/edits/next, /api/annotator/summary, and the all-caught-up screen can
// never drift - the same discipline that binds /next and /summary.

/** Sentinel PromptFlag.reason for "skip this prompt in the corrections lane".
 *  Own-verdicts-only servability means every lane prompt is already in the
 *  annotator's donePromptIds, so this flag can never eat a prompt out of the
 *  pairwise queue (the flag-based-skip tradeoff documented in the spec). */
export const EDIT_SKIP_REASON = "edit_skip";

export interface CorrectionInputs {
  /** promptId -> count of still-servable correction targets for THIS
   *  annotator (servability rules resolved by the loader), in verdict-age
   *  order - map insertion order IS the serving order. */
  editableByPromptId: ReadonlyMap<string, number>;
  /** Prompts this annotator edit-skipped (PromptFlag reason "edit_skip"). */
  editSkippedPromptIds: ReadonlySet<string>;
}

/** One side of a comparison, as the correction qualifier sees it. */
export interface CorrectionSideInput {
  modelOutputId: string;
  outputText: string;
  /** candidateModel.inPairingPool && !archived - resolved by the loader. */
  inPool: boolean;
  /** The failure tags this annotator gave THIS side. */
  failureTags: string[];
}

/** One of the annotator's own non-demo comparisons, decoupled from Prisma. */
export interface CorrectionComparisonInput {
  comparisonId: string;
  /** Public promptId string (e.g. ig_orth_001) - what PairwiseComparison stores. */
  promptId: string;
  winner: string;
  explanation: string;
  a: CorrectionSideInput;
  b: CorrectionSideInput;
}

export type CorrectionRole = "winner" | "tie" | "both_inadequate";

/** A servable correction target: an output plus the annotator's own verdict
 *  context, replayed so they apply a judgment they already made. */
export interface ServableTarget {
  promptId: string;
  modelOutputId: string;
  /** NFC - what the lane shows and what offsets address. */
  outputTextNfc: string;
  comparisonId: string;
  role: CorrectionRole;
  explanation: string;
  failureTags: string[];
}

/**
 * Which outputs qualify for the corrections lane, from the annotator's OWN
 * comparisons (in verdict-age order - order is preserved):
 *
 *   - winner a/b  -> the WINNING side only, role "winner". Pure losers are
 *     never served: the winner from the same comparison is the better target,
 *     and the loser's diagnosis already lives in its failure tags.
 *   - tie              -> both sides (A before B), role "tie".
 *   - both_inadequate  -> both sides (A before B), role "both_inadequate".
 *
 * An output is dropped when it is not a pool-arm output (editing dead weak-arm
 * text is wasted budget - the pivot's own reasoning) or when ANY non-demo edit
 * already exists for it (v1 optimizes breadth over depth). Deduplicated by
 * output across comparisons (old-scheme history could judge one output twice);
 * the oldest verdict wins, matching the serving order.
 */
export function qualifyCorrectionTargets(
  comparisons: CorrectionComparisonInput[],
  editedOutputIds: ReadonlySet<string>,
): ServableTarget[] {
  const out: ServableTarget[] = [];
  const seen = new Set<string>();
  for (const c of comparisons) {
    const candidates: { side: CorrectionSideInput; role: CorrectionRole }[] =
      [];
    if (c.winner === "a") candidates.push({ side: c.a, role: "winner" });
    else if (c.winner === "b") candidates.push({ side: c.b, role: "winner" });
    else if (c.winner === "tie") {
      candidates.push({ side: c.a, role: "tie" }, { side: c.b, role: "tie" });
    } else if (c.winner === "both_inadequate") {
      candidates.push(
        { side: c.a, role: "both_inadequate" },
        { side: c.b, role: "both_inadequate" },
      );
    }
    // any other winner value: nothing servable from this comparison
    for (const { side, role } of candidates) {
      if (!side.inPool) continue;
      if (editedOutputIds.has(side.modelOutputId)) continue;
      if (seen.has(side.modelOutputId)) continue;
      seen.add(side.modelOutputId);
      out.push({
        promptId: c.promptId,
        modelOutputId: side.modelOutputId,
        outputTextNfc: side.outputText.normalize("NFC"),
        comparisonId: c.comparisonId,
        role,
        explanation: c.explanation,
        failureTags: side.failureTags,
      });
    }
  }
  return out;
}

export interface QueueState {
  /** Prompts with >= 2 pairing-eligible outputs - assignable at all. */
  total: number;
  /** Of the eligible prompts, how many this annotator has any comparison for. */
  completed: number;
  /**
   * Eligible prompts this annotator has neither completed nor skipped. When
   * lane metadata is present the list is lane-ordered (zero-gold first, then
   * the 2:1 strong/cold interleave); otherwise it keeps input order. This is
   * exactly what /next walks to find the next task, and its length is exactly
   * what /summary reports as "Queue Remaining" - computing both from this one
   * function is what keeps the two routes from drifting apart.
   */
  remaining: QueuePrompt[];
  /**
   * Prompts with servable correction targets for this annotator, in the
   * CorrectionInputs order (verdict-age - oldest judgments first, refreshing
   * never shuffles). Empty when CorrectionInputs is not supplied, so existing
   * callers are untouched. Held-out prompts never appear (an edit there could
   * never be used anywhere), nor do edit-skipped prompts. Disjoint from
   * `remaining` by construction: own-verdict servability implies the prompt is
   * already in donePromptIds.
   */
  corrections: QueuePrompt[];
}

/**
 * Derive an annotator's queue state from the full prompt catalogue and their
 * history. A prompt is excluded from `remaining` once the annotator has
 * logged ANY non-demo comparison against it (covers history from the old
 * always-serve-first-2-pairs scheme, regardless of which pair was done) or
 * once they've skipped it - either way there is nothing left to serve them
 * for that prompt. Skipped prompts do not count toward `completed`: they
 * were never answered, just dismissed.
 *
 * Prompts flagged isHoldout are never eligible: the frozen bank is
 * cold-authored territory, not pairwise territory.
 */
export function computeQueueState(
  prompts: QueuePrompt[],
  donePromptIds: ReadonlySet<string>,
  skippedPromptIds: ReadonlySet<string>,
  correctionInputs?: CorrectionInputs,
): QueueState {
  const eligible = prompts.filter(
    (p) => p.outputCount >= 2 && !p.isHoldout && p.pairable !== false,
  );
  let completed = 0;
  const remaining: QueuePrompt[] = [];
  for (const prompt of eligible) {
    if (donePromptIds.has(prompt.promptId)) {
      completed++;
      continue;
    }
    if (skippedPromptIds.has(prompt.promptId)) continue;
    remaining.push(prompt);
  }
  const hasLaneMetadata = remaining.some((p) => p.goldCount !== undefined);

  // Corrections lane: walked in CorrectionInputs (verdict-age) order, NOT
  // catalogue order. Eligibility here is per-output (the loader already
  // resolved servability), so the pairwise >= 2-outputs rule does not apply -
  // a prompt with a single pool output is correctable even though it can
  // never be pairwise-served again.
  const corrections: QueuePrompt[] = [];
  if (correctionInputs) {
    const byId = new Map(prompts.map((p) => [p.promptId, p]));
    for (const [promptId, count] of correctionInputs.editableByPromptId) {
      if (count <= 0) continue;
      if (correctionInputs.editSkippedPromptIds.has(promptId)) continue;
      const prompt = byId.get(promptId);
      if (!prompt || prompt.isHoldout) continue;
      corrections.push(prompt);
    }
  }

  return {
    total: eligible.length,
    completed,
    remaining: hasLaneMetadata ? orderQueueByLane(remaining) : remaining,
    corrections,
  };
}
