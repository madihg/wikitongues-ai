/**
 * The request the Translate Wikipedia tab makes for one passage.
 *
 * Both columns get the SAME question, so what differs on screen is only what
 * our system adds around it. The base model receives the question alone. Our
 * system receives it through the same assembly the chat and the benchmark
 * use (retrieval-v4.ts, grammar-block.ts, buildV4FamilyTurn, the repair
 * round), so a translation here is our measured system at work, not a new
 * one built for this page.
 *
 * Pure: the wording and the three small adjustments below are tested without
 * a database or a model.
 */

/** A passage is one or two sentences; this bounds what one request can cost. */
export const MAX_PASSAGE_CHARS = 1500;

/**
 * The community's translated sentences are filed under this prompt category
 * ("Translate '...' into Igala."). Naming it makes the examples the model is
 * shown before it writes mostly translations, ranked by how close their
 * English is to the passage: the right demonstration for this job.
 */
export const TRANSLATE_BUCKET = "grammar_tone";

export type PassageKind = "heading" | "text";

/**
 * What the model is asked. The wording follows the community's own
 * translation prompts, so the question looks like the examples above it.
 * The word "Translate" also switches on the two translation rules of the
 * serving path: parallel sentence examples are served, and every name in the
 * passage must come back unchanged (repair-round.ts, isTranslationRequest).
 */
export function buildTranslateQuestion(
  passage: string,
  kind: PassageKind = "text",
): string {
  return kind === "heading"
    ? `Translate this section heading into Igala:\n${passage}`
    : `Translate into Igala:\n${passage}`;
}

/**
 * What the lookups read. The passage comes FIRST: the dictionary lookup takes
 * the first forty content words in order and serves twenty lines, so the
 * passage's own words must not queue behind the instruction's. The closing
 * instruction keeps the text recognisable as a translation request to the
 * parallel-examples gate (wantsStructureExamples).
 */
export function buildTranslateRetrievalText(passage: string): string {
  return `${passage}\nTranslate into Igala.`;
}

/**
 * The same text for the grammar-notes lookup, with the word "tone" taken out.
 *
 * The serving path treats a question that mentions tone as a request for
 * tone marks (asksForTone): right for a chat question, wrong here. An article
 * about a tonal language says "tone" in its own text, and that passage would
 * come back tone-marked between neighbours that are not. Wikipedia text is
 * written the way the community writes, without tone marks, throughout.
 */
export function grammarLookupText(retrievalText: string): string {
  return retrievalText.replace(/\btone\w*/gi, " ").replace(/ {2,}/g, " ");
}

const QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ["“", "”"],
  ["‘", "’"],
];

/**
 * Tidy what came back. The community examples quote their source sentence,
 * and a model sometimes answers in kind, wrapping the whole translation in
 * quotation marks the passage never had. One pair around the whole answer is
 * removed; quotation marks inside the text are left alone.
 */
export function tidyTranslation(output: string, passage: string): string {
  const text = output.trim();
  if (text.length < 2) return text;
  const passageStart = passage.trim().charAt(0);
  for (const [open, close] of QUOTE_PAIRS) {
    if (!text.startsWith(open) || !text.endsWith(close)) continue;
    if (passageStart === open) return text;
    const inner = text.slice(open.length, text.length - close.length);
    if (inner.includes(open) || inner.includes(close)) return text;
    return inner.trim();
  }
  return text;
}

/**
 * The model spent its whole output allowance: the text may stop mid-sentence.
 * The allowance covers the model's reasoning as well as its answer, so this
 * can happen on a passage that looks short.
 */
export function looksCutShort(
  tokensOut: number | null | undefined,
  maxTokens: number | null,
): boolean {
  return (
    typeof tokensOut === "number" &&
    maxTokens !== null &&
    tokensOut >= maxTokens - 8
  );
}

/** A candidate's registered output allowance, when it has one. */
export function maxTokensOf(decodingParams: unknown): number | null {
  if (typeof decodingParams !== "object" || decodingParams === null) return null;
  const v = (decodingParams as Record<string, unknown>).maxTokens;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
