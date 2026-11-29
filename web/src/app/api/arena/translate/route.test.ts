import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextResponse } from "next/server";
import { readFileSync } from "node:fs";

/**
 * THE TRANSLATE ROUTE, RUN FOR REAL.
 *
 * The real POST handler, the real question wording, the real v4-family turn
 * assembly and the real repair round. Only the edges are faked: the database,
 * the session, the retrieval lookups and the provider call.
 *
 * Model answers in this file are the fixture strings the chat route's tests
 * already use, or plain placeholders. No new Igala text is added here: the
 * repository is public and the benchmark is not.
 */

const {
  mockPrisma,
  mockRequireResearcher,
  mockGenerate,
  mockBuildRetrievalV4,
  mockBuildGrammarBlock,
  turnBudgetMs,
} = vi.hoisted(() => ({
  mockPrisma: {
    candidateModel: { findMany: vi.fn() },
  },
  mockRequireResearcher: vi.fn(),
  mockGenerate: vi.fn(),
  mockBuildRetrievalV4: vi.fn(),
  mockBuildGrammarBlock: vi.fn(),
  turnBudgetMs: { value: 112_000 },
}));

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/api-auth", () => ({ requireResearcher: mockRequireResearcher }));
vi.mock("@/lib/arena/providers", () => ({ generateForCandidate: mockGenerate }));
vi.mock("@/lib/arena/retrieval-v4", () => ({
  buildRetrievalV4: mockBuildRetrievalV4,
}));
vi.mock("@/lib/arena/grammar-block", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/arena/grammar-block")>()),
  buildGrammarBlock: mockBuildGrammarBlock,
}));
vi.mock("@/lib/arena/turn-budget", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/arena/turn-budget")>();
  return {
    ...actual,
    turnDeadlineFrom: (startedAtMs: number) => startedAtMs + turnBudgetMs.value,
  };
});

import { POST, maxDuration } from "./route";
import { forgetProviderHealth } from "@/lib/arena/provider-refusal";
import { igalaSystemV45 } from "@/lib/generation-prompt-v4-5";
import { IGALA_SYSTEM_V4_1 } from "@/lib/generation-prompt-v4-1";
import { REPAIR_VIOLATION_LABELS } from "@/lib/arena/repair-round";
import { MAX_PASSAGE_CHARS } from "@/lib/arena/translate-request";

// ─── fixtures ───────────────────────────────────────────────────────────────

const row = (over: Record<string, unknown>) => ({
  id: `id-${over.slug as string}`,
  name: `Name of ${over.slug as string}`,
  kind: "rag",
  provider: "google",
  baseModelId: "gemini-x",
  versionLabel: null,
  ragEnabled: true,
  inPairingPool: false,
  archived: false,
  language: "igala",
  apiEndpoint: null,
  decodingParams: { maxTokens: 4096 },
  ...over,
});

const GEMINI_BASE = row({ slug: "gem-base", kind: "baseline", ragEnabled: false });
const GEMINI_SYSTEM = row({ slug: "gem-v45", versionLabel: "rag-v4-5" });
const GEMINI_OLD = row({ slug: "gem-v44", versionLabel: "rag-v4-4" });
const CLAUDE_BASE = row({
  slug: "cl-base",
  kind: "baseline",
  ragEnabled: false,
  provider: "openrouter",
  baseModelId: "anthropic/claude-x",
});
const CLAUDE_SYSTEM = row({
  slug: "cl-v41",
  versionLabel: "rag-v4-1",
  provider: "openrouter",
  baseModelId: "anthropic/claude-x",
});
/** A third pair whose version is measured WITHOUT the rewrite step. */
const GPT_BASE = row({
  slug: "gpt-base",
  kind: "baseline",
  ragEnabled: false,
  provider: "openai",
  baseModelId: "gpt-x",
});
const GPT_SYSTEM = row({
  slug: "gpt-v4",
  versionLabel: "rag-v4",
  provider: "openai",
  baseModelId: "gpt-x",
});
const REGISTRY = [
  GEMINI_BASE,
  GEMINI_SYSTEM,
  GEMINI_OLD,
  CLAUDE_BASE,
  CLAUDE_SYSTEM,
  GPT_BASE,
  GPT_SYSTEM,
];

/** A dictionary line whose right-hand side carries one tone accent. */
const TONED_FORM = "qxáv";
const V4 = {
  dictionaryBlock: `DICTIONARY\nriver = ${TONED_FORM}`,
  parallelBlock: "PARALLEL\nenglish line = other line",
  correctionsBlock: "CORRECTIONS\nnot that one",
  exampleTurns: [
    { id: "g1", question: "Translate 'q1' into Igala.", answer: "a1" },
    { id: "g2", question: "Translate 'q2' into Igala.", answer: "a2" },
  ],
  contextIds: ["lex:1", "lex:2", "pp:3", "edit:4", "gold:g1", "gold:g2"],
  leakReport: { pass: true, hitCount: 0, hits: [] },
};
const GRAMMAR = {
  grammarBlock: "GRAMMAR\nrule one",
  grammarIds: ["gr1", "gr2", "gr3"],
  leakReport: { pass: true, hitCount: 0, hits: [] },
};

const PASSAGE = "The river is wide. It is slow.";
/** Fixture answers already used by the chat route's tests. */
const CLEAN = "opo daa";
const TONE_SATURATED = "Àgbá Ọ́pọ́";

const generation = (text: string, over: Record<string, unknown> = {}) => ({
  text,
  modelId: "m",
  latencyMs: 1234,
  tokensIn: 900,
  tokensOut: 40,
  ragContextIds: [],
  ...over,
});

const creditError = () =>
  Object.assign(
    new Error(
      "Your prepayment credits are depleted. Please go to AI Studio to manage your project and billing.",
    ),
    { statusCode: 429 },
  );

function request(body: unknown) {
  return new Request("http://localhost/api/arena/translate", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** The candidate each generation was asked of, by slug, in call order. */
const askedOf = () =>
  mockGenerate.mock.calls.map((c) => (c[0] as { slug: string }).slug);

beforeEach(() => {
  vi.clearAllMocks();
  forgetProviderHealth();
  turnBudgetMs.value = 112_000;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mockRequireResearcher.mockResolvedValue({
    error: null,
    userId: "u1",
    role: "RESEARCHER",
  });
  mockPrisma.candidateModel.findMany.mockResolvedValue(REGISTRY);
  mockBuildRetrievalV4.mockResolvedValue(V4);
  mockBuildGrammarBlock.mockResolvedValue(GRAMMAR);
  mockGenerate.mockResolvedValue(generation(CLEAN));
});

// ─── who may call it, and with what ─────────────────────────────────────────

describe("who may call it", () => {
  it("turns away anyone who is not a researcher, before anything else", async () => {
    mockRequireResearcher.mockResolvedValue({
      error: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    });
    const res = await POST(request({ passage: PASSAGE, mode: "system" }));
    expect(res.status).toBe(403);
    expect(mockPrisma.candidateModel.findMany).not.toHaveBeenCalled();
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it("asks the registry only for live Igala models that can answer", async () => {
    await POST(request({ passage: PASSAGE, mode: "base" }));
    expect(mockPrisma.candidateModel.findMany).toHaveBeenCalledWith({
      where: { archived: false, language: "igala", provider: { not: "derived" } },
    });
  });
});

describe("what it refuses", () => {
  const expect400 = async (body: unknown, said: RegExp) => {
    const res = await POST(request(body));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(said);
    expect(mockGenerate).not.toHaveBeenCalled();
  };

  it("a body that is not JSON", async () => {
    await expect400("not json", /Invalid JSON/);
  });

  it("no passage, or a blank one", async () => {
    await expect400({ mode: "base" }, /No passage/);
    await expect400({ passage: "   ", mode: "base" }, /No passage/);
    await expect400({ passage: 42, mode: "base" }, /No passage/);
  });

  it("a passage far longer than the page ever sends", async () => {
    await expect400(
      { passage: "x".repeat(MAX_PASSAGE_CHARS + 1), mode: "base" },
      /at most/,
    );
  });

  it("a mode that is neither column", async () => {
    await expect400({ passage: PASSAGE, mode: "both" }, /mode must be/);
    await expect400({ passage: PASSAGE }, /mode must be/);
  });

  it("a registry with no pair to translate with", async () => {
    mockPrisma.candidateModel.findMany.mockResolvedValue([GEMINI_SYSTEM]);
    const res = await POST(request({ passage: PASSAGE, mode: "system" }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/No model is registered/);
  });
});

// ─── the base model column ──────────────────────────────────────────────────

describe("the base model", () => {
  it("gets the question and nothing else", async () => {
    const res = await POST(request({ passage: PASSAGE, mode: "base" }));
    expect(res.status).toBe(200);
    expect(mockGenerate).toHaveBeenCalledTimes(1);
    const [candidate, args] = mockGenerate.mock.calls[0];
    expect(candidate).toBe(GEMINI_BASE);
    expect(args).toEqual({ userMessage: `Translate into Igala:\n${PASSAGE}` });
    // No lookup of any kind is made for the base model.
    expect(mockBuildRetrievalV4).not.toHaveBeenCalled();
    expect(mockBuildGrammarBlock).not.toHaveBeenCalled();
  });

  it("answers with the text, the time, and the pair that wrote it", async () => {
    const res = await POST(request({ passage: PASSAGE, mode: "base" }));
    expect(await res.json()).toEqual({
      text: CLEAN,
      latencyMs: 1234,
      repaired: false,
      repairReasons: [],
      repairSkippedForTime: false,
      cutShort: false,
      references: 0,
      examples: 0,
      pair: {
        base: { slug: "gem-base", name: "Name of gem-base" },
        system: { slug: "gem-v45", name: "Name of gem-v45" },
      },
    });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("is never rewritten, whatever it writes", async () => {
    mockGenerate.mockResolvedValue(generation(TONE_SATURATED));
    const res = await POST(request({ passage: PASSAGE, mode: "base" }));
    const body = await res.json();
    expect(body.text).toBe(TONE_SATURATED);
    expect(body.repaired).toBe(false);
    expect(mockGenerate).toHaveBeenCalledTimes(1);
  });

  it("words the question for a section heading", async () => {
    await POST(request({ passage: "Early history", mode: "base", kind: "heading" }));
    expect(mockGenerate.mock.calls[0][1].userMessage).toBe(
      "Translate this section heading into Igala:\nEarly history",
    );
  });

  it("trims the passage, and drops quotation marks wrapped around the answer", async () => {
    mockGenerate.mockResolvedValue(generation(`  "${CLEAN}"\n`));
    const res = await POST(request({ passage: `  ${PASSAGE}\n`, mode: "base" }));
    expect((await res.json()).text).toBe(CLEAN);
    expect(mockGenerate.mock.calls[0][1].userMessage).toBe(
      `Translate into Igala:\n${PASSAGE}`,
    );
  });

  it("says when the model spent its whole output allowance", async () => {
    mockGenerate.mockResolvedValue(generation(CLEAN, { tokensOut: 4096 }));
    const res = await POST(request({ passage: PASSAGE, mode: "base" }));
    expect((await res.json()).cutShort).toBe(true);
  });
});

// ─── our system's column ────────────────────────────────────────────────────

describe("our system", () => {
  it("looks the passage up as a held-out translation question", async () => {
    await POST(request({ passage: PASSAGE, mode: "system" }));
    expect(mockBuildRetrievalV4).toHaveBeenCalledTimes(1);
    expect(mockBuildRetrievalV4.mock.calls[0][1]).toEqual({
      // No prompt of its own: no benchmark answer can be served for it.
      promptId: "__chat__",
      // The passage first, so its words fill the dictionary lookup.
      text: `${PASSAGE}\nTranslate into Igala.`,
      bucket: "grammar_tone",
      isHoldout: true,
    });
  });

  it("is the newest version of the system, with that version's prompt", async () => {
    await POST(request({ passage: PASSAGE, mode: "system" }));
    const [candidate, args] = mockGenerate.mock.calls[0];
    expect(candidate).toBe(GEMINI_SYSTEM);
    expect(args.systemPromptOverride).toBe(igalaSystemV45());
    expect(args.goldExamples).toBe(V4.exampleTurns);
  });

  it("sends the grammar notes, the corrections, the examples and the dictionary, then the question", async () => {
    await POST(request({ passage: PASSAGE, mode: "system" }));
    const message: string = mockGenerate.mock.calls[0][1].userMessage;
    const at = (needle: string) => {
      const i = message.indexOf(needle);
      expect(i, needle).toBeGreaterThanOrEqual(0);
      return i;
    };
    const order = [
      at("GRAMMAR\nrule one"),
      at("CORRECTIONS\nnot that one"),
      at("PARALLEL\nenglish line = other line"),
      at("DICTIONARY\nriver ="),
      at(`Translate into Igala:\n${PASSAGE}`),
      at("Answer in Igala only."),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("reports how much it was shown", async () => {
    const res = await POST(request({ passage: PASSAGE, mode: "system" }));
    const body = await res.json();
    // Four reference lines plus three grammar notes; two community examples.
    expect(body.references).toBe(4 + 3);
    expect(body.examples).toBe(2);
    expect(body.pair.system.slug).toBe("gem-v45");
  });

  it("serves the dictionary without tone accents", async () => {
    await POST(request({ passage: PASSAGE, mode: "system" }));
    const message: string = mockGenerate.mock.calls[0][1].userMessage;
    expect(message).toContain("river = qxav");
    expect(message).not.toContain(TONED_FORM);
  });

  it("keeps every name of the passage: a dropped one is written again", async () => {
    mockGenerate
      .mockResolvedValueOnce(generation(CLEAN))
      .mockResolvedValueOnce(generation(`${CLEAN} Lokoja`));
    const res = await POST(
      request({ passage: "The river reaches Lokoja by noon.", mode: "system" }),
    );
    const body = await res.json();
    expect(mockGenerate).toHaveBeenCalledTimes(2);
    expect(body.text).toBe(`${CLEAN} Lokoja`);
    expect(body.repaired).toBe(true);
    expect(body.repairReasons).toEqual([REPAIR_VIOLATION_LABELS["name-not-preserved"]]);
    // The re-ask names the missing name to the model.
    const reask = mockGenerate.mock.calls[1][1];
    expect(JSON.stringify(reask)).toContain("Lokoja");
  });

  it("does not ask twice when the answer is clean", async () => {
    const res = await POST(request({ passage: PASSAGE, mode: "system" }));
    const body = await res.json();
    expect(mockGenerate).toHaveBeenCalledTimes(1);
    expect(body.repaired).toBe(false);
    expect(body.repairReasons).toEqual([]);
  });
});

describe("each version is served the way it is measured", () => {
  it("a version measured without the rewrite step is asked once, and served as it wrote", async () => {
    mockGenerate.mockResolvedValue(generation(TONE_SATURATED));
    const res = await POST(
      request({ passage: PASSAGE, mode: "system", system: "gpt-v4" }),
    );
    const body = await res.json();
    expect(askedOf()).toEqual(["gpt-v4"]);
    expect(body.text).toBe(TONE_SATURATED);
    expect(body.repaired).toBe(false);
    expect(body.repairReasons).toEqual([]);
    expect(body.pair.system.slug).toBe("gpt-v4");
  });

  it("a version with the rewrite step but no name rule does not demand names back", async () => {
    const res = await POST(
      request({
        passage: "The river reaches Lokoja by noon.",
        mode: "system",
        system: "cl-v41",
      }),
    );
    const body = await res.json();
    expect(askedOf()).toEqual(["cl-v41"]);
    expect(body.repaired).toBe(false);
  });
});

describe("a passage that talks about tone is not a request for tone marks", () => {
  const ABOUT_TONE = "The tone of the song is low. Every tone carries meaning.";

  it("looks up the grammar notes with the word tone taken out", async () => {
    await POST(request({ passage: ABOUT_TONE, mode: "system" }));
    const [, query, label] = mockBuildGrammarBlock.mock.calls[0];
    expect(query.text).not.toMatch(/\btone/i);
    expect(query.text).toContain("of the song is low.");
    expect(query).toMatchObject({
      promptId: "__chat__",
      bucket: "grammar_tone",
      isHoldout: true,
    });
    expect(label).toBe("rag-v4-5");
    // The dictionary lookup still reads the passage as it is.
    expect(mockBuildRetrievalV4.mock.calls[0][1].text).toContain(ABOUT_TONE);
  });

  it("still strips the dictionary's tone accents", async () => {
    await POST(request({ passage: ABOUT_TONE, mode: "system" }));
    const message: string = mockGenerate.mock.calls[0][1].userMessage;
    expect(message).toContain("river = qxav");
    expect(message).not.toContain(TONED_FORM);
  });

  it("rewrites an answer that comes back saturated with tone marks", async () => {
    mockGenerate
      .mockResolvedValueOnce(generation(TONE_SATURATED))
      .mockResolvedValueOnce(generation(CLEAN));
    const res = await POST(request({ passage: ABOUT_TONE, mode: "system" }));
    const body = await res.json();
    expect(mockGenerate).toHaveBeenCalledTimes(2);
    expect(body.text).toBe(CLEAN);
    expect(body.repaired).toBe(true);
    expect(body.repairReasons).toEqual([REPAIR_VIOLATION_LABELS["tone-saturation"]]);
  });
});

// ─── when the best model's account refuses ──────────────────────────────────

describe("when the best model's provider refuses outright", () => {
  const geminiRefuses = () =>
    mockGenerate.mockImplementation(async (candidate: { provider: string }) => {
      if (candidate.provider === "google") throw creditError();
      return generation(CLEAN);
    });

  it("the next pair translates the passage, and the answer says so", async () => {
    geminiRefuses();
    const res = await POST(request({ passage: PASSAGE, mode: "system" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.text).toBe(CLEAN);
    expect(body.pair).toEqual({
      base: { slug: "cl-base", name: "Name of cl-base" },
      system: { slug: "cl-v41", name: "Name of cl-v41" },
    });
    expect(askedOf()).toEqual(["gem-v45", "cl-v41"]);
  });

  it("the stand-in is served the way its own version is served", async () => {
    geminiRefuses();
    const res = await POST(request({ passage: PASSAGE, mode: "system" }));
    const [candidate, args] = mockGenerate.mock.calls[1];
    expect(candidate).toBe(CLAUDE_SYSTEM);
    expect(args.systemPromptOverride).toBe(IGALA_SYSTEM_V4_1);
    // v4.1 has no grammar notes in its turn, and still no tone accents.
    expect(args.userMessage).not.toContain("GRAMMAR\nrule one");
    expect(args.userMessage).toContain("river = qxav");
    // What it reports is what it was shown: four reference lines, no notes.
    expect((await res.json()).references).toBe(4);
  });

  it("a version that is not served grammar notes never looks them up", async () => {
    await POST(request({ passage: PASSAGE, mode: "system", system: "cl-v41" }));
    expect(mockBuildRetrievalV4).toHaveBeenCalledTimes(1);
    expect(mockBuildGrammarBlock).not.toHaveBeenCalled();
  });

  it("the base column falls back to the same pair's base model", async () => {
    geminiRefuses();
    const res = await POST(request({ passage: PASSAGE, mode: "base" }));
    expect((await res.json()).pair.base.slug).toBe("cl-base");
    expect(askedOf()).toEqual(["gem-base", "cl-base"]);
  });

  it("the refusal is remembered: the next request does not ask the dead account", async () => {
    geminiRefuses();
    await POST(request({ passage: PASSAGE, mode: "system" }));
    mockGenerate.mockClear();
    await POST(request({ passage: PASSAGE, mode: "base" }));
    expect(askedOf()).toEqual(["cl-base"]);
  });

  it("when every pair refuses, the reader is told what the provider said", async () => {
    mockGenerate.mockRejectedValue(creditError());
    const res = await POST(request({ passage: PASSAGE, mode: "system" }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/prepayment credits are depleted/);
    // Every pair was tried once, best first, before giving up.
    expect(askedOf()).toEqual(["gem-v45", "cl-v41", "gpt-v4"]);
  });
});

describe("the pair the page names", () => {
  it("is used first, so a run stays on one model", async () => {
    const res = await POST(
      request({ passage: PASSAGE, mode: "system", system: "cl-v41" }),
    );
    expect((await res.json()).pair.system.slug).toBe("cl-v41");
    expect(askedOf()).toEqual(["cl-v41"]);
  });

  it("is ignored when it is not a pair this registry has", async () => {
    await POST(request({ passage: PASSAGE, mode: "system", system: "gem-v44" }));
    expect(askedOf()).toEqual(["gem-v45"]);
    mockGenerate.mockClear();
    await POST(request({ passage: PASSAGE, mode: "system", system: 42 }));
    expect(askedOf()).toEqual(["gem-v45"]);
  });
});

describe("a passing failure never changes the model", () => {
  it("a provider error is reported as that pair's error", async () => {
    mockGenerate.mockRejectedValue(
      Object.assign(new Error("The model is overloaded. Please try again later."), {
        statusCode: 503,
      }),
    );
    const res = await POST(request({ passage: PASSAGE, mode: "system" }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/overloaded/);
    expect(askedOf()).toEqual(["gem-v45"]);
  });

  it("an empty answer is a failure the page can retry, not a blank cell", async () => {
    mockGenerate.mockResolvedValue(generation("   "));
    const res = await POST(request({ passage: PASSAGE, mode: "base" }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/returned nothing/);
  });

  it("a lookup that fails is reported, not swallowed", async () => {
    mockBuildRetrievalV4.mockRejectedValue(new Error("database is away"));
    const res = await POST(request({ passage: PASSAGE, mode: "system" }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/database is away/);
    expect(mockGenerate).not.toHaveBeenCalled();
  });
});

describe("the time limit", () => {
  it("answers in words before the platform would cut the request off", async () => {
    turnBudgetMs.value = 30;
    mockGenerate.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(generation(CLEAN)), 400)),
    );
    const res = await POST(request({ passage: PASSAGE, mode: "base" }));
    expect(res.status).toBe(504);
    expect((await res.json()).error).toMatch(/took too long/);
  });

  it("declares its duration as a literal the build can read", () => {
    expect(maxDuration).toBe(120);
    const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
    expect(source).toMatch(/^export const maxDuration = 120;$/m);
  });
});

describe("nothing is stored", () => {
  it("the route never writes to the database", () => {
    const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(
      /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/,
    );
    // The only table it reads directly is the model registry.
    expect(source.match(/prisma\.\w+\./g)).toEqual(["prisma.candidateModel."]);
  });
});
