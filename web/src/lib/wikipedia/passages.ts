import { cleanParagraph, countWords, type WikiSection } from "./sections";

/**
 * An article, cut into the passages that are translated one request each.
 *
 * WHY SMALL PASSAGES
 * ------------------
 * Our system looks up the passage's English words in the Igala dictionary
 * before the model writes, and it reads at most forty content words and
 * serves at most twenty dictionary lines per request (retrieval-v2.ts). A
 * whole paragraph in one request would get the dictionary for its first
 * sentence and nothing for the rest. One or two sentences per request gives
 * every sentence its own lookup. It also keeps each answer short, well under
 * the model's output limit, and lets the page show progress sentence by
 * sentence instead of one long wait.
 *
 * A passage never crosses a paragraph, so the translation can be put back
 * together with the article's own paragraphs.
 */

/** A passage is filled up to this many words: most are one or two sentences. */
export const TARGET_PASSAGE_WORDS = 40;
/** A single sentence longer than this is cut at a clause. */
export const MAX_SENTENCE_WORDS = 60;
/** A last passage shorter than this joins the one before it, */
const SHORT_TAIL_WORDS = 8;
/** as long as the two together stay under this. */
const MERGED_TAIL_MAX_WORDS = 55;

export interface Passage {
  /** p0, p1, ... in reading order. */
  id: string;
  kind: "heading" | "text";
  /** The English to translate. */
  text: string;
  /** Text passages of one paragraph share this number; a heading has its own. */
  paragraph: number;
  /** For a heading: 1 for a top section, 2 for one inside it. 0 for text. */
  level: number;
}

/**
 * Words that end in a full stop without ending a sentence. Lower case, no
 * final stop. Not exhaustive: a missed one only makes a passage end early,
 * and an extra one only makes two sentences travel together.
 */
const ABBREVIATIONS: ReadonlySet<string> = new Set([
  "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "mt", "ft", "fr",
  "vs", "etc", "cf", "ca", "approx", "no", "nos", "vol", "vols", "fig",
  "figs", "gen", "col", "lt", "capt", "sgt", "maj", "cmdr", "adm", "rev",
  "hon", "gov", "sen", "rep", "pres", "inc", "ltd", "co", "corp", "bros",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct",
  "nov", "dec", "al", "ed", "eds", "trans", "pp", "est", "lit", "viz",
  "op", "cit", "ibid", "dept", "univ", "km", "sq", "mi", "kg", "cm", "mm",
]);

/** Does the text before a full stop end in an abbreviation or an initial? */
function endsWithAbbreviation(before: string): boolean {
  const last = before.split(/\s+/).pop() ?? "";
  const token = last.replace(/^[("'“‘[]+/, "");
  if (!token) return false;
  // An initial: "J. K. Rowling", "c. 1500".
  if (/^\p{L}$/u.test(token)) return true;
  // A dotted abbreviation: "U.S.", "e.g.", "Ph.D.".
  if (/^(\p{L}{1,3}\.)+\p{L}{1,3}$/u.test(token)) return true;
  return ABBREVIATIONS.has(token.toLowerCase());
}

/** Can a sentence begin with this character? Lower case means it cannot. */
function startsSentence(ch: string): boolean {
  return ch === "" || /[\p{Lu}\p{Lt}\p{N}"'“‘(\[]/u.test(ch);
}

/**
 * Split a paragraph into sentences. A sentence ends at . ! ? (with any
 * closing quote or bracket), followed by a space and something a sentence
 * can begin with, unless the stop belongs to an abbreviation or an initial.
 */
export function splitSentences(paragraph: string): string[] {
  const out: string[] = [];
  let start = 0;
  const boundary = /([.!?…]+)(["'”’)\]]*)\s+/gu;
  let m: RegExpExecArray | null;
  while ((m = boundary.exec(paragraph)) !== null) {
    const end = m.index + m[1].length + m[2].length;
    if (!startsSentence(paragraph.charAt(boundary.lastIndex))) continue;
    if (m[1] === "." && endsWithAbbreviation(paragraph.slice(start, m.index)))
      continue;
    const sentence = paragraph.slice(start, end).trim();
    if (sentence) out.push(sentence);
    start = boundary.lastIndex;
  }
  const tail = paragraph.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

/**
 * Cut one over-long sentence at a clause: a semicolon if there is one near
 * the middle, else a comma or a dash. Each half must keep at least eight
 * words, so a list of names is not broken into crumbs. A sentence with no
 * such place stays whole.
 */
export function splitLongSentence(
  sentence: string,
  max: number = MAX_SENTENCE_WORDS,
): string[] {
  if (countWords(sentence) <= max) return [sentence];
  const total = countWords(sentence);
  let best: { at: number; score: number } | null = null;
  const clause = /(;|,|:| [–—-])\s+/g;
  let m: RegExpExecArray | null;
  while ((m = clause.exec(sentence)) !== null) {
    const at = clause.lastIndex;
    const left = countWords(sentence.slice(0, at));
    const right = total - left;
    if (left < SHORT_TAIL_WORDS || right < SHORT_TAIL_WORDS) continue;
    // Closest to the middle wins; a semicolon is worth four words of distance.
    const score = Math.abs(left - right) - (m[1] === ";" ? 4 : 0);
    if (best === null || score < best.score) best = { at, score };
  }
  if (best === null) return [sentence];
  return [
    ...splitLongSentence(sentence.slice(0, best.at).trim(), max),
    ...splitLongSentence(sentence.slice(best.at).trim(), max),
  ];
}

/** Fill passages with whole sentences, up to the target, in order. */
export function packSentences(
  sentences: string[],
  target: number = TARGET_PASSAGE_WORDS,
): string[] {
  const out: string[] = [];
  let current: string[] = [];
  let words = 0;
  for (const s of sentences) {
    const n = countWords(s);
    if (current.length > 0 && words + n > target) {
      out.push(current.join(" "));
      current = [];
      words = 0;
    }
    current.push(s);
    words += n;
  }
  if (current.length > 0) out.push(current.join(" "));
  // A few words left over on their own read badly out of context.
  if (out.length >= 2) {
    const tail = out[out.length - 1];
    const prev = out[out.length - 2];
    if (
      countWords(tail) < SHORT_TAIL_WORDS &&
      countWords(prev) + countWords(tail) <= MERGED_TAIL_MAX_WORDS
    ) {
      out.splice(out.length - 2, 2, `${prev} ${tail}`);
    }
  }
  return out;
}

/** One paragraph, as the passages it is translated in. */
export function passagesOfParagraph(paragraph: string): string[] {
  return packSentences(
    splitSentences(paragraph).flatMap((s) => splitLongSentence(s)),
  );
}

/** The chosen sections, in order: each heading, then its paragraphs. */
export function passagesForSections(sections: WikiSection[]): Passage[] {
  const out: Passage[] = [];
  let paragraph = 0;
  const push = (kind: Passage["kind"], text: string, level: number) =>
    out.push({ id: `p${out.length}`, kind, text, paragraph, level });
  for (const section of sections) {
    if (section.heading) {
      push("heading", section.heading, Math.max(1, section.level));
      paragraph += 1;
    }
    for (const para of section.paragraphs) {
      for (const text of passagesOfParagraph(para)) push("text", text, 0);
      paragraph += 1;
    }
  }
  return out;
}

/**
 * The little marks a page copied out of Wikipedia carries: [1], [a],
 * [citation needed]. They are not part of the sentence.
 */
export function stripFootnoteMarks(text: string): string {
  return text.replace(
    /\[(?:\d{1,3}|[a-z]|note \d+|nb \d+|citation needed|clarification needed|better source needed|when\?|who\?|where\?|according to whom\?)\]/gi,
    "",
  );
}

/** Pasted text: every line is a paragraph, blank lines are ignored. */
export function passagesForText(text: string): Passage[] {
  const out: Passage[] = [];
  let paragraph = 0;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = cleanParagraph(stripFootnoteMarks(raw));
    if (!line || !/[\p{L}\p{N}]/u.test(line)) continue;
    for (const t of passagesOfParagraph(line)) {
      out.push({
        id: `p${out.length}`,
        kind: "text",
        text: t,
        paragraph,
        level: 0,
      });
    }
    paragraph += 1;
  }
  return out;
}

/** Words across passages, for the size shown before a run starts. */
export function totalWords(passages: Passage[]): number {
  return passages.reduce((n, p) => n + countWords(p.text), 0);
}
