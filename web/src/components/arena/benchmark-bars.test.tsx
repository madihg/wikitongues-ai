import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BenchmarkBars, barLabel } from "./benchmark-bars";
import type { Approach, CandidateScore } from "@/lib/method-metrics";

/**
 * The chart is a drawing of numbers computed elsewhere, so what a test can
 * hold in place is exactly what a reader could be misled about: the 100 line
 * must be labeled as native speaker agreement, a score above 100 must render
 * as measured (never clamped), the best model must be the highlighted one,
 * an underpowered CI must not draw whiskers, and a missing ceiling must
 * produce an honest refusal rather than an empty axis.
 */

function cand(
  name: string,
  approach: Approach,
  score: number | null,
  ciLow: number | null = score,
  ciHigh: number | null = score,
  underpowered = false,
  nClean = 28,
): CandidateScore {
  return {
    name,
    approach,
    n: 40,
    nClean,
    nLikeForLike: nClean,
    emptyOutputs: 0,
    strippedChrfAll: score === null ? null : score / 2,
    strippedChrfClean: score === null ? null : score / 2,
    agreementScore: score,
    agreementCiLow: ciLow,
    agreementCiHigh: ciHigh,
    agreementUnderpowered: underpowered,
    agreementScoreLegacy: score,
    speakerRank: score === null ? null : Math.min(100, Math.max(0, score / 2)),
    speakerRankCiLow: null,
    speakerRankCiHigh: null,
    speakerRankUnderpowered: true,
    agreementScoreToneInsensitive: score,
    strippedChrfCleanToneInsensitive: score === null ? null : score / 2,
    agreementScoreSourcefree: score,
  };
}

const field: CandidateScore[] = [
  cand("Model A + RAG v3", "retrieval v3", 104.2, 96.5, 111.9),
  cand("Model B + RAG v2", "retrieval v2", 88.4, 80.1, 95.2),
  cand("Model C fine-tune", "fine-tuned", 71.3, 71.3, 71.3, true),
  cand("Plain Model D", "untouched", 33.7, 28.9, 39.1),
];

function render(
  candidates: CandidateScore[],
  ceilingChrf: number | null = 46.3,
  topN?: number,
): string {
  return renderToStaticMarkup(
    <BenchmarkBars
      candidates={candidates}
      ceilingChrf={ceilingChrf}
      leakFreePrompts={28}
      topN={topN}
    />,
  );
}

describe("BenchmarkBars", () => {
  it("labels the 100 reference line as native speaker agreement", () => {
    const html = render(field);
    expect(html).toContain("native speaker agreement");
    expect(html).toContain(">100<");
    // The footnote names the raw chrF the line is anchored to and the subset.
    expect(html).toContain("46.3");
    expect(html).toContain("28 leak-free frozen questions");
  });

  it("renders a score above 100 as measured, never clamped", () => {
    const html = render(field);
    expect(html).toContain("104.2");
    expect(html).not.toContain("100.0*");
  });

  it("highlights the best model with the accent and every approach chip", () => {
    const html = render(field);
    expect(html).toContain('fill="var(--accent)"');
    // Best-first order is the metric module's contract; the chart preserves it.
    expect(html.indexOf("Model A + RAG v3")).toBeLessThan(
      html.indexOf("Model B + RAG v2"),
    );
    for (const chip of [
      "retrieval v3",
      "retrieval v2",
      "fine-tuned",
      "untouched",
    ]) {
      expect(html).toContain(chip);
    }
  });

  it("marks an underpowered CI with a star instead of drawing fake whiskers", () => {
    const html = render(field);
    expect(html).toContain("71.3*");
    expect(html).toContain("too few qualifying answers for an interval");
  });

  it("folds models beyond topN into a show-all details element", () => {
    const many = Array.from({ length: 11 }, (_, i) =>
      cand(`Model ${i}`, "untouched", 90 - i),
    );
    const html = render(many, 46.3);
    expect(html).toContain("<details");
    expect(html).toContain("Show all 11 models");
    // Default topN is 8; the 9th model renders inside the details block.
    expect(html.indexOf("Model 8")).toBeGreaterThan(html.indexOf("<details"));
  });

  it("renders no details toggle when everything fits above the fold", () => {
    expect(render(field)).not.toContain("<details");
  });

  it("shows a best-of-N note and flags an arm scored on fewer than the full leak-free exam (finding 27)", () => {
    const html = render(field);
    expect(html).toContain("Best of 4 arms examined.");
    // Every candidate in `field` uses the default nClean=28 == leakFreePrompts
    // (28), so nothing is flagged yet.
    expect(html).not.toContain("of 28");

    const partial = [
      cand("Model A + RAG v3", "retrieval v3", 104.2, 96.5, 111.9, false, 17),
      ...field.slice(1),
    ];
    const flagged = render(partial);
    expect(flagged).toContain("n=17 of 28");
  });

  it("refuses to draw a scale when the ceiling cannot be computed", () => {
    const html = render(field, null);
    expect(html).not.toContain("<svg");
    expect(html).toContain("cannot be drawn yet");

    const noScores = render([cand("Unscored", "other", null)], 46.3);
    expect(noScores).not.toContain("<svg");
  });

  // 2026-12-03: on a wide window the chart stretched to the page, its labels
  // grew to 30px and were cut at 28 characters, which is where every
  // registered name stops being different from the next one.
  it("draws at its own size instead of stretching with the page", () => {
    const html = render(field);
    expect(html).toMatch(/<svg[^>]* width="\d+"/);
    expect(html).not.toContain("w-full");
    expect(html).not.toContain("…");
  });

  it("names a row by what tells it apart: the method version, then the model", () => {
    expect(
      barLabel({
        name: "Gemini 3.1 Pro + Igala RAG v4.5",
        approach: "retrieval v4.5",
      }),
    ).toEqual({ label: "v4.5 (ours)", base: "Gemini 3.1 Pro" });
    // The first method was registered without a version in its name.
    expect(
      barLabel({ name: "Claude Opus 5 + Igala RAG", approach: "retrieval v1" }),
    ).toEqual({ label: "v1 (ours)", base: "Claude Opus 5" });
    expect(
      barLabel({
        name: "Gemini 3.1 Pro + Igala RAG v4.1 (no repair)",
        approach: "retrieval v4.1 (no repair)",
      }),
    ).toEqual({
      label: "v4.1 without the repair step (ours)",
      base: "Gemini 3.1 Pro",
    });
    expect(barLabel({ name: "Gemini 3.1 Pro", approach: "untouched" })).toEqual(
      { label: "Plain Gemini 3.1 Pro", base: "no method" },
    );
    // Anything the rules do not know keeps its registered name.
    expect(
      barLabel({
        name: "GPT-4.1 mini SFT (Igala cold-gold)",
        approach: "fine-tuned",
      }),
    ).toEqual({
      label: "GPT-4.1 mini SFT (Igala cold-gold)",
      base: "fine-tuned",
    });
  });

  it("a control says whose answers it was made from: our v4 is not plain Gemini", () => {
    expect(
      barLabel({
        name: "Gemini 3.1 Pro + Igala RAG v4 (tone-stripped)",
        approach: "control (tone removed)",
      }),
    ).toEqual({
      label: "v4 with tones removed (control)",
      base: "Gemini 3.1 Pro",
    });
    expect(
      barLabel({
        name: "Gemini 3.1 Pro (tone-stripped)",
        approach: "control (tone removed)",
      }),
    ).toEqual({
      label: "Plain Gemini 3.1 Pro, tones removed (control)",
      base: null,
    });
  });

  it("sets the controls apart, below the real systems, without hiding their score", () => {
    const withControl = [
      cand(
        "Model A + RAG v2 (tone-stripped)",
        "control (tone removed)",
        109.9,
        90,
        131.2,
      ),
      ...field,
    ];
    const html = render(withControl);
    expect(html).toContain(">Controls<");
    expect(html).toContain("109.9");
    // Drawn after every real system, whatever its rank.
    expect(html.indexOf("v2 with tones removed (control)")).toBeGreaterThan(
      html.indexOf(">Plain Model D<"),
    );
    // No control, no heading.
    expect(render(field)).not.toContain(">Controls<");
  });

  it("numbers the axis past the longest interval, so no whisker runs off it", () => {
    const html = render([
      cand("Model A + RAG v3", "retrieval v3", 122.7, 95.1, 152.9),
    ]);
    for (const tick of [0, 25, 50, 75, 100, 125, 150, 175]) {
      expect(html).toContain(`>${tick}<`);
    }
  });
});
