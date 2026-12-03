import { describe, expect, it } from "vitest";
import {
  buildV4FamilyTurn,
  systemPromptForVersion,
} from "@/lib/arena/frozen-exam";
import { igalaTerminalContract } from "@/lib/generation-prompt-v2";
import {
  asLearnerTurn,
  LEARNER_SYSTEM_SECTION,
  learnerClosing,
} from "./turn";

const retrieval = {
  dictionaryBlock: "DICTIONARY\nword = word",
  parallelBlock: "EXAMPLES\none = one",
  correctionsBlock: "",
  exampleTurns: [],
  contextIds: [],
  leakReport: {},
} as unknown as Parameters<typeof buildV4FamilyTurn>[2];

const MESSAGE = "Teach me three words I can use at the market.";

describe("asLearnerTurn", () => {
  const turn = buildV4FamilyTurn(
    "rag-v4-5",
    { text: MESSAGE, bucket: null },
    retrieval,
    { grammarBlock: "GRAMMAR\na rule" },
  );
  const learner = asLearnerTurn(turn.args, MESSAGE);

  it("keeps the reference material and replaces only the closing lines", () => {
    const ending = `${MESSAGE}\n${igalaTerminalContract(null)}`;
    const reference = turn.args.userMessage.slice(
      0,
      turn.args.userMessage.length - ending.length,
    );
    expect(reference).toContain("DICTIONARY");
    expect(reference).toContain("GRAMMAR");
    expect(learner.userMessage).toBe(reference + learnerClosing(MESSAGE));
    expect(learner.userMessage).not.toContain(igalaTerminalContract(null));
  });

  it("marks the message as the learner's and asks for a reply, not a rendering", () => {
    expect(learner.userMessage).toContain(`The learner says:\n${MESSAGE}`);
    expect(learner.userMessage).toMatch(/Do not translate their message/);
    expect(learner.userMessage).toMatch(/in Igala only/);
  });

  it("adds its section after the whole system prompt of the version", () => {
    const base = systemPromptForVersion("rag-v4-5");
    expect(learner.systemPromptOverride).toBe(
      `${base}\n\n${LEARNER_SYSTEM_SECTION}`,
    );
  });

  it("leaves the benchmark turn and the frozen prompt untouched", () => {
    expect(turn.args.userMessage.endsWith(igalaTerminalContract(null))).toBe(
      true,
    );
    expect(turn.args.systemPromptOverride).toBe(
      systemPromptForVersion("rag-v4-5"),
    );
    expect(systemPromptForVersion("rag-v4-5")).not.toContain(
      "THIS CONVERSATION",
    );
  });

  it("keeps everything else the turn carried", () => {
    expect(learner.goldExamples).toBe(turn.args.goldExamples);
  });

  it("refuses a turn that was not built for this message", () => {
    expect(() => asLearnerTurn(turn.args, "Another message")).toThrow();
    expect(() =>
      asLearnerTurn({ ...turn.args, systemPromptOverride: undefined }, MESSAGE),
    ).toThrow();
  });
});
