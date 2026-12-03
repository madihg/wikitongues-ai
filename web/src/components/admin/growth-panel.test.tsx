import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

import { GrowthPanel } from "./growth-panel";
import { NOTHING, firstDay, fromParams, type GrowthDay } from "@/lib/admin/growth";

const text = (html: string) =>
  html
    .replace(/<(script|style)[^>]*>.*?<\/\1>/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

const DAYS: GrowthDay[] = [
  { ...NOTHING, day: "2026-10-20", answers: 3, answerWords: 40 },
  { ...NOTHING, day: "2026-11-03", answers: 2, answerWords: 25, corrections: 1, correctionWords: 5 },
  { ...NOTHING, day: "2026-11-10", igalaClips: 2, igalaMs: 90_000, englishClips: 1, englishMs: 30_000 },
  { ...NOTHING, day: "2026-12-01", igalaClips: 1, igalaMs: 60_000 },
];
const TODAY = "2026-12-01";

const render = (params: Record<string, string>, speech = true, days = DAYS) =>
  renderToStaticMarkup(
    <GrowthPanel
      days={days}
      today={TODAY}
      initial={fromParams(params, firstDay(days, TODAY), TODAY)}
      speech={speech}
    />,
  );

describe("GrowthPanel", () => {
  it("opens on this month, week by week, with both cards", () => {
    const html = render({});
    const t = text(html);
    expect(t).toContain("Text and speech added");
    expect(t).toContain("Week by week, Monday to Sunday.");
    expect(t).toContain("0 words written");
    expect(t).toContain("1 minute recorded");
    // One week has begun; the four to come cannot be opened.
    expect(html.match(/aria-label="[^"]*: not yet\."/g)).toHaveLength(8);
  });

  it("says what a month added and what it is set against", () => {
    const t = text(render({ added: "2026-11" }));
    expect(t).toContain("30 words written");
    expect(t).toContain("-25% against 40 words in October.");
    expect(t).toContain("Own answers: 25 words in 2 answers");
    expect(t).toContain("Corrections: 5 words in 1 correction");
    expect(t).toContain("2 minutes recorded");
    expect(t).toContain("Nothing in October.");
    expect(t).toContain("Igala: 1.5 min in 2 clips");
    expect(t).toContain("English: 0.5 min in 1 clip");
  });

  it("gives every bar a name a screen reader can say, and a table", () => {
    const html = render({ added: "2026-11" });
    expect(html).toContain(
      'aria-label="2 to 8 Nov: 30 words. Press to see its days."',
    );
    expect(html).toContain('aria-label="9 to 15 Nov: 2 min. Press to see its days."');
    expect(html.match(/<table/g)).toHaveLength(2);
    // Each hidden table sits in a positioned box, or it would stretch the
    // document past the window and let the whole app scroll away.
    expect(html.match(/<div class="relative mt-3">/g)).toHaveLength(2);
  });

  it("shows a picked day in the headline and marks its bar", () => {
    const html = render({ day: "2026-11-03" });
    const t = text(html);
    expect(t).toContain("Tue 3 Nov 2026 is picked.");
    expect(t).toContain("30 words written");
    expect(html).toMatch(/aria-pressed="true"[^>]*aria-label="Tue 3 Nov 2026: 30 words\. Press to clear it\."/);
  });

  it("leaves speech out altogether when the lab is off", () => {
    const t = text(render({ added: "2026-11" }, false));
    expect(t).toContain("Text added");
    expect(t).not.toContain("Speech");
    expect(t).not.toContain("minutes recorded");
    expect(t).not.toContain("clip");
  });

  it("draws an empty record without dividing by nothing", () => {
    const t = text(render({}, true, []));
    expect(t).toContain("0 words written");
    expect(t).toContain("Nothing was added in this period.");
    expect(t).not.toContain("NaN");
  });
});
