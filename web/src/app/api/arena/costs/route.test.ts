import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * The ledger's one-source-of-truth rule, proved against a fake prisma:
 *   - category "eval_generation" rows are EXCLUDED from every consumption sum
 *     (their generations are already priced live from stored token counts) but
 *     still appear in ledger.entries, flagged countedInInference;
 *   - judge / other rows ARE counted, and are not flagged;
 *   - "credits" rows are cash: never in consumption, always in cashTotal.
 */

const { mockPrisma, mockRequireResearcher } = vi.hoisted(() => ({
  mockPrisma: {
    modelOutput: { findMany: vi.fn() },
    fineTuneJob: { findMany: vi.fn() },
    costEntry: { findMany: vi.fn() },
  },
  mockRequireResearcher: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/api-auth", () => ({ requireResearcher: mockRequireResearcher }));

import { GET } from "./route";

const entry = (over: Record<string, unknown>) => ({
  id: "e",
  category: "other",
  provider: "openai",
  label: "label",
  amountUsd: 1,
  estimated: true,
  refType: null,
  refId: null,
  createdAt: new Date("2026-01-01"),
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireResearcher.mockResolvedValue({
    error: null,
    userId: "u1",
    role: "RESEARCHER",
  });
  mockPrisma.modelOutput.findMany.mockResolvedValue([]);
  mockPrisma.fineTuneJob.findMany.mockResolvedValue([]);
  mockPrisma.costEntry.findMany.mockResolvedValue([]);
});

async function body() {
  const res = await GET();
  return res.json();
}

describe("GET /api/arena/costs", () => {
  it("excludes eval_generation rows from consumption but still lists them", async () => {
    mockPrisma.costEntry.findMany.mockResolvedValue([
      entry({
        id: "gen-1",
        category: "eval_generation",
        provider: "google",
        label: "train-queue-fill slice 1",
        amountUsd: 0.34,
        refType: "train_queue_fill",
      }),
      entry({
        id: "judge-1",
        category: "judge",
        provider: "anthropic",
        amountUsd: 2,
      }),
    ]);

    const data = await body();

    // Sum: the judge row only.
    expect(data.ledger.total).toBe(2);
    expect(data.grandTotal).toBe(2);

    // Listing: both rows, correctly flagged.
    const rows = data.ledger.entries as {
      id: string;
      countedInInference: boolean;
      amount: number;
    }[];
    expect(rows.map((r) => r.id).sort()).toEqual(["gen-1", "judge-1"]);
    expect(rows.find((r) => r.id === "gen-1")).toMatchObject({
      countedInInference: true,
      amount: 0.34,
    });
    expect(rows.find((r) => r.id === "judge-1")?.countedInInference).toBe(
      false,
    );
  });

  it("never counts an eval_generation row twice against the live inference figure", async () => {
    // One stored output priced live, plus a ledger row for that same spend.
    mockPrisma.modelOutput.findMany.mockResolvedValue([
      {
        modelId: "gemini-3.1-pro-preview",
        tokenCountIn: 1_000_000,
        tokenCountOut: 1_000_000,
        candidateModel: { provider: "google" },
      },
    ]);
    mockPrisma.costEntry.findMany.mockResolvedValue([
      entry({
        id: "gen-1",
        category: "eval_generation",
        provider: "google",
        amountUsd: 14,
      }),
    ]);

    const data = await body();

    // 1M in @ $2 + 1M out @ $12 = $14, counted once.
    expect(data.inference.total).toBe(14);
    expect(data.ledger.total).toBe(0);
    expect(data.grandTotal).toBe(14);
  });

  it("keeps credits out of consumption and in cash", async () => {
    mockPrisma.costEntry.findMany.mockResolvedValue([
      entry({
        id: "cash-1",
        category: "credits",
        provider: "openrouter",
        amountUsd: 20,
        estimated: false,
      }),
      entry({ id: "judge-1", category: "judge", amountUsd: 3 }),
    ]);

    const data = await body();

    expect(data.cashTotal).toBe(20);
    expect(data.ledger.cashTotal).toBe(20);
    expect(data.ledger.total).toBe(3);
    expect(data.grandTotal).toBe(3);
    expect(data.ledger.entries).toHaveLength(2);
  });

  it("leaves eval_generation out of the per-provider burn-down too", async () => {
    mockPrisma.costEntry.findMany.mockResolvedValue([
      entry({
        id: "cash-1",
        category: "credits",
        provider: "google",
        amountUsd: 50,
        estimated: false,
      }),
      entry({
        id: "gen-1",
        category: "eval_generation",
        provider: "google",
        amountUsd: 5,
      }),
    ]);
    mockPrisma.modelOutput.findMany.mockResolvedValue([
      {
        modelId: "gemini-3-1-pro",
        tokenCountIn: 1_000_000,
        tokenCountOut: 0,
        candidateModel: { provider: "google" },
      },
    ]);

    const data = await body();
    const google = (
      data.burndown as {
        provider: string;
        consumed: number;
        remainingEstimate: number;
      }[]
    ).find((b) => b.provider === "google");

    // $2 of live inference, and NOT the $5 ledger echo of it.
    expect(google).toMatchObject({
      consumed: 2,
      remainingEstimate: 48,
    });
  });

  it("counts subscriptions as cash but keeps them out of the burn-down", async () => {
    // A plan seat is real money off the card, so it belongs in cashTotal. It
    // buys no API balance, so putting it in the burn-down would show a
    // purchased balance that never burns - the failure this category exists
    // to prevent.
    mockPrisma.costEntry.findMany.mockResolvedValue([
      entry({
        id: "sub-1",
        category: "subscription",
        provider: "anthropic",
        amountUsd: 200,
        estimated: false,
      }),
      entry({
        id: "cred-1",
        category: "credits",
        provider: "anthropic",
        amountUsd: 20,
        estimated: false,
      }),
    ]);
    const b = await body();
    expect(b.cashTotal).toBe(220);
    expect(b.creditsTotal).toBe(20);
    expect(b.subscriptionTotal).toBe(200);
    // Consumption is untouched by either.
    expect(b.grandTotal).toBe(0);
    // The burn-down draws on CREDITS only: $20 bought, nothing consumed.
    const anthropic = b.burndown.find(
      (x: { provider: string }) => x.provider === "anthropic",
    );
    expect(anthropic.purchased).toBe(20);
    expect(anthropic.remainingEstimate).toBe(20);
  });

  it("rolls Claude spend up across anthropic and openrouter", async () => {
    // OpenRouter is in the roll-up because every Claude arm is served through
    // it since the direct key lapsed. Cash and consumption stay separate.
    mockPrisma.costEntry.findMany.mockResolvedValue([
      entry({
        id: "sub-1",
        category: "subscription",
        provider: "anthropic",
        amountUsd: 100,
        estimated: false,
      }),
      entry({
        id: "cred-1",
        category: "credits",
        provider: "anthropic",
        amountUsd: 20,
        estimated: false,
      }),
      entry({
        id: "cred-2",
        category: "credits",
        provider: "openrouter",
        amountUsd: 20,
        estimated: false,
      }),
      // A non-Claude provider must not leak into the roll-up.
      entry({
        id: "cred-3",
        category: "credits",
        provider: "google",
        amountUsd: 50,
        estimated: false,
      }),
    ]);
    const b = await body();
    expect(b.claude.subscription).toBe(100);
    expect(b.claude.credits).toBe(40);
    expect(b.claude.cash).toBe(140);
    // Cash total spans every provider; the roll-up is Claude only.
    expect(b.cashTotal).toBe(190);
    // Four cash rows exist, three of them Claude's.
    expect(b.claude.entries.map((e: { id: string }) => e.id).sort()).toEqual([
      "cred-1",
      "cred-2",
      "sub-1",
    ]);
    expect(b.claude.providers.sort()).toEqual(["anthropic", "openrouter"]);
  });

  it("reports measured Claude model burn beside the cash, never inside it", async () => {
    mockPrisma.modelOutput.findMany.mockResolvedValue([
      {
        modelId: "anthropic/claude-opus-5",
        tokenCountIn: 1_000_000,
        tokenCountOut: 0,
        candidateModel: { provider: "openrouter" },
      },
    ]);
    mockPrisma.costEntry.findMany.mockResolvedValue([
      entry({
        id: "sub-1",
        category: "subscription",
        provider: "anthropic",
        amountUsd: 100,
        estimated: false,
      }),
    ]);
    const b = await body();
    expect(b.claude.consumption).toBeGreaterThan(0);
    // The burn is NOT folded into the cash figure.
    expect(b.claude.cash).toBe(100);
    expect(b.claude.consumption).not.toBe(b.claude.cash);
  });

  describe("a ledger with more rows than the page lists", () => {
    // What the ledger looked like on 2026-12-03: receipts from August and
    // September, then hundreds of newer per-call rows. The fake applies
    // `take` the way the database does, so a route that reads only the
    // newest rows loses the receipts here exactly as it did in production.
    const NEWER_ROWS = 250;
    const LISTED = 200;
    const ledgerRows = [
      ...Array.from({ length: NEWER_ROWS }, (_, i) =>
        entry({
          id: `call-${i}`,
          category: "inference",
          provider: "openrouter",
          amountUsd: 0.5,
          // Newest first, as the route asks for them.
          createdAt: new Date(Date.UTC(2026, 10, 6, 12, 0, NEWER_ROWS - i)),
        }),
      ),
      entry({
        id: "sub-old",
        category: "subscription",
        provider: "anthropic",
        amountUsd: 200,
        estimated: false,
        createdAt: new Date("2026-09-14"),
      }),
      entry({
        id: "cred-google-old",
        category: "credits",
        provider: "google",
        amountUsd: 50,
        estimated: false,
        createdAt: new Date("2026-09-14"),
      }),
      entry({
        id: "cred-openrouter-old",
        category: "credits",
        provider: "openrouter",
        amountUsd: 200,
        estimated: false,
        createdAt: new Date("2026-09-01"),
      }),
    ];

    beforeEach(() => {
      mockPrisma.costEntry.findMany.mockImplementation(
        async (args?: { take?: number }) =>
          typeof args?.take === "number"
            ? ledgerRows.slice(0, args.take)
            : ledgerRows,
      );
    });

    it("counts a receipt however many newer rows there are", async () => {
      const b = await body();
      expect(b.creditsTotal).toBe(250);
      expect(b.subscriptionTotal).toBe(200);
      expect(b.cashTotal).toBe(450);
      expect(b.ledger.cashTotal).toBe(450);
      // The Claude roll-up draws on the same receipts.
      expect(b.claude.subscription).toBe(200);
      expect(b.claude.credits).toBe(200);
    });

    it("burns credits down against every consumption row, not the newest ones", async () => {
      const b = await body();
      // 250 calls at $0.50, all of them.
      expect(b.ledger.total).toBe(125);
      expect(b.grandTotal).toBe(125);
      const byProvider = Object.fromEntries(
        (
          b.burndown as {
            provider: string;
            purchased: number;
            consumed: number;
            remainingEstimate: number;
          }[]
        ).map((x) => [x.provider, x]),
      );
      expect(byProvider.openrouter).toMatchObject({
        purchased: 200,
        consumed: 125,
        remainingEstimate: 75,
      });
      expect(byProvider.google).toMatchObject({
        purchased: 50,
        consumed: 0,
        remainingEstimate: 50,
      });
    });

    it("lists every receipt and the newest other rows, and says how many it left out", async () => {
      const b = await body();
      const ids = (b.ledger.entries as { id: string }[]).map((e) => e.id);
      expect(ids).toHaveLength(LISTED + 3);
      expect(ids).toEqual(
        expect.arrayContaining([
          "sub-old",
          "cred-google-old",
          "cred-openrouter-old",
        ]),
      );
      // The newest call is listed, the oldest is not.
      expect(ids).toContain("call-0");
      expect(ids).not.toContain(`call-${NEWER_ROWS - 1}`);
      expect(b.ledger.rowCount).toBe(NEWER_ROWS + 3);
      expect(b.ledger.notListed).toBe(NEWER_ROWS - LISTED);
    });

    it("leaves nothing out of a short ledger", async () => {
      mockPrisma.costEntry.findMany.mockResolvedValue([
        entry({ id: "judge-1", category: "judge", amountUsd: 3 }),
        entry({
          id: "cash-1",
          category: "credits",
          amountUsd: 20,
          estimated: false,
        }),
      ]);
      const b = await body();
      expect(b.ledger.rowCount).toBe(2);
      expect(b.ledger.notListed).toBe(0);
      expect(b.ledger.entries).toHaveLength(2);
    });
  });

  it("passes the auth guard's error straight through", async () => {
    const forbidden = { error: { status: 403 }, userId: null, role: null };
    mockRequireResearcher.mockResolvedValue(forbidden);
    expect(await GET()).toBe(forbidden.error);
  });
});
