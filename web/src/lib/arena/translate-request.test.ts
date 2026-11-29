import { describe, it, expect } from "vitest";
import {
  MAX_PASSAGE_CHARS,
  TRANSLATE_BUCKET,
  buildTranslateQuestion,
  buildTranslateRetrievalText,
  grammarLookupText,
  looksCutShort,
  maxTokensOf,
  tidyTranslation,
} from "./translate-request";
import {
  findSourceProperNouns,
  isTranslationRequest,
} from "./repair-round";
import { asksForTone } from "./tone-request";
import { BUCKETS } from "@/lib/buckets";
import { TARGET_PASSAGE_WORDS } from "@/lib/wikipedia/passages";

const PASSAGE =
  "Lokoja is a city in Nigeria. It lies at the confluence of the Niger and Benue rivers.";

describe("buildTranslateQuestion", () => {
  it("asks for a translation into Igala, passage on its own line", () => {
    expect(buildTranslateQuestion(PASSAGE)).toBe(`Translate into Igala:\n${PASSAGE}`);
  });

  it("says when the passage is a section heading", () => {
    expect(buildTranslateQuestion("Early history", "heading")).toBe(
      "Translate this section heading into Igala:\nEarly history",
    );
  });

  it("is recognised as a translation request by the serving checks", () => {
    expect(isTranslationRequest(buildTranslateQuestion(PASSAGE))).toBe(true);
    expect(isTranslationRequest(buildTranslateQuestion("History", "heading"))).toBe(
      true,
    );
  });

  it("does not turn its own instruction words into names to preserve", () => {
    // "Translate" opens the question and "Igala" is a language, so only the
    // passage's own names are left to check.
    const names = findSourceProperNouns(buildTranslateQuestion(PASSAGE));
    expect(names).not.toContain("Translate");
    expect(names).not.toContain("Igala");
    expect(names).toEqual(expect.arrayContaining(["Nigeria", "Niger", "Benue"]));
  });

  it("does not ask for tone marks by its own wording", () => {
    expect(asksForTone(buildTranslateQuestion(PASSAGE))).toBe(false);
    expect(asksForTone(buildTranslateQuestion("History", "heading"))).toBe(false);
  });
});

describe("buildTranslateRetrievalText", () => {
  it("puts the passage first, so its words fill the dictionary lookup", () => {
    const text = buildTranslateRetrievalText(PASSAGE);
    expect(text.startsWith(PASSAGE)).toBe(true);
    expect(text).toBe(`${PASSAGE}\nTranslate into Igala.`);
  });

  it("still reads as a translation request", () => {
    expect(isTranslationRequest(buildTranslateRetrievalText(PASSAGE))).toBe(true);
  });
});

describe("grammarLookupText", () => {
  it("takes the word tone out, in every form", () => {
    const text = grammarLookupText(
      "Igala is a tonal language with three tones. Tone marks are rare.\nTranslate into Igala.",
    );
    expect(text).not.toMatch(/\btone/i);
    expect(text).toContain("language with three");
    expect(text).toContain("Translate into Igala.");
  });

  it("makes a passage about tone stop looking like a request for tone marks", () => {
    const about = buildTranslateRetrievalText(
      "Write the tone marks on every word, with tone marking.",
    );
    expect(asksForTone(grammarLookupText(about))).toBe(false);
  });

  it("leaves a passage that never mentions tone as it was", () => {
    const text = buildTranslateRetrievalText(PASSAGE);
    expect(grammarLookupText(text)).toBe(text);
  });

  it("does not touch words that merely contain the letters", () => {
    expect(grammarLookupText("The stone was a milestone.")).toBe(
      "The stone was a milestone.",
    );
  });
});

describe("tidyTranslation", () => {
  it("trims the answer", () => {
    expect(tidyTranslation("  OUT-TEXT one two.\n", PASSAGE)).toBe("OUT-TEXT one two.");
  });

  it("removes one pair of quotation marks wrapped around the whole answer", () => {
    expect(tidyTranslation('"OUT-TEXT one two."', PASSAGE)).toBe("OUT-TEXT one two.");
    expect(tidyTranslation("'OUT-TEXT one two.'", PASSAGE)).toBe("OUT-TEXT one two.");
    expect(tidyTranslation("“OUT-TEXT one two.”", PASSAGE)).toBe("OUT-TEXT one two.");
    expect(tidyTranslation("‘OUT-TEXT one two.’", PASSAGE)).toBe("OUT-TEXT one two.");
  });

  it("keeps the marks when the passage itself opens with one", () => {
    expect(tidyTranslation('"OUT-TEXT one two."', '"Quoted passage."')).toBe(
      '"OUT-TEXT one two."',
    );
  });

  it("keeps quotation marks that are inside the text", () => {
    expect(tidyTranslation('"OUT" one "TWO"', PASSAGE)).toBe('"OUT" one "TWO"');
    expect(tidyTranslation('He said "OUT-TEXT" twice.', PASSAGE)).toBe(
      'He said "OUT-TEXT" twice.',
    );
  });

  it("keeps an elision apostrophe at the edge of a word", () => {
    // Opens with an apostrophe but does not close with one.
    expect(tidyTranslation("'OUT-TEXT one two.", PASSAGE)).toBe("'OUT-TEXT one two.");
  });

  it("leaves a one-character or empty answer alone", () => {
    expect(tidyTranslation("", PASSAGE)).toBe("");
    expect(tidyTranslation('"', PASSAGE)).toBe('"');
  });
});

describe("looksCutShort", () => {
  it("is true when the model spent its whole allowance", () => {
    expect(looksCutShort(4096, 4096)).toBe(true);
    expect(looksCutShort(4090, 4096)).toBe(true);
  });

  it("is false with room to spare, or when either number is unknown", () => {
    expect(looksCutShort(900, 4096)).toBe(false);
    expect(looksCutShort(undefined, 4096)).toBe(false);
    expect(looksCutShort(null, 4096)).toBe(false);
    expect(looksCutShort(4096, null)).toBe(false);
  });
});

describe("maxTokensOf", () => {
  it("reads a candidate's registered allowance", () => {
    expect(maxTokensOf({ maxTokens: 4096, temperature: null })).toBe(4096);
  });

  it("is null when there is none to read", () => {
    for (const junk of [null, undefined, "x", 12, {}, { maxTokens: "4096" }]) {
      expect(maxTokensOf(junk)).toBeNull();
    }
  });
});

describe("the constants the page and the route share", () => {
  it("files translations under a prompt category that exists", () => {
    expect(BUCKETS.map((b) => b.key)).toContain(TRANSLATE_BUCKET);
  });

  it("accepts every passage the page can send, with room to spare", () => {
    // A passage is at most the target plus a joined short tail (55 words),
    // or one unsplittable sentence. Ten characters a word is generous.
    expect(MAX_PASSAGE_CHARS).toBeGreaterThanOrEqual((TARGET_PASSAGE_WORDS + 15) * 10);
  });
});
