import { interwikiPrefix, type WikipediaHost } from "./source";
import type { Passage } from "./passages";

/**
 * Putting the translated passages back together, ready to paste.
 *
 * Two shapes. Plain text, for anywhere. And wikitext, for the edit box of
 * Igala Wikipedia: the same paragraphs, with each heading between the equals
 * signs Wikipedia uses. A passage that has no translation yet is left out
 * and counted, so the page can say how many are missing instead of pasting a
 * gap nobody notices.
 */

export interface Assembled {
  text: string;
  /** Passages with no translation: left out of `text`. */
  missing: number;
}

/** A translation, by passage id. Absent or blank means not translated. */
export type Translations = Readonly<Record<string, string | undefined>>;

interface Block {
  kind: "heading" | "text";
  level: number;
  text: string;
}

/** Headings stay single; text passages of one paragraph become one block. */
function toBlocks(
  passages: readonly Passage[],
  translations: Translations,
): { blocks: Block[]; missing: number } {
  const blocks: Block[] = [];
  let missing = 0;
  let openParagraph: number | null = null;
  for (const p of passages) {
    // One line per passage: a line break inside a translation would split
    // the paragraph when it is pasted.
    const t = (translations[p.id] ?? "").replace(/\s*\n+\s*/g, " ").trim();
    if (!t) {
      missing += 1;
      continue;
    }
    if (p.kind === "heading") {
      blocks.push({ kind: "heading", level: p.level, text: t });
      openParagraph = null;
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last && last.kind === "text" && openParagraph === p.paragraph) {
      last.text = `${last.text} ${t}`;
    } else {
      blocks.push({ kind: "text", level: 0, text: t });
      openParagraph = p.paragraph;
    }
  }
  return { blocks, missing };
}

/** Paragraphs separated by a blank line; a heading is a line of its own. */
export function assemblePlainText(
  passages: readonly Passage[],
  translations: Translations,
): Assembled {
  const { blocks, missing } = toBlocks(passages, translations);
  return { text: blocks.map((b) => b.text).join("\n\n"), missing };
}

/**
 * The same, as wikitext. A top section is == Heading ==, one inside it is
 * === Heading ===, exactly as the source article wrote them.
 */
export function assembleWikitext(
  passages: readonly Passage[],
  translations: Translations,
): Assembled {
  const { blocks, missing } = toBlocks(passages, translations);
  const text = blocks
    .map((b) => {
      if (b.kind !== "heading") return b.text;
      const marks = "=".repeat(Math.min(6, Math.max(2, b.level + 1)));
      return `${marks} ${b.text} ${marks}`;
    })
    .join("\n\n");
  return { text, missing };
}

/**
 * The edit summary Wikipedia asks for when an article is translated from
 * another language edition: it credits the authors of the source through its
 * history, which the licence (CC BY-SA) requires. The wording is the one on
 * Wikipedia's own help page for translations.
 */
export function translationEditSummary(
  host: WikipediaHost,
  title: string,
): string {
  const edition =
    host === "simple.wikipedia.org" ? "Simple English" : "English";
  return `Content in this edit is translated from the existing ${edition} Wikipedia article at [[:${interwikiPrefix(host)}:${title}]]; see its history for attribution.`;
}
