import { generateText } from "ai";
import { resolveModel, type CandidateLike } from "@/lib/arena/providers";
import type { BaseAndSystem, PairCandidate } from "@/lib/arena/base-and-system";
import {
  knownHealth,
  noteProviderDown,
  noteProviderUp,
  providerRefusal,
  type ProviderRefusal,
} from "@/lib/arena/provider-refusal";

/**
 * Which base-and-system pair a page should open on RIGHT NOW.
 *
 * The registry's best pair is the answer whenever its provider account is in
 * order. When that account refuses (see provider-refusal.ts for the day it
 * did), the page opens on the next pair instead, says so in one line, and
 * goes back by itself once the account answers again.
 *
 * HOW IT KNOWS. One very small question is sent to the pair's base model: a
 * refusal comes back in well under a second, because the provider turns the
 * request away before any model runs. Only a refusal moves the page to
 * another pair. A slow answer, a timeout or any other error leaves the pair
 * in place: not knowing is never a reason to swap the best model for a
 * weaker one.
 *
 * The answer is remembered for a couple of minutes (provider-refusal.ts), so
 * moving between the two tabs does not ask again.
 */

/** A refusal arrives in a few hundred ms; a real answer is not waited for. */
export const PROBE_TIMEOUT_MS = 2_500;

export type ProbeResult =
  | { state: "up" }
  | { state: "down"; refusal: ProviderRefusal }
  /** Slow, or failed in some passing way: not known to be refusing. */
  | { state: "unknown" };

/** Ask one model one tiny question, to hear whether its account answers. */
export async function probeCandidate(
  candidate: CandidateLike,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<ProbeResult> {
  try {
    await generateText({
      // Inside the try: a missing key throws from resolveModel itself.
      model: resolveModel(candidate),
      prompt: "Reply with the one word: ok",
      maxOutputTokens: 16,
      // No retries: a refusal is the answer, not something to wait out.
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(timeoutMs),
    });
    return { state: "up" };
  } catch (e) {
    const refusal = providerRefusal(e);
    return refusal ? { state: "down", refusal } : { state: "unknown" };
  }
}

export interface WorkingPair<T extends PairCandidate> {
  /** The pair to open on. */
  pair: BaseAndSystem<T>;
  /** The registry's best pair. */
  preferred: BaseAndSystem<T>;
  /** True when `pair` stands in for a preferred pair that is refusing. */
  standIn: boolean;
}

export interface ResolveDeps {
  probe?: (candidate: CandidateLike) => Promise<ProbeResult>;
  now?: () => number;
}

/**
 * The first pair, best first, that is not refusing. Null only when the
 * registry holds no pair at all. When every pair is refusing, the best one is
 * returned and its own error is what the reader will see.
 */
export async function resolveWorkingPair<T extends PairCandidate & CandidateLike>(
  pairs: readonly BaseAndSystem<T>[],
  deps: ResolveDeps = {},
): Promise<WorkingPair<T> | null> {
  if (pairs.length === 0) return null;
  const probe = deps.probe ?? probeCandidate;
  const now = deps.now ?? Date.now;
  const preferred = pairs[0];
  const openOn = (pair: BaseAndSystem<T>): WorkingPair<T> => ({
    pair,
    preferred,
    standIn: pair !== preferred,
  });

  for (const pair of pairs) {
    const known = knownHealth(pair.base, now());
    if (known?.state === "up") return openOn(pair);
    if (known?.state === "down") continue;
    const result = await probe(pair.base);
    if (result.state === "down") {
      noteProviderDown(pair.base, result.refusal, now());
      console.warn(
        `pair-health: ${pair.base.slug} cannot answer (${result.refusal.kind}): ${result.refusal.detail}`,
      );
      continue;
    }
    // Answered, or simply not known to be refusing: use it, and do not ask
    // again for a couple of minutes.
    noteProviderUp(pair.base, now());
    return openOn(pair);
  }
  return openOn(preferred);
}
