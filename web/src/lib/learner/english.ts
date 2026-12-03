import type { GenerateArgs } from "@/lib/arena/providers";

/**
 * The English a learner can ask for, under any message of the learner chat.
 *
 * The model answers in Igala. A learner who cannot read the answer yet opens
 * its English; a learner who wrote in Igala can open the English of their own
 * message, to see what the model understood. Both are the same pass: one
 * Igala text in, plain English out, by the base model with nothing else in
 * the request. It is a reading aid, made by a model, and the page says so.
 */

/** The whole system prompt of the pass (sent with systemPromptExact). */
export const ENGLISH_SYSTEM =
  "You translate Igala into English for someone who is learning Igala.\n" +
  "1. Translate the text into plain, natural English, sentence by sentence, keeping its line breaks.\n" +
  "2. Keep names as they are. A part that is already English stays as it is.\n" +
  "3. When you cannot tell what a word means, write the word in square brackets and move on. Never guess.\n" +
  "4. Do not answer the text, comment on it or correct it.\n\n" +
  "Output the English only.";

/** The request: the text and one line saying what to do with it. */
export function buildEnglishTurn(text: string): GenerateArgs {
  return {
    userMessage:
      "Translate the following into English. Do not answer it. Output the English only.\n\n" +
      text.trim(),
    systemPromptOverride: ENGLISH_SYSTEM,
    systemPromptExact: true,
  };
}

/** Words that are common in English and are not Igala words. */
const ENGLISH_WORDS = new Set(
  (
    "the a an and or but is are was were be been am do does did have has had " +
    "how what when where why who which that this these those there here " +
    "i you he she it we they my your his her our their me him us them " +
    "in on at to of for from with about into over under after before " +
    "say said tell told ask give make want need know think can could would " +
    "should will please thank thanks hello hi yes not no if then so because " +
    "morning evening night today tomorrow yesterday word mean means meaning " +
    "translate english igala proverb greet greeting story name"
  ).split(" "),
);

/**
 * Whether a message reads as English, so the page does not offer "Show
 * English" under it. A guess from the words alone: a message counts as
 * English when at least a third of its words are common English words and
 * none of its letters carries an Igala mark (a dot below, ñ, a tone accent).
 * A wrong guess costs one missing or one needless button, nothing else.
 */
export function looksEnglish(text: string): boolean {
  // Decomposed, so a dotted or toned vowel shows as a base letter and a mark.
  if (/[̀-ͯ]/.test(text.normalize("NFD"))) return false;
  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  if (words.length === 0) return true;
  const english = words.filter((w) => ENGLISH_WORDS.has(w)).length;
  return english / words.length >= 1 / 3;
}
