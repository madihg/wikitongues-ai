import {
  underlyingModelKey,
  type BaseAndSystem,
  type PairCandidate,
} from "@/lib/arena/base-and-system";

/**
 * A provider that WILL NOT answer, as opposed to one that failed once.
 *
 * THE INCIDENT THIS EXISTS FOR (production, 2026-11-29)
 * ----------------------------------------------------
 * The day before the Igala Wikimedia community was to show the model to the
 * Wikimedia Foundation, every Gemini call came back "Your prepayment credits
 * are depleted", and every OpenAI call failed too. Claude Opus 5, behind a
 * third account, still answered. A page fixed on the best-measured pair
 * (Gemini 3.1 Pro) would have shown two red columns in the meeting.
 *
 * Two kinds of failure look the same in a catch block and need opposite
 * handling:
 *
 *  - A PASSING failure (a timeout, a 500, a dropped socket, a busy minute).
 *    The same model will answer if asked again. Retry it; never swap models.
 *  - A REFUSAL (no credit, no valid key, a model the account cannot use).
 *    Asking again gets the same answer until a person fixes the account.
 *    The only way to serve the reader is another model.
 *
 * This module tells them apart from what the provider said, and remembers a
 * refusal for a few minutes so the next request does not ask a dead account
 * first. It decides nothing about which model is "best": the pairs arrive
 * already ranked (base-and-system.ts).
 *
 * Pure and dependency-free on purpose: the chat route imports it, and nothing
 * here may pull a provider SDK into a test.
 */

export type RefusalKind =
  /** The account has no credit or quota left. */
  | "credit"
  /** The key is missing, wrong or not allowed. */
  | "key"
  /** The account cannot use this model (retired, not enabled). */
  | "model";

export interface ProviderRefusal {
  kind: RefusalKind;
  /** What the provider said, shortened: for the server log, never the page. */
  detail: string;
}

/** Every status code and every sentence an error carries, causes included. */
function errorFacts(error: unknown): { statuses: number[]; text: string } {
  const statuses: number[] = [];
  const parts: string[] = [];
  const seen = new Set<unknown>();
  const visit = (e: unknown, depth: number): void => {
    if (e === null || e === undefined || depth > 5) return;
    if (typeof e === "string") {
      parts.push(e);
      return;
    }
    if (typeof e !== "object" || seen.has(e)) return;
    seen.add(e);
    const o = e as Record<string, unknown>;
    for (const key of ["statusCode", "status"]) {
      const v = o[key];
      if (typeof v === "number" && Number.isFinite(v)) statuses.push(v);
    }
    for (const key of ["message", "responseBody", "code", "type", "status"]) {
      const v = o[key];
      if (typeof v === "string") parts.push(v);
    }
    // The AI SDK wraps: a RetryError holds lastError and errors, an
    // APICallError holds the parsed body under data, anything may hold cause.
    visit(o.lastError, depth + 1);
    visit(o.cause, depth + 1);
    visit(o.data, depth + 1);
    visit(o.error, depth + 1);
    if (Array.isArray(o.errors)) for (const x of o.errors) visit(x, depth + 1);
  };
  visit(error, 0);
  return { statuses, text: parts.join("\n") };
}

/**
 * What providers say when the account is out of money or quota. Google:
 * "Your prepayment credits are depleted ... manage your project and billing".
 * OpenAI: "You exceeded your current quota, please check your plan and
 * billing details" (code insufficient_quota). OpenRouter: 402 "Insufficient
 * credits" or "This request requires more credits". Anthropic: "Your credit
 * balance is too low".
 */
const CREDIT_WORDS =
  /prepayment credits|credits? (?:are|is|have been|has been) (?:depleted|exhausted|used up)|insufficient[ _](?:credits?|quota|funds|balance)|exceeded your current quota|out of credits?|requires more credits|credit balance|payment required|\bbilling\b/i;

/** What they say when the key itself is the problem. */
const KEY_WORDS =
  /api key (?:not valid|is not valid|is invalid|invalid|expired|is missing|not found|was reported|has been reported)|invalid api key|incorrect api key|no api key|invalid_api_key|no auth credentials|\bunauthorized\b|\bunauthenticated\b|authentication[ _]error|permission[ _]denied/i;

/** What they say when the account may not use the model that was named. */
const MODEL_WORDS =
  /model\b[^.\n]{0,80}\b(?:not found|does not exist|is not supported|not supported|no longer available|has been (?:deprecated|retired|removed)|not available)|no endpoints found|model_not_found/i;

/**
 * A provider turning away THIS TEXT (a moderation or safety filter) is about
 * the passage, not the account: the next passage will be answered. It must
 * never be mistaken for a refusal, or one flagged sentence would take the
 * model away from every other cell for minutes.
 */
const ABOUT_THE_CONTENT =
  /moderation|flagged|content[ _]policy|content[ _]filter|\bsafety\b|\bblocked\b/i;

/**
 * The refusal an error is, or null when it is a passing failure (or not a
 * provider error at all). Deliberately narrow: an unrecognised error is
 * treated as passing, so the worst a miss can do is show one error where a
 * fallback would have helped. A false "refusal" would silently swap the best
 * model for a weaker one, which is the worse mistake.
 *
 * 401 and 402 mean what they say on every provider. 403 does not (it is also
 * what a moderation filter answers), so a 403 is judged by its words alone.
 */
export function providerRefusal(error: unknown): ProviderRefusal | null {
  const { statuses, text } = errorFacts(error);
  if (ABOUT_THE_CONTENT.test(text)) return null;
  const detail = text.replace(/\s+/g, " ").trim().slice(0, 240);
  if (CREDIT_WORDS.test(text) || statuses.includes(402)) {
    return { kind: "credit", detail };
  }
  if (KEY_WORDS.test(text) || statuses.includes(401)) {
    return { kind: "key", detail };
  }
  if (MODEL_WORDS.test(text)) return { kind: "model", detail };
  return null;
}

// ─── what is remembered ─────────────────────────────────────────────────────

/** How long an answer (or a probe that was not refused) counts as "up". */
export const UP_FOR_MS = 2 * 60_000;
/**
 * How long a refusal is remembered. Short, because the cure is a person
 * adding credit: the page should return to the best model within minutes of
 * that, with no deploy.
 */
export const DOWN_FOR_MS = 3 * 60_000;

export interface HealthNote {
  state: "up" | "down";
  /** Epoch ms after which the note says nothing. */
  until: number;
  refusal: ProviderRefusal | null;
}

/**
 * One note per underlying model. In memory, per server instance: a note is a
 * shortcut, not a record. An instance that has no note simply asks.
 */
const notes = new Map<string, HealthNote>();

type ModelRef = { provider: string; baseModelId: string };

export function noteProviderDown(
  model: ModelRef,
  refusal: ProviderRefusal,
  now: number = Date.now(),
): void {
  notes.set(underlyingModelKey(model), {
    state: "down",
    until: now + DOWN_FOR_MS,
    refusal,
  });
}

export function noteProviderUp(model: ModelRef, now: number = Date.now()): void {
  notes.set(underlyingModelKey(model), {
    state: "up",
    until: now + UP_FOR_MS,
    refusal: null,
  });
}

/** What is known about a model right now, or null when nothing fresh is. */
export function knownHealth(
  model: ModelRef,
  now: number = Date.now(),
): HealthNote | null {
  const note = notes.get(underlyingModelKey(model));
  return note && note.until > now ? note : null;
}

/** Tests only: start from knowing nothing. */
export function forgetProviderHealth(): void {
  notes.clear();
}

/**
 * The pairs to try for one request, in order: the pair the page asked for
 * first (so one run stays on one model), then the others best first. A pair
 * known to be refusing goes to the back, not out: if every pair is refusing,
 * the request still tries them, and the last error is what the reader sees.
 */
export function pairsInTryOrder<T extends PairCandidate>(
  pairs: readonly BaseAndSystem<T>[],
  requestedSystemSlug: string | null,
  now: number = Date.now(),
): BaseAndSystem<T>[] {
  const asked = requestedSystemSlug
    ? pairs.find((p) => p.system.slug === requestedSystemSlug)
    : undefined;
  const ordered = asked ? [asked, ...pairs.filter((p) => p !== asked)] : [...pairs];
  const refusing = (p: BaseAndSystem<T>) =>
    knownHealth(p.base, now)?.state === "down";
  return [
    ...ordered.filter((p) => !refusing(p)),
    ...ordered.filter((p) => refusing(p)),
  ];
}
