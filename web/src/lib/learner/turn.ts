import { igalaTerminalContract } from "@/lib/generation-prompt-v2";
import type { GenerateArgs } from "@/lib/arena/providers";

/**
 * The learner's turn: the benchmark turn, told that it is a conversation.
 *
 * The system we measure was written for the benchmark, where every prompt is
 * a text to produce in Igala. Its system prompt says "translate the thought"
 * and its user turn ends "Give the answer itself, nothing else". Faced with a
 * learner's request ("Teach me three words I can use at the market.") it did
 * what it was told: it wrote that request in Igala. Halim, 2026-12-03: "the
 * learner view is just translating vs answering?!"
 *
 * So the learner chat keeps everything that makes the system the system (its
 * system prompt, grammar, dictionary, examples, repair round) and changes two
 * things, here and nowhere else:
 *   - the system prompt gets one more section, last, saying who is writing
 *     and that the message is to be answered, not rendered;
 *   - the last lines of the user turn, the message and the one-line contract
 *     under it, are replaced by the message marked as the learner's and a
 *     contract that asks for a reply.
 *
 * The frozen prompts are not edited: the benchmark, the researcher chat and
 * the arena still get them byte for byte (pinned by test).
 */

export const LEARNER_SYSTEM_SECTION =
  "THIS CONVERSATION\n" +
  "You are talking with a person who is learning Igala. Their message is something said TO YOU, in English or in Igala. It is never a text to put into Igala.\n" +
  "Reply to it, in Igala, the way a patient speaker would reply to a learner:\n" +
  "- They ask a question: give the answer.\n" +
  "- They ask you to teach, list, explain or tell something (words, a greeting, a proverb, a story): give the Igala words, sentences or story they asked for, as many as they asked for, each on its own line.\n" +
  "- They greet you or chat: greet or chat back.\n" +
  "- Only when they ask how to say something, or ask for a translation, is the Igala of their words the reply.\n" +
  "Never hand their own message back to them in Igala. Everything in THE METHOD, the grammar, the register and the spelling rules above applies to the Igala you write in your reply.";

/** The lines that close the learner's user turn, in place of the contract. */
export function learnerClosing(message: string): string {
  return (
    `The learner says:\n${message}\n\n` +
    "Reply to the learner in Igala only. Do what they ask, or answer what they ask. Do not translate their message unless a translation is what they ask for. Give the reply itself, nothing else."
  );
}

/**
 * Turn the arguments of a benchmark turn for `message` into a learner turn.
 * `args.userMessage` must be the turn built for exactly this message: it ends
 * with the message and the terminal contract, and that ending is what is
 * replaced. If it does not end that way the builder has changed, and this
 * throws instead of sending a turn nobody designed.
 */
export function asLearnerTurn<
  T extends Pick<GenerateArgs, "userMessage" | "systemPromptOverride">,
>(args: T, message: string): T {
  const ending = `${message}\n${igalaTerminalContract(null)}`;
  if (!args.userMessage.endsWith(ending)) {
    throw new Error("learner turn: the user turn does not end as expected");
  }
  if (!args.systemPromptOverride) {
    throw new Error("learner turn: the turn carries no system prompt");
  }
  const reference = args.userMessage.slice(
    0,
    args.userMessage.length - ending.length,
  );
  return {
    ...args,
    userMessage: reference + learnerClosing(message),
    systemPromptOverride: `${args.systemPromptOverride}\n\n${LEARNER_SYSTEM_SECTION}`,
  };
}
