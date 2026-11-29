import { describe, it, expect } from "vitest";
import {
  assemblePlainText,
  assembleWikitext,
  translationEditSummary,
} from "./copy-out";
import type { Passage } from "./passages";

/**
 * Placeholders stand in for translated text: this file must never hold a
 * real Igala sentence (the repository is public, the benchmark is not).
 */
const passages: Passage[] = [
  { id: "p0", kind: "text", text: "Lead one.", paragraph: 0, level: 0 },
  { id: "p1", kind: "text", text: "Lead two.", paragraph: 0, level: 0 },
  { id: "p2", kind: "text", text: "Second paragraph.", paragraph: 1, level: 0 },
  { id: "p3", kind: "heading", text: "History", paragraph: 2, level: 1 },
  { id: "p4", kind: "text", text: "It is old.", paragraph: 3, level: 0 },
  { id: "p5", kind: "heading", text: "Early years", paragraph: 4, level: 2 },
  { id: "p6", kind: "text", text: "Little is written.", paragraph: 5, level: 0 },
];

const all = {
  p0: "OUT-A.",
  p1: "OUT-B.",
  p2: "OUT-C.",
  p3: "OUT-HEADING",
  p4: "OUT-D.",
  p5: "OUT-SUBHEADING",
  p6: "OUT-E.",
};

describe("assemblePlainText", () => {
  it("joins the passages of one paragraph and separates paragraphs by a blank line", () => {
    expect(assemblePlainText(passages, all)).toEqual({
      text: [
        "OUT-A. OUT-B.",
        "OUT-C.",
        "OUT-HEADING",
        "OUT-D.",
        "OUT-SUBHEADING",
        "OUT-E.",
      ].join("\n\n"),
      missing: 0,
    });
  });

  it("leaves out what is not translated, and counts it", () => {
    const some = { ...all, p1: undefined, p3: "  ", p6: "" };
    const out = assemblePlainText(passages, some);
    expect(out.missing).toBe(3);
    expect(out.text).toBe(
      ["OUT-A.", "OUT-C.", "OUT-D.", "OUT-SUBHEADING"].join("\n\n"),
    );
  });

  it("still joins a paragraph around a missing middle passage", () => {
    const three: Passage[] = [
      { id: "a", kind: "text", text: "1", paragraph: 0, level: 0 },
      { id: "b", kind: "text", text: "2", paragraph: 0, level: 0 },
      { id: "c", kind: "text", text: "3", paragraph: 0, level: 0 },
    ];
    expect(assemblePlainText(three, { a: "OUT-A.", c: "OUT-C." })).toEqual({
      text: "OUT-A. OUT-C.",
      missing: 1,
    });
  });

  it("does not glue two paragraphs together when the heading between them is missing", () => {
    const out = assemblePlainText(passages, { p2: "OUT-C.", p4: "OUT-D." });
    expect(out.text).toBe("OUT-C.\n\nOUT-D.");
  });

  it("flattens a line break inside one translation", () => {
    expect(
      assemblePlainText(passages.slice(0, 1), { p0: "OUT-A,\n  OUT-B." }).text,
    ).toBe("OUT-A, OUT-B.");
  });

  it("is empty when nothing is translated", () => {
    expect(assemblePlainText(passages, {})).toEqual({ text: "", missing: 7 });
    expect(assemblePlainText([], {})).toEqual({ text: "", missing: 0 });
  });
});

describe("assembleWikitext", () => {
  it("writes each heading between equals signs, by its depth", () => {
    expect(assembleWikitext(passages, all).text).toBe(
      [
        "OUT-A. OUT-B.",
        "OUT-C.",
        "== OUT-HEADING ==",
        "OUT-D.",
        "=== OUT-SUBHEADING ===",
        "OUT-E.",
      ].join("\n\n"),
    );
  });

  it("counts the same missing passages as the plain text", () => {
    const some = { p0: "OUT-A." };
    expect(assembleWikitext(passages, some).missing).toBe(
      assemblePlainText(passages, some).missing,
    );
  });

  it("never writes fewer than two or more than six equals signs", () => {
    const odd: Passage[] = [
      { id: "a", kind: "heading", text: "A", paragraph: 0, level: 0 },
      { id: "b", kind: "heading", text: "B", paragraph: 1, level: 9 },
    ];
    expect(assembleWikitext(odd, { a: "OUT-A", b: "OUT-B" }).text).toBe(
      "== OUT-A ==\n\n====== OUT-B ======",
    );
  });
});

describe("translationEditSummary", () => {
  it("credits the English article with an interwiki link", () => {
    expect(translationEditSummary("en.wikipedia.org", "Benue River")).toBe(
      "Content in this edit is translated from the existing English Wikipedia article at [[:en:Benue River]]; see its history for attribution.",
    );
  });

  it("names Simple English Wikipedia when that is the source", () => {
    expect(translationEditSummary("simple.wikipedia.org", "Nigeria")).toBe(
      "Content in this edit is translated from the existing Simple English Wikipedia article at [[:simple:Nigeria]]; see its history for attribution.",
    );
  });
});
