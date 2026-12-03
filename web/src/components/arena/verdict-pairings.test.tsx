import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { PairingSummary } from "@/lib/annotation-insights";
import { VerdictPairings } from "./verdict-pairings";
import { VerdictHeadlineCard } from "./speakers-verdict";

/**
 * What the first paint of Head to head must get right: it opens on the
 * newest system and nothing else, every other pairing is one press away, and
 * each bar carries its count so a share is never read without its size.
 */

const G = "Gemini 3.1 Pro";
const p = (
  aName: string,
  bName: string,
  c: [number, number, number, number],
  bTaught = false,
  isCurrentPool = true,
): PairingSummary => ({
  aName,
  bName,
  aWins: c[0],
  bWins: c[1],
  ties: c[2],
  bothInadequate: c[3],
  decided: c[0] + c[1],
  total: c[0] + c[1] + c[2] + c[3],
  isCurrentPool,
  aTaught: true,
  bTaught,
});
const V3 = p(`${G} + Igala RAG v3`, G, [238, 119, 183, 186]);
const V45 = p(`${G} + Igala RAG v4.5`, G, [50, 9, 19, 15]);
const V45_V44 = p(
  `${G} + Igala RAG v4.5`,
  `${G} + Igala RAG v4.4`,
  [22, 12, 34, 10],
  true,
);
const ALL = [V3, V45, V45_V44];

const render = (pairings = ALL, latestName: string | null = V45.aName) =>
  renderToStaticMarkup(
    <VerdictPairings
      pairings={pairings}
      latestName={latestName}
      minDecided={5}
    />,
  );

describe("VerdictPairings", () => {
  it("opens on the newest system's pairings and leaves the rest one press away", () => {
    const html = render();
    // Three switches, two pressed: the two pairings v4.5 is in.
    expect(html.match(/aria-pressed="(true|false)"/g)).toHaveLength(3);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(2);
    // Two charts drawn, v3's is not one of them.
    expect(html.match(/<figure/g)).toHaveLength(2);
    expect(html).not.toContain("238");
    // v4.5 against the plain model comes first.
    expect(html.indexOf("93 blind matchups")).toBeLessThan(
      html.indexOf("78 blind matchups"),
    );
  });

  it("draws four bars per pairing, each with its count and its share", () => {
    const html = render([V45]);
    for (const label of [
      "v4.5 (ours) preferred",
      `Plain ${G} preferred`,
      "Equally good",
      "Both rejected",
    ]) {
      expect(html).toContain(label);
    }
    // 50, 9, 19 and 15 of 93.
    for (const share of ["54%", "10%", "20%", "16%"]) {
      expect(html).toContain(share);
    }
    expect(html).toContain("width:53.76");
  });

  it("with no newest system to name, opens on the first pairing listed", () => {
    const html = render(ALL, null);
    expect(html.match(/<figure/g)).toHaveLength(1);
    expect(html).toContain("726 blind matchups");
  });

  it("says so when no pairing has enough decided matchups", () => {
    const html = render([]);
    expect(html).toContain("No pairing has reached 5 decided matchups yet.");
    expect(html).not.toContain("<figure");
  });
});

describe("VerdictHeadlineCard", () => {
  const headline = {
    poolComparisons: 1136,
    poolDecided: 587,
    poolTies: 302,
    poolBothInadequate: 247,
    leaderName: `${G} + Igala RAG v3`,
    leaderWins: 253,
    leaderCommunityTaught: true,
    runnerUpName: G,
    runnerUpWins: 135,
    otherWins: 199,
    otherArms: 2,
  };
  const text = (html: string) => html.replace(/<[^>]+>/g, "");

  it("leads with the newest system's pairing when it is given one", () => {
    const html = text(
      renderToStaticMarkup(
        <VerdictHeadlineCard headline={headline} lead={V45} />,
      ),
    );
    expect(html).toContain(
      `In 93 blind matchups between v4.5 (ours) and plain ${G}, speakers preferred v4.5 50 times and the plain model 9 times.`,
    );
    // The whole-pool count is still there, second.
    expect(html.indexOf("In 93")).toBeLessThan(html.indexOf("Across all 1136"));
    expect(html).toContain("won 253 of the 587");
  });

  it("without one, reads as it always did", () => {
    const html = text(
      renderToStaticMarkup(<VerdictHeadlineCard headline={headline} />),
    );
    expect(html).toContain(
      "In 1136 blind matchups between the current systems",
    );
    expect(html).toContain("253 times out of 587");
  });
});
