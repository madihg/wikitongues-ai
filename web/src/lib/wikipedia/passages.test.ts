import { describe, it, expect } from "vitest";
import {
  MAX_SENTENCE_WORDS,
  TARGET_PASSAGE_WORDS,
  packSentences,
  passagesForSections,
  passagesForText,
  passagesOfParagraph,
  splitLongSentence,
  splitSentences,
  stripFootnoteMarks,
  totalWords,
} from "./passages";
import { countWords, parseExtract } from "./sections";

/** `n` plain words, so a test can state a length without counting letters. */
const words = (n: number, w = "word") => Array.from({ length: n }, () => w).join(" ");
/** A sentence of `n` words: a capital to start it, a full stop to end it. */
const sentence = (n: number, w = "word") =>
  `${w.charAt(0).toUpperCase()}${w.slice(1)} ${words(n - 1, w)}.`;

describe("splitSentences", () => {
  it("splits at a full stop, a question mark and an exclamation mark", () => {
    expect(splitSentences("Idah is a town. Is it old? Yes! It is.")).toEqual([
      "Idah is a town.",
      "Is it old?",
      "Yes!",
      "It is.",
    ]);
  });

  it("keeps a title and a place abbreviation inside the sentence", () => {
    expect(
      splitSentences("Dr. Musa went to St. Louis in 1990. He stayed a year."),
    ).toEqual(["Dr. Musa went to St. Louis in 1990.", "He stayed a year."]);
  });

  it("keeps initials and dotted abbreviations inside the sentence", () => {
    expect(
      splitSentences("J. K. Rowling wrote it. The U.S. edition followed."),
    ).toEqual(["J. K. Rowling wrote it.", "The U.S. edition followed."]);
    expect(splitSentences("It dates from c. 1500. It is old.")).toEqual([
      "It dates from c. 1500.",
      "It is old.",
    ]);
  });

  it("does not split inside a number", () => {
    expect(splitSentences("It is 3.5 km long. It is wide.")).toEqual([
      "It is 3.5 km long.",
      "It is wide.",
    ]);
  });

  it("does not split before a lower-case word", () => {
    expect(splitSentences("The river (approx. two miles wide) is slow.")).toEqual(
      ["The river (approx. two miles wide) is slow."],
    );
  });

  it("keeps a closing quote or bracket with its sentence", () => {
    expect(splitSentences('He said "Stop." Then he left.')).toEqual([
      'He said "Stop."',
      "Then he left.",
    ]);
    expect(splitSentences("It is old (very old.) It stands.")).toEqual([
      "It is old (very old.)",
      "It stands.",
    ]);
  });

  it("starts a new sentence at a number or an opening quote", () => {
    expect(splitSentences("It ended in 1999. 2000 began well.")).toEqual([
      "It ended in 1999.",
      "2000 began well.",
    ]);
    expect(splitSentences('He left. "Why did he go?" She never knew.')).toEqual([
      "He left.",
      '"Why did he go?"',
      "She never knew.",
    ]);
    // A lower-case word after the quote continues the same sentence.
    expect(splitSentences('He left. "Why?" she asked.')).toEqual([
      "He left.",
      '"Why?" she asked.',
    ]);
  });

  it("returns the whole text when there is nothing to split", () => {
    expect(splitSentences("One sentence with no stop")).toEqual([
      "One sentence with no stop",
    ]);
    expect(splitSentences("   ")).toEqual([]);
  });

  it("loses nothing: the sentences join back into the paragraph", () => {
    const paragraph =
      'Idah is an old river port on the eastern bank of the Niger River in the middle belt region of Nigeria. It is the headquarters of the Igala Kingdom, and also the headquarters of the Idah Local Government Area. The town has "an estimated population" of 79,815 (2006 census). What does that mean? It grew.';
    expect(splitSentences(paragraph).join(" ")).toBe(paragraph);
  });
});

describe("splitLongSentence", () => {
  it("leaves a sentence of ordinary length whole", () => {
    const s = `${words(30)}, ${words(20)}.`;
    expect(splitLongSentence(s)).toEqual([s]);
  });

  it("cuts an over-long sentence at the comma nearest the middle", () => {
    const s = `${words(10, "aa")}, ${words(30, "bb")}, ${words(35, "cc")}.`;
    const parts = splitLongSentence(s);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toBe(`${words(10, "aa")}, ${words(30, "bb")},`);
    expect(parts[1]).toBe(`${words(35, "cc")}.`);
  });

  it("prefers a semicolon over a comma that is a little nearer the middle", () => {
    const s = `${words(34, "aa")}; ${words(2, "bb")}, ${words(34, "cc")}.`;
    const parts = splitLongSentence(s);
    expect(parts[0]).toBe(`${words(34, "aa")};`);
  });

  it("never leaves a crumb of fewer than eight words", () => {
    const s = `One, two, three, ${words(70)}.`;
    const parts = splitLongSentence(s);
    expect(parts).toEqual([s]);
  });

  it("stays whole when it has nowhere to cut", () => {
    const s = `${words(80)}.`;
    expect(splitLongSentence(s)).toEqual([s]);
  });

  it("cuts again when a half is still too long", () => {
    const s = `${words(50, "aa")}, ${words(50, "bb")}, ${words(50, "cc")}, ${words(50, "dd")}.`;
    const parts = splitLongSentence(s);
    expect(parts.length).toBeGreaterThanOrEqual(3);
    for (const part of parts) {
      expect(countWords(part)).toBeLessThanOrEqual(MAX_SENTENCE_WORDS);
    }
    expect(parts.join(" ")).toBe(s);
  });
});

describe("packSentences", () => {
  it("fills a passage up to the target and then starts another", () => {
    const a = `${words(25, "aa")}.`;
    const b = `${words(10, "bb")}.`;
    const c = `${words(20, "cc")}.`;
    expect(packSentences([a, b, c])).toEqual([`${a} ${b}`, c]);
  });

  it("gives a sentence longer than the target a passage of its own", () => {
    const long = `${words(50)}.`;
    expect(packSentences(["Short one.", long, "Another short one here now."])).toEqual(
      ["Short one.", `${long} Another short one here now.`],
    );
  });

  it("joins a few leftover words to the passage before", () => {
    const a = `${words(38, "aa")}.`;
    const tail = "It grew.";
    expect(packSentences([a, tail])).toEqual([`${a} ${tail}`]);
  });

  it("leaves a short tail alone when joining would make a passage too long", () => {
    const a = `${words(54, "aa")}.`;
    const tail = "It grew.";
    expect(packSentences([a, tail])).toEqual([a, tail]);
  });

  it("is empty for no sentences", () => {
    expect(packSentences([])).toEqual([]);
  });
});

describe("passagesOfParagraph", () => {
  const paragraph = [
    "Idah is a town in Kogi State, Nigeria, on the eastern bank of the Niger River.",
    "It is the headquarters of the Igala Kingdom.",
    "The town has been a centre of trade for several hundred years, and boats still cross the river every day.",
    "Farming and fishing are the main occupations of the people who live there.",
    "A bridge was proposed in 2011.",
  ].join(" ");

  it("keeps every word, in order", () => {
    expect(passagesOfParagraph(paragraph).join(" ")).toBe(paragraph);
  });

  it("makes passages of about one or two sentences", () => {
    const passages = passagesOfParagraph(paragraph);
    expect(passages.length).toBeGreaterThanOrEqual(2);
    for (const p of passages) {
      // The target, plus at most a joined short tail.
      expect(countWords(p)).toBeLessThanOrEqual(55);
    }
  });

  it("never ends a passage in the middle of a sentence", () => {
    for (const p of passagesOfParagraph(paragraph)) {
      expect(p).toMatch(/[.!?]$/);
    }
  });

  it("keeps a typical passage far under the request size limit", () => {
    for (const p of passagesOfParagraph(paragraph)) {
      expect(p.length).toBeLessThan(600);
    }
    expect(TARGET_PASSAGE_WORDS).toBeLessThanOrEqual(40);
  });
});

describe("passagesForSections", () => {
  const sections = parseExtract(
    [
      "First sentence of the lead. Second sentence of the lead.",
      "A second paragraph of the lead.",
      "",
      "== History ==",
      "The town is old.",
      "",
      "=== Early years ===",
      "Little is written.",
    ].join("\n"),
  );
  const passages = passagesForSections(sections);

  it("puts each heading before its text, as a passage of its own", () => {
    expect(passages.map((p) => [p.kind, p.text])).toEqual([
      ["text", "First sentence of the lead. Second sentence of the lead."],
      ["text", "A second paragraph of the lead."],
      ["heading", "History"],
      ["text", "The town is old."],
      ["heading", "Early years"],
      ["text", "Little is written."],
    ]);
  });

  it("numbers passages in reading order", () => {
    expect(passages.map((p) => p.id)).toEqual(["p0", "p1", "p2", "p3", "p4", "p5"]);
  });

  it("gives every paragraph and every heading its own paragraph number", () => {
    const numbers = passages.map((p) => p.paragraph);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it("keeps the depth of each heading, and none for text", () => {
    expect(passages.map((p) => p.level)).toEqual([0, 0, 1, 0, 2, 0]);
  });

  it("gives passages of one paragraph the same paragraph number", () => {
    const long = parseExtract(
      `${sentence(30, "aa")} ${sentence(30, "bb")} ${sentence(30, "cc")}`,
    );
    const cut = passagesForSections(long);
    expect(cut.length).toBeGreaterThan(1);
    expect(new Set(cut.map((p) => p.paragraph)).size).toBe(1);
  });

  it("translates only the sections it is given", () => {
    const only = passagesForSections(sections.filter((s) => s.heading === "History"));
    expect(only.map((p) => p.text)).toEqual(["History", "The town is old."]);
  });

  it("is empty for no sections", () => {
    expect(passagesForSections([])).toEqual([]);
  });
});

describe("stripFootnoteMarks", () => {
  it("removes reference numbers, letters and editor notes", () => {
    expect(
      stripFootnoteMarks(
        "The town is old.[1] It grew[12][a] quickly.[citation needed] It is large.[note 2]",
      ),
    ).toBe("The town is old. It grew quickly. It is large.");
  });

  it("leaves real brackets alone", () => {
    const text = "He wrote [sic] and the year [1999 or 2000] is unsure.";
    expect(stripFootnoteMarks(text)).toBe(text);
  });
});

describe("passagesForText", () => {
  it("treats each line as a paragraph and ignores blank lines", () => {
    const passages = passagesForText(
      "First paragraph here.\n\n\nSecond paragraph here.\r\nThird one.",
    );
    expect(passages.map((p) => [p.text, p.paragraph])).toEqual([
      ["First paragraph here.", 0],
      ["Second paragraph here.", 1],
      ["Third one.", 2],
    ]);
    expect(passages.every((p) => p.kind === "text" && p.level === 0)).toBe(true);
  });

  it("cleans what a copy from a Wikipedia page carries", () => {
    const passages = passagesForText(
      "Lagos ( ) is a city.[1] It is large.[citation needed]",
    );
    expect(passages.map((p) => p.text)).toEqual(["Lagos is a city. It is large."]);
  });

  it("drops lines with no letters or digits in them", () => {
    expect(passagesForText("***\n---\nReal text.\n   \n").map((p) => p.text)).toEqual(
      ["Real text."],
    );
  });

  it("is empty for empty text", () => {
    expect(passagesForText("")).toEqual([]);
    expect(passagesForText("  \n \n")).toEqual([]);
  });

  it("cuts a long pasted paragraph into several passages", () => {
    const text = `${sentence(30, "aa")} ${sentence(30, "bb")} ${sentence(30, "cc")}`;
    const passages = passagesForText(text);
    expect(passages.length).toBe(3);
    expect(passages.map((p) => p.text).join(" ")).toBe(text);
  });
});

describe("totalWords", () => {
  it("adds up the words of every passage, headings included", () => {
    expect(
      totalWords(passagesForText("One two three.\nFour five.")),
    ).toBe(5);
    expect(totalWords([])).toBe(0);
  });
});
