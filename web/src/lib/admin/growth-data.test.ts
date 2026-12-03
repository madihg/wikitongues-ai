import { describe, it, expect, vi } from "vitest";
import { loadGrowthDays, mergeGrowthRows } from "./growth-data";

describe("mergeGrowthRows", () => {
  it("puts the three tables on one row per day, oldest first", () => {
    const days = mergeGrowthRows(
      [
        { day: "2026-11-02", n: 3, words: 30 },
        { day: "2026-11-01", n: 1, words: 4 },
      ],
      [{ day: "2026-11-02", n: 2, words: 21 }],
      [
        { day: "2026-11-03", language: "igala", n: 4, ms: 40_000 },
        { day: "2026-11-03", language: "english", n: 3, ms: 21_000 },
      ],
    );
    expect(days.map((d) => d.day)).toEqual(["2026-11-01", "2026-11-02", "2026-11-03"]);
    expect(days[1]).toMatchObject({
      answers: 3,
      answerWords: 30,
      corrections: 2,
      correctionWords: 21,
      igalaClips: 0,
    });
    expect(days[2]).toMatchObject({
      answers: 0,
      igalaClips: 4,
      igalaMs: 40_000,
      englishClips: 3,
      englishMs: 21_000,
    });
  });

  it("reads numbers the driver hands over as text or bigint", () => {
    const days = mergeGrowthRows(
      [{ day: "2026-11-01", n: "2" as unknown as number, words: BigInt(9) as unknown as number }],
      [],
      [],
    );
    expect(days[0].answers).toBe(2);
    expect(days[0].answerWords).toBe(9);
  });
});

describe("loadGrowthDays", () => {
  it("asks three questions and selects no text", async () => {
    const sql: string[] = [];
    type Sql = { strings: string[]; values: unknown[] };
    const flat = (strings: readonly string[], values: unknown[]): string =>
      strings
        .map((s, i) => {
          const v = values[i] as Sql | undefined;
          return s + (i < values.length ? flat(v!.strings, v!.values) : "");
        })
        .join("");
    const db = {
      $queryRaw: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
        sql.push(flat(strings, values));
        return Promise.resolve([]);
      }),
    };
    expect(await loadGrowthDays(db as never)).toEqual([]);
    expect(sql).toHaveLength(3);
    for (const q of sql) {
      expect(q).toMatch(/"isDemo" = false/);
      expect(q).toMatch(/GROUP BY 1/);
      // A text column is only ever handed to the word counter, never selected.
      for (const m of q.matchAll(/"(answerText|correctedText|originalText)"/g))
        expect(q.slice(0, m.index).endsWith("regexp_replace(")).toBe(true);
    }
    // The clips are the ones "What we hold" counts.
    expect(sql[2]).toMatch(/"uploadedAt" IS NOT NULL/);
    expect(sql[2]).toMatch(/<> 'derived'/);
    expect(sql[2]).toMatch(/"reviewStatus" IS NULL OR "reviewStatus" = 'keep'/);
  });
});
