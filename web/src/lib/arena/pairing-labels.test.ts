import { describe, it, expect } from "vitest";
import {
  latestArm,
  methodVersion,
  type PairingSummary,
} from "@/lib/annotation-insights";
import { pairingLabels, pairingsOf } from "./pairing-labels";

/**
 * The Verdict page opens on "the newest system" and names the sides of a
 * pairing by what tells them apart. Both are read from the data, so these
 * tests hold the reading in place: which arm counts as newest, which of its
 * pairings leads, and what each side is called.
 */

const G = "Gemini 3.1 Pro";
function pair(
  aName: string,
  bName: string,
  counts: [number, number, number, number],
  opts: Partial<PairingSummary> = {},
): PairingSummary {
  const [aWins, bWins, ties, bothInadequate] = counts;
  return {
    aName,
    bName,
    aWins,
    bWins,
    ties,
    bothInadequate,
    decided: aWins + bWins,
    total: aWins + bWins + ties + bothInadequate,
    isCurrentPool: true,
    aTaught: true,
    bTaught: false,
    ...opts,
  };
}

// The pool as it stood on 2026-12-03, largest first as the data lists it.
const POOL: PairingSummary[] = [
  pair(`${G} + Igala RAG v3`, G, [238, 119, 183, 186]),
  pair(`${G} + Igala RAG v4.4`, G, [70, 7, 23, 24]),
  pair(`${G} + Igala RAG v4.4`, `${G} + Igala RAG v3`, [45, 15, 43, 12], {
    bTaught: true,
  }),
  pair(`${G} + Igala RAG v4.5`, G, [50, 9, 19, 15]),
  pair(`${G} + Igala RAG v4.5`, `${G} + Igala RAG v4.4`, [22, 12, 34, 10], {
    bTaught: true,
  }),
  pair("GPT-4.1", "GPT-4.1 mini", [3, 2, 1, 978], {
    isCurrentPool: false,
    aTaught: false,
  }),
];

describe("methodVersion", () => {
  it("reads the version out of a registered name", () => {
    expect(methodVersion(`${G} + Igala RAG v4.5`)).toEqual([4, 5]);
    expect(methodVersion(`${G} + Igala RAG v4.1 (no repair)`)).toEqual([4, 1]);
    // The first method was registered with no version.
    expect(methodVersion("Claude Opus 5 + Igala RAG")).toEqual([1]);
    expect(methodVersion(G)).toBeNull();
  });
});

describe("latestArm", () => {
  it("is the highest method version in the pool, not the arm with the most wins", () => {
    // v3 has by far the most matchups and wins; v4.5 is the newest.
    expect(latestArm(POOL)).toBe(`${G} + Igala RAG v4.5`);
  });

  it("compares versions as numbers: v4.10 is newer than v4.9", () => {
    expect(
      latestArm([
        pair(`${G} + Igala RAG v4.9`, G, [9, 1, 0, 0]),
        pair(`${G} + Igala RAG v4.10`, G, [5, 1, 0, 0]),
      ]),
    ).toBe(`${G} + Igala RAG v4.10`);
  });

  it("ignores retired pairings and plain models", () => {
    expect(
      latestArm([
        pair(`${G} + Igala RAG v9`, G, [9, 1, 0, 0], { isCurrentPool: false }),
        pair(`${G} + Igala RAG v2`, G, [5, 1, 0, 0]),
      ]),
    ).toBe(`${G} + Igala RAG v2`);
    expect(latestArm([POOL[5]])).toBeNull();
    expect(latestArm([])).toBeNull();
  });
});

describe("pairingsOf", () => {
  it("lists the newest system's pairings, the one against the plain model first", () => {
    const mine = pairingsOf(POOL, latestArm(POOL));
    expect(mine.map((p) => p.bName)).toEqual([G, `${G} + Igala RAG v4.4`]);
    expect(pairingsOf(POOL, null)).toEqual([]);
  });
});

describe("pairingLabels", () => {
  it("says the version, calls a bare model plain, and names the shared model once", () => {
    expect(pairingLabels(POOL[3])).toEqual({
      a: "v4.5 (ours)",
      b: `Plain ${G}`,
      model: G,
    });
    expect(pairingLabels(POOL[4])).toEqual({
      a: "v4.5 (ours)",
      b: "v4.4 (ours)",
      model: G,
    });
  });

  it("says which model when the two sides run on different ones", () => {
    expect(
      pairingLabels(
        pair(
          "Claude Opus 5 + Igala RAG v4.1",
          `${G} + Igala RAG v4.1`,
          [1, 1, 0, 0],
        ),
      ),
    ).toEqual({
      a: "v4.1 (ours) on Claude Opus 5",
      b: `v4.1 (ours) on ${G}`,
      model: null,
    });
    // Two plain models.
    expect(pairingLabels(POOL[5])).toEqual({
      a: "Plain GPT-4.1",
      b: "Plain GPT-4.1 mini",
      model: null,
    });
  });

  it("keeps the registered name of a taught arm that is not a method version", () => {
    expect(
      pairingLabels(
        pair(
          "GPT-4.1 mini SFT (Igala cold-gold)",
          "GPT-4.1 mini",
          [5, 1, 0, 0],
        ),
      ).a,
    ).toBe("GPT-4.1 mini SFT (Igala cold-gold)");
  });
});
