import { describe, it, expect } from "vitest";
import { buildEnglishTurn, ENGLISH_SYSTEM, looksEnglish } from "./english";

describe("looksEnglish", () => {
  it("says yes to plain English questions", () => {
    for (const t of [
      "How do I greet an elder in the morning?",
      "Tell me a proverb about patience.",
      "what does this word mean",
      "Thank you!",
    ]) {
      expect(looksEnglish(t), t).toBe(true);
    }
  });

  it("says no to text with a dotted vowel, a tone accent or ñ", () => {
    // Made-up strings: only the marks matter here.
    for (const t of ["the ẹ of it", "what is ó", "name ñ"]) {
      expect(looksEnglish(t), t).toBe(false);
    }
  });

  it("says no to unmarked words that are not English", () => {
    expect(looksEnglish("abc defg hijk lmnop")).toBe(false);
  });

  it("offers nothing for a message with no words", () => {
    expect(looksEnglish("123 ?")).toBe(true);
  });
});

describe("buildEnglishTurn", () => {
  it("sends the text with the exact system prompt and nothing else", () => {
    const turn = buildEnglishTurn("  abc  ");
    expect(turn.systemPromptOverride).toBe(ENGLISH_SYSTEM);
    expect(turn.systemPromptExact).toBe(true);
    expect(turn.userMessage.endsWith("\n\nabc")).toBe(true);
    expect(turn.goldExamples).toBeUndefined();
    expect(turn.ragContext).toBeUndefined();
    expect(turn.conversationHistory).toBeUndefined();
  });
});
