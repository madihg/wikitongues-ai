import { describe, it, expect } from "vitest";
import {
  MAX_COMPARE_MODELS,
  addCompare,
  armParts,
  groupPicker,
  plainSibling,
  defaultChatSelection,
  partitionPicker,
  rankChatCandidates,
  removeModel,
  selectOnly,
  type PickerCandidate,
} from "./chat-picker";

function cand(
  slug: string,
  name: string,
  kind = "rag",
  versionLabel: string | null = null,
): PickerCandidate {
  return {
    slug,
    name,
    kind,
    ragEnabled: kind === "rag",
    approach: kind === "baseline" ? "untouched" : "retrieval v4",
    versionLabel,
  };
}

// Registry order is deliberately NOT score order, so any test that finds the
// leader first proves the sort did it, not the input.
const FIELD: PickerCandidate[] = [
  cand("a-rag-v2", "A + RAG v2", "rag", "rag-v2"),
  cand("b-rag-v4", "B + RAG v4", "rag", "rag-v4"),
  cand("c-baseline", "Plain C", "baseline"),
  cand("d-sft", "D fine-tune", "sft"),
  cand("e-rag-v3", "E + RAG v3", "rag", "rag-v3"),
];

const SCORES = new Map<string, number | null>([
  ["A + RAG v2", 61.2],
  ["B + RAG v4", 92.7],
  ["Plain C", 12.4],
  ["D fine-tune", 74.9],
  // "E + RAG v3" deliberately absent: an unscored arm.
]);

describe("rankChatCandidates", () => {
  it("sorts by live agreement score descending, unscored last", () => {
    const ranked = rankChatCandidates(FIELD, SCORES);
    expect(ranked.map((r) => r.slug)).toEqual([
      "b-rag-v4",
      "d-sft",
      "a-rag-v2",
      "c-baseline",
      "e-rag-v3",
    ]);
    expect(ranked[0].score).toBe(92.7);
    expect(ranked.at(-1)?.score).toBeNull();
  });

  it("falls back to versionLabel descending when scores are unavailable", () => {
    const ranked = rankChatCandidates(FIELD, null);
    // rag-v4 > rag-v3 > rag-v2 > no label; ties break by name.
    expect(ranked.map((r) => r.slug)).toEqual([
      "b-rag-v4",
      "e-rag-v3",
      "a-rag-v2",
      "d-sft",
      "c-baseline",
    ]);
  });
});

describe("defaultChatSelection", () => {
  it("preselects the top scorer alone - the leader falls out of the data", () => {
    // Requirement 1: whichever model the mocked scores rank first is the
    // default, with nothing else selected.
    expect(defaultChatSelection(rankChatCandidates(FIELD, SCORES))).toEqual([
      "b-rag-v4",
    ]);
  });

  it("still yields a single sensible default when scores are unavailable", () => {
    expect(defaultChatSelection(rankChatCandidates(FIELD, null))).toEqual([
      "b-rag-v4",
    ]);
  });

  it("returns empty for an empty field instead of inventing a model", () => {
    expect(defaultChatSelection([])).toEqual([]);
  });
});

describe("selectOnly", () => {
  it("replaces the whole selection with the tapped model (radio semantics)", () => {
    // Whatever was selected before, a tap means "talk to this one".
    expect(selectOnly("d-sft")).toEqual(["d-sft"]);
  });
});

describe("addCompare", () => {
  it("appends up to the cap, preserving order", () => {
    let sel = selectOnly("b-rag-v4");
    sel = addCompare(sel, "d-sft");
    sel = addCompare(sel, "a-rag-v2");
    expect(sel).toEqual(["b-rag-v4", "d-sft", "a-rag-v2"]);
    expect(sel).toHaveLength(MAX_COMPARE_MODELS);
  });

  it("refuses to exceed the cap", () => {
    const full = ["b-rag-v4", "d-sft", "a-rag-v2"];
    expect(addCompare(full, "e-rag-v3")).toEqual(full);
  });

  it("refuses duplicates", () => {
    expect(addCompare(["b-rag-v4"], "b-rag-v4")).toEqual(["b-rag-v4"]);
  });
});

describe("removeModel", () => {
  it("removes only the named chip", () => {
    expect(removeModel(["b-rag-v4", "d-sft"], "b-rag-v4")).toEqual(["d-sft"]);
  });
});

describe("partitionPicker", () => {
  it("keeps scored non-baseline arms primary and folds the long tail", () => {
    const { primary, tail } = partitionPicker(
      rankChatCandidates(FIELD, SCORES),
    );
    expect(primary.map((r) => r.slug)).toEqual([
      "b-rag-v4",
      "d-sft",
      "a-rag-v2",
    ]);
    // Baselines and unscored legacy arms are the collapsed tail.
    expect(tail.map((r) => r.slug)).toEqual(["c-baseline", "e-rag-v3"]);
  });

  it("shows everything when nothing qualifies as primary", () => {
    // Scores unavailable: a fully collapsed picker would hide all models.
    const { primary, tail } = partitionPicker(rankChatCandidates(FIELD, null));
    expect(primary).toHaveLength(FIELD.length);
    expect(tail).toEqual([]);
  });
});

describe("grouping the picker by model", () => {
  const arm = (
    slug: string,
    name: string,
    approach: string,
    kind = "rag",
  ): PickerCandidate => ({
    slug,
    name,
    kind,
    ragEnabled: kind === "rag",
    approach,
    versionLabel: null,
  });
  const field = [
    arm("g45", "Gemini 3.1 Pro + Igala RAG v4.5", "retrieval v4.5"),
    arm("g1", "Gemini 3.1 Pro + Igala RAG", "retrieval v1"),
    arm(
      "c41n",
      "Claude Opus 5 + Igala RAG v4.1 (no repair)",
      "retrieval v4.1 (no repair)",
    ),
    arm("g", "Gemini 3.1 Pro", "untouched", "baseline"),
    arm("f", "Gemini 2.5 Flash", "untouched", "baseline"),
    arm("sft", "GPT-4.1 mini SFT (Igala cold-gold)", "fine-tuned", "sft"),
  ];
  const ranked = rankChatCandidates(
    field,
    new Map<string, number | null>([
      ["Gemini 3.1 Pro + Igala RAG v4.5", 122.7],
      ["Gemini 3.1 Pro", 83.4],
      ["Gemini 3.1 Pro + Igala RAG", 77],
      ["Claude Opus 5 + Igala RAG v4.1 (no repair)", 64.1],
      ["GPT-4.1 mini SFT (Igala cold-gold)", 40],
      ["Gemini 2.5 Flash", 34.4],
    ]),
  );

  it("names an arm by its model and the short label that tells it apart", () => {
    expect(armParts(field[0])).toEqual({
      model: "Gemini 3.1 Pro",
      label: "v4.5",
    });
    // The first method was registered without a version in its name.
    expect(armParts(field[1])).toEqual({
      model: "Gemini 3.1 Pro",
      label: "v1",
    });
    expect(armParts(field[2])).toEqual({
      model: "Claude Opus 5",
      label: "v4.1, no repair",
    });
    expect(armParts(field[3])).toEqual({
      model: "Gemini 3.1 Pro",
      label: "Plain",
    });
    expect(armParts(field[5])).toEqual({
      model: "GPT-4.1 mini SFT (Igala cold-gold)",
      label: "fine-tuned",
    });
  });

  it("gives one row per model, best model first, arms best first, plain beside its method", () => {
    const { primary, tail } = groupPicker(ranked);
    expect(primary.map((g) => g.model)).toEqual([
      "Gemini 3.1 Pro",
      "Claude Opus 5",
      "GPT-4.1 mini SFT (Igala cold-gold)",
    ]);
    expect(primary[0].arms.map((a) => a.label)).toEqual([
      "v4.5",
      "Plain",
      "v1",
    ]);
    // A model with only its plain baseline waits behind the disclosure.
    expect(tail.map((g) => g.model)).toEqual(["Gemini 2.5 Flash"]);
    // Nothing is lost between the two.
    expect(
      [...primary, ...tail].flatMap((g) => g.arms.map((a) => a.slug)).sort(),
    ).toEqual(field.map((c) => c.slug).sort());
  });

  it("shows everything when nothing is scored", () => {
    const { primary, tail } = groupPicker(rankChatCandidates(field, null));
    expect(tail).toEqual([]);
    expect(primary.flatMap((g) => g.arms)).toHaveLength(field.length);
  });

  it("finds the plain model to set beside a method arm", () => {
    expect(plainSibling(ranked, "g45")?.slug).toBe("g");
    expect(plainSibling(ranked, "c41n")).toBeNull();
    // A plain model has no plain sibling to add.
    expect(plainSibling(ranked, "g")).toBeNull();
  });
});
