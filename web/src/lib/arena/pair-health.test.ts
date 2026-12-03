import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const sdk = vi.hoisted(() => ({
  generateText: vi.fn(),
  resolveModel: vi.fn(),
}));
vi.mock("ai", () => ({ generateText: sdk.generateText }));
vi.mock("@/lib/arena/providers", () => ({ resolveModel: sdk.resolveModel }));

import {
  PROBE_TIMEOUT_MS,
  probeCandidate,
  resolveWorkingPair,
  type ProbeResult,
} from "./pair-health";
import {
  DOWN_FOR_MS,
  UP_FOR_MS,
  forgetProviderHealth,
  knownHealth,
  noteProviderDown,
} from "./provider-refusal";
import type { PairCandidate } from "./base-and-system";

type Row = PairCandidate & { apiEndpoint: string | null };
const cand = (slug: string, provider: string, baseModelId: string): Row => ({
  slug,
  name: slug,
  kind: "rag",
  versionLabel: null,
  ragEnabled: true,
  provider,
  baseModelId,
  apiEndpoint: null,
});
const pair = (name: string, provider: string, model: string) => ({
  base: cand(`${name}-base`, provider, model),
  system: cand(`${name}-system`, provider, model),
});
const GEMINI = pair("gemini", "google", "gemini-3.1-pro-preview");
const CLAUDE = pair("claude", "openrouter", "anthropic/claude-opus-5");
const GPT = pair("gpt", "openai", "gpt-4.1");
const PAIRS = [GEMINI, CLAUDE, GPT];

const REFUSAL = {
  kind: "credit" as const,
  detail: "Your prepayment credits are depleted.",
};
const REFUSED: ProbeResult = { state: "down", refusal: REFUSAL };

beforeEach(() => {
  forgetProviderHealth();
  sdk.generateText.mockReset();
  sdk.resolveModel.mockReset();
  sdk.resolveModel.mockReturnValue({ fake: "model" });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("probeCandidate", () => {
  it("is up when the model answers", async () => {
    sdk.generateText.mockResolvedValue({ text: "ok" });
    expect(await probeCandidate(GEMINI.base)).toEqual({ state: "up" });
  });

  it("asks a tiny question once, with no retries and a short deadline", async () => {
    sdk.generateText.mockResolvedValue({ text: "ok" });
    await probeCandidate(GEMINI.base);
    expect(sdk.resolveModel).toHaveBeenCalledWith(GEMINI.base);
    expect(sdk.generateText).toHaveBeenCalledTimes(1);
    const args = sdk.generateText.mock.calls[0][0];
    expect(args.maxRetries).toBe(0);
    expect(args.maxOutputTokens).toBeLessThanOrEqual(32);
    expect(args.abortSignal).toBeInstanceOf(AbortSignal);
    expect(PROBE_TIMEOUT_MS).toBeLessThanOrEqual(3_000);
  });

  it("is down when the provider refuses", async () => {
    sdk.generateText.mockRejectedValue(
      Object.assign(new Error("Your prepayment credits are depleted."), {
        statusCode: 429,
      }),
    );
    const result = await probeCandidate(GEMINI.base);
    expect(result.state).toBe("down");
    expect(result.state === "down" && result.refusal.kind).toBe("credit");
  });

  it("is down when the key is missing, which throws before any request", async () => {
    sdk.resolveModel.mockImplementation(() => {
      throw new Error("No API key for OpenRouter host https://openrouter.ai/api/v1.");
    });
    const result = await probeCandidate(CLAUDE.base);
    expect(result.state).toBe("down");
    expect(sdk.generateText).not.toHaveBeenCalled();
  });

  it("is unknown, never down, for a timeout or any passing error", async () => {
    sdk.generateText.mockRejectedValueOnce(
      Object.assign(new Error("The operation was aborted due to timeout"), {
        name: "TimeoutError",
      }),
    );
    expect(await probeCandidate(GEMINI.base)).toEqual({ state: "unknown" });
    sdk.generateText.mockRejectedValueOnce(
      Object.assign(new Error("Internal Server Error"), { statusCode: 500 }),
    );
    expect(await probeCandidate(GEMINI.base)).toEqual({ state: "unknown" });
  });
});

describe("resolveWorkingPair", () => {
  const now = () => 10_000;

  it("is null when the registry has no pair", async () => {
    expect(await resolveWorkingPair([], { now })).toBeNull();
  });

  it("opens on the best pair when it answers, and asks nobody else", async () => {
    const probe = vi.fn(async (): Promise<ProbeResult> => ({ state: "up" }));
    const working = await resolveWorkingPair(PAIRS, { probe, now });
    expect(working?.pair).toBe(GEMINI);
    expect(working?.preferred).toBe(GEMINI);
    expect(working?.standIn).toBe(false);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledWith(GEMINI.base);
  });

  it("opens on the next pair when the best one's account refuses", async () => {
    const probe = vi.fn(async (c: unknown): Promise<ProbeResult> =>
      (c as Row).slug === "gemini-base" ? REFUSED : { state: "up" },
    );
    const working = await resolveWorkingPair(PAIRS, { probe, now });
    expect(working?.pair).toBe(CLAUDE);
    expect(working?.preferred).toBe(GEMINI);
    expect(working?.standIn).toBe(true);
    expect(probe.mock.calls.map((c) => (c[0] as Row).slug)).toEqual([
      "gemini-base",
      "claude-base",
    ]);
  });

  it("keeps the best pair when its health is merely unknown", async () => {
    const probe = vi.fn(async (): Promise<ProbeResult> => ({ state: "unknown" }));
    const working = await resolveWorkingPair(PAIRS, { probe, now });
    expect(working?.pair).toBe(GEMINI);
    expect(working?.standIn).toBe(false);
  });

  it("skips two refusing pairs to reach the third", async () => {
    const probe = vi.fn(async (c: unknown): Promise<ProbeResult> =>
      (c as Row).slug === "gpt-base" ? { state: "up" } : REFUSED,
    );
    const working = await resolveWorkingPair(PAIRS, { probe, now });
    expect(working?.pair).toBe(GPT);
    expect(working?.standIn).toBe(true);
  });

  it("shows the best pair when every pair is refusing", async () => {
    const probe = vi.fn(async (): Promise<ProbeResult> => REFUSED);
    const working = await resolveWorkingPair(PAIRS, { probe, now });
    expect(working?.pair).toBe(GEMINI);
    expect(working?.standIn).toBe(false);
    expect(probe).toHaveBeenCalledTimes(3);
  });

  it("does not ask again while it remembers the answer", async () => {
    const probe = vi.fn(async (c: unknown): Promise<ProbeResult> =>
      (c as Row).slug === "gemini-base" ? REFUSED : { state: "up" },
    );
    await resolveWorkingPair(PAIRS, { probe, now });
    expect(probe).toHaveBeenCalledTimes(2);
    const again = await resolveWorkingPair(PAIRS, { probe, now: () => 10_000 + 30_000 });
    expect(again?.pair).toBe(CLAUDE);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("asks the best pair again once the refusal is forgotten, and returns to it", async () => {
    let geminiRefuses = true;
    const probe = vi.fn(async (c: unknown): Promise<ProbeResult> =>
      (c as Row).slug === "gemini-base" && geminiRefuses ? REFUSED : { state: "up" },
    );
    expect((await resolveWorkingPair(PAIRS, { probe, now }))?.pair).toBe(CLAUDE);
    // A person adds credit. Within the memory window nothing changes...
    geminiRefuses = false;
    const soon = () => 10_000 + UP_FOR_MS - 1;
    expect((await resolveWorkingPair(PAIRS, { probe, now: soon }))?.pair).toBe(CLAUDE);
    // ...and once the refusal is forgotten the page is back on the best pair.
    const later = () => 10_000 + DOWN_FOR_MS;
    const back = await resolveWorkingPair(PAIRS, { probe, now: later });
    expect(back?.pair).toBe(GEMINI);
    expect(back?.standIn).toBe(false);
  });

  it("uses a refusal a real request already ran into, without asking", async () => {
    noteProviderDown(GEMINI.base, REFUSAL, 9_000);
    const probe = vi.fn(async (): Promise<ProbeResult> => ({ state: "up" }));
    const working = await resolveWorkingPair(PAIRS, { probe, now });
    expect(working?.pair).toBe(CLAUDE);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledWith(CLAUDE.base);
  });

  it("writes down what it found", async () => {
    const probe = vi.fn(async (c: unknown): Promise<ProbeResult> =>
      (c as Row).slug === "gemini-base" ? REFUSED : { state: "unknown" },
    );
    await resolveWorkingPair(PAIRS, { probe, now });
    expect(knownHealth(GEMINI.base, 10_001)?.state).toBe("down");
    expect(knownHealth(CLAUDE.base, 10_001)?.state).toBe("up");
    expect(knownHealth(GPT.base, 10_001)).toBeNull();
  });
});

// ─── who may ask ────────────────────────────────────────────────────────────

describe("a model is only ever asked on behalf of an account that may ask", () => {
  // The probe is a (very small) paid model call. Two kinds of file make it.
  // PAGES: the route guard (paid-model-routes.test.ts) follows API routes
  // only, so the pages that probe are pinned here: exactly these two, and
  // each stops a visitor who is not a researcher before it renders anything
  // (page-gate.test.ts calls both signed out, as an annotator, as a learner).
  // API ROUTES: the two learner chat routes (2026-12-03), which pick the
  // model that answers a learner. Any signed-in account may use them, as it
  // may use the tutor; paid-model-routes.test.ts calls both signed out, and
  // the last test here pins that the session check comes before the probe.
  const SRC = join(process.cwd(), "src");
  const walk = (dir: string, out: string[] = []): string[] => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full, out);
      else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
    }
    return out.sort();
  };
  const everyCaller = walk(SRC).filter(
    (f) =>
      !f.endsWith(join("lib", "arena", "pair-health.ts")) &&
      /\b(resolveWorkingPair|probeCandidate)\(/.test(readFileSync(f, "utf8")),
  );
  const isRoute = (f: string) => f.startsWith(join(SRC, "app", "api"));
  const callers = everyCaller.filter((f) => !isRoute(f));
  const routes = everyCaller.filter(isRoute);

  it("only the two Chat and translate pages probe", () => {
    expect(callers.map((f) => f.slice(SRC.length))).toEqual([
      "/app/(app)/admin/chat/page.tsx",
      "/app/(app)/admin/chat/translate/page.tsx",
    ]);
  });

  it("each of them checks the visitor first, and probes only below that check", () => {
    for (const file of callers) {
      const src = readFileSync(file, "utf8");
      const page = /export default async function \w+\(\) \{\n([^\n]*)\n/.exec(src);
      expect(page?.[1].trim(), file).toBe("await requireResearcherPage();");
      // The probe lives in a child component, which React renders only once
      // the page function has returned, so never for a refused visitor.
      const exported = src.slice(src.indexOf("export default async function"));
      expect(exported, file).not.toMatch(/resolveWorkingPair|probeCandidate/);
    }
  });

  it("only the two learner chat routes probe, and only after the session check", () => {
    expect(routes.map((f) => f.slice(SRC.length))).toEqual([
      "/app/api/learner/chat/route.ts",
      "/app/api/learner/english/route.ts",
    ]);
    for (const file of routes) {
      const src = readFileSync(file, "utf8");
      const body = src.slice(src.indexOf("export async function POST"));
      const gate = body.indexOf("if (gate.error) return gate.error;");
      expect(body.indexOf("await requireChatUser()"), file).toBeGreaterThan(-1);
      expect(gate, file).toBeGreaterThan(-1);
      expect(body.indexOf("resolveWorkingPair("), file).toBeGreaterThan(gate);
    }
  });
});
