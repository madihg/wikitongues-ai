import { describe, it, expect } from "vitest";
import {
  cleanParagraph,
  countWords,
  parseExtract,
  sectionLabel,
} from "./sections";

/** An extract the way Wikipedia's API writes one. */
const EXTRACT = [
  "Idah is a town in Kogi State, Nigeria. It sits on the eastern bank of the Niger River.",
  "It is the seat of the kingdom.",
  "",
  "",
  "== History ==",
  "The town is old.",
  "",
  "",
  "=== Early years ===",
  "Little is written about them.",
  "",
  "",
  "== Economy ==",
  "",
  "",
  "=== Farming ===",
  "Yams are grown.",
  "",
  "",
  "== See also ==",
  "Lokoja",
  "",
  "",
  "== References ==",
  "",
  "",
  "=== Sources ===",
  "A book.",
  "",
  "",
  "== Climate ==",
  "It is warm.",
].join("\n");

describe("parseExtract", () => {
  const sections = parseExtract(EXTRACT);

  it("puts the introduction first, with no heading", () => {
    expect(sections[0]).toMatchObject({
      id: "s0",
      heading: null,
      level: 0,
      paragraphs: [
        "Idah is a town in Kogi State, Nigeria. It sits on the eastern bank of the Niger River.",
        "It is the seat of the kingdom.",
      ],
    });
    expect(sectionLabel(sections[0])).toBe("Introduction");
  });

  it("lists each section that has prose, with its depth", () => {
    expect(sections.map((s) => [s.heading, s.level])).toEqual([
      [null, 0],
      ["History", 1],
      ["Early years", 2],
      ["Farming", 2],
      ["Climate", 1],
    ]);
  });

  it("leaves out a heading that only groups smaller sections", () => {
    expect(sections.map((s) => s.heading)).not.toContain("Economy");
  });

  it("keeps that heading as the title its first smaller section sits under", () => {
    const under = (heading: string) =>
      sections.find((s) => s.heading === heading)?.under;
    expect(under("Farming")).toEqual([{ heading: "Economy", level: 1 }]);
    // A section with prose of its own is a section, not a title above one.
    expect(under("Early years")).toEqual([]);
    // Nor is a list of sources, for the section that follows it.
    expect(under("Climate")).toEqual([]);
    expect(sections[0].under).toEqual([]);
  });

  it("gives that title to the first section under it only", () => {
    const s = parseExtract(
      [
        "== Economy ==",
        "=== Farming ===",
        "Yams are grown.",
        "=== Climate ===",
        "It is warm.",
      ].join("\n"),
    );
    expect(s.map((x) => [x.heading, x.under.map((g) => g.heading)])).toEqual([
      ["Farming", ["Economy"]],
      ["Climate", []],
    ]);
  });

  it("lists the titles above a section from the outside in", () => {
    const s = parseExtract(
      [
        "== Economy ==",
        "=== Farming ===",
        "==== Early years ====",
        "Yams are grown.",
      ].join("\n"),
    );
    expect(s).toHaveLength(1);
    expect(s[0].under).toEqual([
      { heading: "Economy", level: 1 },
      { heading: "Farming", level: 2 },
    ]);
  });

  it("an empty section with nothing under it is no title for the next one", () => {
    const s = parseExtract(
      [
        "== Economy ==",
        "=== Farming ===",
        "== Climate ==",
        "It is warm.",
      ].join("\n"),
    );
    expect(s.map((x) => [x.heading, x.under])).toEqual([["Climate", []]]);
  });

  it("a skipped list inside a group does not hide the group's title", () => {
    const s = parseExtract(
      [
        "== History ==",
        "=== References ===",
        "A book.",
        "=== Early years ===",
        "The town is old.",
      ].join("\n"),
    );
    expect(s.map((x) => [x.heading, x.under])).toEqual([
      ["Early years", [{ heading: "History", level: 1 }]],
    ]);
  });

  it("leaves out the lists of sources and links, and what sits under them", () => {
    const headings = sections.map((s) => s.heading);
    for (const gone of ["See also", "References", "Sources"]) {
      expect(headings).not.toContain(gone);
    }
    // A real section after them is kept.
    expect(headings).toContain("Climate");
  });

  it("counts the words of each section", () => {
    expect(sections[0].words).toBe(25);
    expect(sections.find((s) => s.heading === "Climate")?.words).toBe(3);
  });

  it("gives every section its own id, in order", () => {
    expect(sections.map((s) => s.id)).toEqual(["s0", "s1", "s2", "s3", "s4"]);
  });

  it("an article that is one paragraph is one section", () => {
    expect(parseExtract("Just this.")).toHaveLength(1);
  });

  it("an empty or heading-only extract has nothing to translate", () => {
    expect(parseExtract("")).toEqual([]);
    expect(parseExtract("== References ==\nA book.")).toEqual([]);
  });

  it("reads Windows line endings", () => {
    expect(
      parseExtract("One.\r\n\r\n== Two ==\r\nThree.").map((s) => s.heading),
    ).toEqual([null, "Two"]);
  });

  it("drops formula debris the plain text cannot show", () => {
    const s = parseExtract(
      "The area is given below.\n  {\\displaystyle A=\\pi r^{2}}\nIt is large.",
    );
    expect(s[0].paragraphs).toEqual(["The area is given below.", "It is large."]);
  });
});

describe("cleanParagraph", () => {
  it("removes the brackets a dropped template leaves empty", () => {
    expect(cleanParagraph("Lagos ( ) is a city.")).toBe("Lagos is a city.");
    expect(cleanParagraph("Lagos (; Yoruba: Eko) is a city.")).toBe(
      "Lagos (Yoruba: Eko) is a city.",
    );
    expect(cleanParagraph("Lagos ( , ) is a city.")).toBe("Lagos is a city.");
  });

  it("turns every kind of space into a plain one", () => {
    expect(cleanParagraph("10 km north\tof  town")).toBe(
      "10 km north of town",
    );
  });

  it("leaves ordinary brackets and punctuation alone", () => {
    const text = "Idah (population 79,815) is old; it is, by most accounts, calm.";
    expect(cleanParagraph(text)).toBe(text);
  });
});

describe("countWords", () => {
  it("counts by spaces, and nothing for blank text", () => {
    expect(countWords("one two  three")).toBe(3);
    expect(countWords("   ")).toBe(0);
  });
});
