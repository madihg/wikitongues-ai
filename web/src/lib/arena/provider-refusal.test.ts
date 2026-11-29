import { beforeEach, describe, expect, it } from "vitest";
import {
  DOWN_FOR_MS,
  UP_FOR_MS,
  forgetProviderHealth,
  knownHealth,
  noteProviderDown,
  noteProviderUp,
  pairsInTryOrder,
  providerRefusal,
} from "./provider-refusal";
import type { BaseAndSystem, PairCandidate } from "./base-and-system";

/** An error shaped like the AI SDK's APICallError. */
const apiError = (statusCode: number, message: string, body = "") =>
  Object.assign(new Error(message), {
    name: "AI_APICallError",
    statusCode,
    responseBody: body,
    isRetryable: statusCode === 429 || statusCode >= 500,
  });

/** An error shaped like the AI SDK's RetryError around a last error. */
const retryError = (last: unknown) =>
  Object.assign(new Error("Failed after 3 attempts. Last error: (see lastError)"), {
    name: "AI_RetryError",
    reason: "maxRetriesExceeded",
    lastError: last,
    errors: [last, last, last],
  });

describe("providerRefusal: what counts as a refusal", () => {
  it("Google's own words on 2026-11-29", () => {
    const e = apiError(
      429,
      "Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and billing. Learn more at https://ai.google.dev/gemini-api/docs/billing#prepay.",
    );
    expect(providerRefusal(e)?.kind).toBe("credit");
  });

  it("the same refusal after the SDK has retried it three times", () => {
    const e = retryError(
      apiError(429, "Your prepayment credits are depleted. Please go to AI Studio."),
    );
    expect(providerRefusal(e)?.kind).toBe("credit");
  });

  it("OpenAI out of quota, said in the message or only in the body", () => {
    expect(
      providerRefusal(
        apiError(
          429,
          "You exceeded your current quota, please check your plan and billing details.",
        ),
      )?.kind,
    ).toBe("credit");
    expect(
      providerRefusal(
        apiError(429, "Too Many Requests", '{"error":{"code":"insufficient_quota"}}'),
      )?.kind,
    ).toBe("credit");
  });

  it("OpenAI's stream error, which is a plain object and not an Error", () => {
    expect(
      providerRefusal({
        type: "error",
        code: "insufficient_quota",
        message: "You exceeded your current quota.",
      })?.kind,
    ).toBe("credit");
    // And wrapped the way providers.ts now wraps it.
    expect(
      providerRefusal(
        new Error("You exceeded your current quota.", {
          cause: { type: "error", code: "insufficient_quota" },
        }),
      )?.kind,
    ).toBe("credit");
  });

  it("OpenRouter and Anthropic out of credit", () => {
    expect(providerRefusal(apiError(402, "Insufficient credits"))?.kind).toBe("credit");
    expect(providerRefusal(apiError(402, "Payment Required"))?.kind).toBe("credit");
    expect(
      providerRefusal(
        apiError(400, "Your credit balance is too low to access the Anthropic API."),
      )?.kind,
    ).toBe("credit");
  });

  it("a missing, wrong or forbidden key", () => {
    expect(providerRefusal(apiError(401, "Incorrect API key provided: sk-...."))?.kind).toBe(
      "key",
    );
    expect(providerRefusal(apiError(401, "No auth credentials found"))?.kind).toBe("key");
    expect(
      providerRefusal(apiError(400, "API key not valid. Please pass a valid API key."))
        ?.kind,
    ).toBe("key");
    expect(
      providerRefusal(apiError(403, "PERMISSION_DENIED: Permission denied on resource."))
        ?.kind,
    ).toBe("key");
    expect(
      providerRefusal(
        apiError(403, "Your API key was reported as leaked. Please use another API key."),
      )?.kind,
    ).toBe("key");
    // Thrown by providers.ts before any request is made.
    expect(
      providerRefusal(
        new Error("No API key for OpenRouter host https://openrouter.ai/api/v1."),
      )?.kind,
    ).toBe("key");
    expect(
      providerRefusal(new Error("Google Generative AI API key is missing."))?.kind,
    ).toBe("key");
  });

  it("a model the account cannot use", () => {
    expect(
      providerRefusal(
        apiError(404, "The model `some-model` does not exist or you do not have access to it."),
      )?.kind,
    ).toBe("model");
    expect(
      providerRefusal(apiError(404, "No endpoints found for some/model."))?.kind,
    ).toBe("model");
  });

  it("keeps what the provider said, shortened, for the log", () => {
    const refusal = providerRefusal(apiError(402, `Insufficient credits. ${"x".repeat(900)}`));
    expect(refusal?.detail.startsWith("Insufficient credits.")).toBe(true);
    expect(refusal?.detail.length).toBeLessThanOrEqual(240);
  });
});

describe("providerRefusal: what is only a passing failure", () => {
  it("timeouts, server errors, dropped connections, a busy minute", () => {
    const abort = Object.assign(new Error("The operation was aborted due to timeout"), {
      name: "TimeoutError",
    });
    for (const e of [
      abort,
      apiError(500, "Internal Server Error"),
      apiError(503, "The model is overloaded. Please try again later."),
      apiError(429, "Rate limit reached for requests. Please try again in 2s."),
      apiError(400, "Request contains an invalid argument."),
      new TypeError("fetch failed"),
      new Error("The registered system is not one this page can serve."),
      retryError(apiError(503, "Service Unavailable")),
    ]) {
      expect(providerRefusal(e), (e as Error).message).toBeNull();
    }
  });

  it("a filter turning away one passage, which says nothing about the account", () => {
    for (const e of [
      apiError(403, "Your chosen model requires moderation and your input was flagged."),
      apiError(400, "The response was blocked by a safety setting."),
      apiError(403, "Forbidden"),
      apiError(400, "Request violates the content policy.", '{"error":{"code":"content_filter"}}'),
    ]) {
      expect(providerRefusal(e), (e as Error).message).toBeNull();
    }
  });

  it("anything that is not an error at all", () => {
    for (const e of [null, undefined, 42, "", {}, []]) {
      expect(providerRefusal(e)).toBeNull();
    }
  });

  it("does not loop on an error that contains itself", () => {
    const e: Record<string, unknown> = { message: "Service Unavailable" };
    e.cause = e;
    expect(() => providerRefusal(e)).not.toThrow();
    expect(providerRefusal(e)).toBeNull();
  });
});

const model = (provider: string, baseModelId: string) => ({ provider, baseModelId });
const GEMINI = model("google", "gemini-3.1-pro-preview");
const CLAUDE = model("openrouter", "anthropic/claude-opus-5");
const CREDIT = { kind: "credit" as const, detail: "no credit" };

describe("what is remembered about a provider", () => {
  beforeEach(() => forgetProviderHealth());

  it("knows nothing to begin with", () => {
    expect(knownHealth(GEMINI, 1_000)).toBeNull();
  });

  it("remembers a refusal for a few minutes, then asks again", () => {
    noteProviderDown(GEMINI, CREDIT, 1_000);
    expect(knownHealth(GEMINI, 1_001)?.state).toBe("down");
    expect(knownHealth(GEMINI, 1_001)?.refusal).toEqual(CREDIT);
    expect(knownHealth(GEMINI, 1_000 + DOWN_FOR_MS - 1)?.state).toBe("down");
    expect(knownHealth(GEMINI, 1_000 + DOWN_FOR_MS)).toBeNull();
  });

  it("remembers an answer for a shorter while", () => {
    noteProviderUp(GEMINI, 1_000);
    expect(knownHealth(GEMINI, 1_000 + UP_FOR_MS - 1)?.state).toBe("up");
    expect(knownHealth(GEMINI, 1_000 + UP_FOR_MS)).toBeNull();
  });

  it("the newest note wins", () => {
    noteProviderDown(GEMINI, CREDIT, 1_000);
    noteProviderUp(GEMINI, 2_000);
    expect(knownHealth(GEMINI, 2_001)?.state).toBe("up");
  });

  it("keeps models apart, even on one provider", () => {
    noteProviderDown(GEMINI, CREDIT, 1_000);
    expect(knownHealth(CLAUDE, 1_001)).toBeNull();
    expect(knownHealth(model("google", "gemini-2.5-flash"), 1_001)).toBeNull();
  });

  it("returns to the best model within minutes of the account being fixed", () => {
    expect(DOWN_FOR_MS).toBeLessThanOrEqual(5 * 60_000);
  });
});

const cand = (slug: string, m: { provider: string; baseModelId: string }): PairCandidate => ({
  slug,
  name: slug,
  kind: "rag",
  versionLabel: null,
  ragEnabled: true,
  ...m,
});
const pair = (name: string, m: { provider: string; baseModelId: string }) =>
  ({
    base: cand(`${name}-base`, m),
    system: cand(`${name}-system`, m),
  }) satisfies BaseAndSystem<PairCandidate>;

const PAIRS = [
  pair("gemini", GEMINI),
  pair("claude", CLAUDE),
  pair("gpt", model("openai", "gpt-4.1")),
];
const order = (asked: string | null, now = 1_001) =>
  pairsInTryOrder(PAIRS, asked, now).map((p) => p.system.slug);

describe("pairsInTryOrder", () => {
  beforeEach(() => forgetProviderHealth());

  it("is best first when the page names no pair", () => {
    expect(order(null)).toEqual(["gemini-system", "claude-system", "gpt-system"]);
  });

  it("puts the pair the page is showing first, then the rest best first", () => {
    expect(order("claude-system")).toEqual([
      "claude-system",
      "gemini-system",
      "gpt-system",
    ]);
  });

  it("ignores a pair name it does not know", () => {
    expect(order("someone-else")).toEqual([
      "gemini-system",
      "claude-system",
      "gpt-system",
    ]);
  });

  it("sends a pair known to be refusing to the back, not out", () => {
    noteProviderDown(GEMINI, CREDIT, 1_000);
    expect(order(null)).toEqual(["claude-system", "gpt-system", "gemini-system"]);
    // Even when the page asked for it by name.
    expect(order("gemini-system")).toEqual([
      "claude-system",
      "gpt-system",
      "gemini-system",
    ]);
  });

  it("still tries every pair when all are refusing", () => {
    for (const p of PAIRS) noteProviderDown(p.base, CREDIT, 1_000);
    expect(order(null)).toEqual(["gemini-system", "claude-system", "gpt-system"]);
  });

  it("goes back to best first once the refusal is forgotten", () => {
    noteProviderDown(GEMINI, CREDIT, 1_000);
    expect(order(null, 1_000 + DOWN_FOR_MS)).toEqual([
      "gemini-system",
      "claude-system",
      "gpt-system",
    ]);
  });
});
