/**
 * An article's plain text, cut into the sections a person can tick.
 *
 * Wikipedia's plain-text extract writes a heading on its own line between
 * equals signs (== History ==, === Early years ===) and separates paragraphs
 * with line breaks. This turns that into a list: the introduction first, then
 * each section that has prose of its own. Pure, so it is tested against
 * extracts written out by hand.
 */

/** A heading with no prose of its own: it only groups smaller sections. */
export interface SectionGroup {
  heading: string;
  level: number;
}

export interface WikiSection {
  /** Stable within one article: s0 is the introduction. */
  id: string;
  /** null for the introduction (the text above the first heading). */
  heading: string | null;
  /** 1 for a top section (== ==), 2 for a section inside it, and so on. */
  level: number;
  /**
   * The grouping headings this section is the first one under, outermost
   * first. A list of sections shows them as plain titles, so "Early years"
   * reads as part of "History" and not of whatever came before it.
   */
  under: SectionGroup[];
  paragraphs: string[];
  words: number;
}

/**
 * Sections that hold no prose worth translating: lists of sources and links.
 * A section under one of these is skipped with it.
 */
export const SKIPPED_HEADINGS: ReadonlySet<string> = new Set([
  "see also",
  "references",
  "notes",
  "footnotes",
  "citations",
  "sources",
  "bibliography",
  "further reading",
  "external links",
  "works cited",
  "explanatory notes",
  "notes and references",
  "references and notes",
  "general references",
  "gallery",
]);

const HEADING = /^\s*(={2,6})\s*(.+?)\s*\1\s*$/;

export function countWords(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

/**
 * One line of the extract, tidied. The extract drops templates and leaves the
 * punctuation that surrounded them: "Lagos ( ; Yoruba: Eko) is" and
 * "the river ( ) flows". Those leftovers go; nothing else is rewritten.
 */
export function cleanParagraph(line: string): string {
  return (
    line
      // Every kind of space to a plain one, so words are counted and split alike.
      .replace(/[  -   　\t]/g, " ")
      // Marks that carry no text.
      .replace(/[​‎‏﻿]/g, "")
      // Brackets a removed template left empty.
      .replace(/\(\s*[,;:]?\s*\)/g, "")
      // Punctuation a removed template left at the start of a bracket.
      .replace(/\(\s*[,;:]\s*/g, "(")
      .replace(/\s+([,.;:!?)])/g, "$1")
      .replace(/\(\s+/g, "(")
      .replace(/ {2,}/g, " ")
      .trim()
  );
}

/** A line with something to translate in it: at least one letter or digit. */
function hasText(line: string): boolean {
  return /[\p{L}\p{N}]/u.test(line);
}

/** Formula markup the plain-text extract cannot render. */
function isFormulaDebris(line: string): boolean {
  return line.includes("\\displaystyle") || line.includes("{\\");
}

/**
 * Cut the extract into sections. A section with no prose (a heading that only
 * groups smaller sections) is left out; the smaller sections stand on their
 * own, and the first of them carries the grouping heading in `under`.
 */
export function parseExtract(extract: string): WikiSection[] {
  const sections: WikiSection[] = [];
  let heading: string | null = null;
  let level = 0;
  let paragraphs: string[] = [];
  /** While set: inside a skipped section of this level. */
  let skipLevel: number | null = null;
  /** Headings met with no prose of their own, waiting for a section under them. */
  let groups: SectionGroup[] = [];

  const close = () => {
    if (paragraphs.length > 0) {
      sections.push({
        id: `s${sections.length}`,
        heading,
        level,
        under: groups,
        paragraphs,
        words: paragraphs.reduce((n, p) => n + countWords(p), 0),
      });
      groups = [];
    } else if (heading !== null) {
      groups.push({ heading, level });
    }
    paragraphs = [];
  };

  for (const raw of extract.replace(/\r\n?/g, "\n").split("\n")) {
    const m = HEADING.exec(raw);
    if (m) {
      const nextLevel = m[1].length - 1;
      const nextHeading = cleanParagraph(m[2]);
      if (skipLevel !== null && nextLevel > skipLevel) continue;
      // A skipped section took in nothing, and it is no grouping heading.
      if (skipLevel === null) close();
      skipLevel = null;
      // A grouping heading only holds what is deeper than itself.
      groups = groups.filter((g) => g.level < nextLevel);
      heading = nextHeading;
      level = nextLevel;
      if (SKIPPED_HEADINGS.has(nextHeading.toLowerCase())) {
        skipLevel = nextLevel;
      }
      continue;
    }
    if (skipLevel !== null) continue;
    if (isFormulaDebris(raw)) continue;
    const line = cleanParagraph(raw);
    if (line && hasText(line)) paragraphs.push(line);
  }
  if (skipLevel === null) close();
  return sections;
}

/** What a section is called in a list: its heading, or "Introduction". */
export function sectionLabel(section: WikiSection): string {
  return section.heading ?? "Introduction";
}
