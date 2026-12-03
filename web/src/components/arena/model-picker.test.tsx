import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ModelPicker, type ScoresState } from "./model-picker";
import {
  MAX_COMPARE_MODELS,
  defaultChatSelection,
  rankChatCandidates,
  type PickerCandidate,
} from "@/lib/arena/chat-picker";

/**
 * The picker's logic (grouping by model, compare cap, URL round-trip) is
 * pinned by the pure-function tests in chat-picker.test.ts and
 * chat-selection.test.ts. What static markup can hold in place is what a
 * reader could be misled about: the leader must render first and preselected,
 * scores must be visible on every arm, adding must disable at the cap, the
 * plain-only models must sit behind a disclosure, and every control must be
 * reachable (real buttons, labelled).
 */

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

// Registry order deliberately differs from score order.
const FIELD: PickerCandidate[] = [
  cand("a-rag-v2", "A + RAG v2", "rag", "rag-v2"),
  cand("b-rag-v4", "B + RAG v4", "rag", "rag-v4"),
  cand("c-baseline", "Plain C", "baseline"),
  cand("d-sft", "D fine-tune", "sft"),
];

const SCORES = new Map<string, number | null>([
  ["A + RAG v2", 61.2],
  ["B + RAG v4", 92.7],
  ["Plain C", 12.4],
  ["D fine-tune", 74.9],
]);

function render({
  scores = SCORES as ReadonlyMap<string, number | null> | null,
  selected,
  scoresState = "ready" as ScoresState,
}: {
  scores?: ReadonlyMap<string, number | null> | null;
  selected?: string[];
  scoresState?: ScoresState;
} = {}): string {
  const ranked = rankChatCandidates(FIELD, scores);
  return renderToStaticMarkup(
    <ModelPicker
      ranked={ranked}
      selected={selected ?? defaultChatSelection(ranked)}
      scoresState={scoresState}
      onAddCompare={() => {}}
      onRemove={() => {}}
      onCopyLink={() => {}}
      copied={false}
      droppedUnknown={[]}
    />,
  );
}

describe("ModelPicker", () => {
  it("renders the top scorer first and preselected by default", () => {
    const html = render();
    // The leader falls out of the mocked scores (B), never registry order (A).
    expect(html.indexOf("B + RAG v4")).toBeLessThan(
      html.indexOf("D fine-tune"),
    );
    expect(html.indexOf("D fine-tune")).toBeLessThan(
      html.indexOf("A + RAG v2"),
    );
    // Exactly one row is pressed, and it is the leader: the pressed row's
    // chip carries the selected styling right after the leader's name.
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    const pressedAt = html.indexOf('aria-pressed="true"');
    expect(html.indexOf("B + RAG v4", pressedAt)).toBeLessThan(
      html.indexOf("D fine-tune", pressedAt),
    );
    // Its removable chip is rendered too.
    expect(html).toContain("Remove B + RAG v4 from the conversation");
  });

  it("shows every arm's live score and what it is", () => {
    const html = render();
    for (const score of ["92.7", "74.9", "61.2", "12.4"]) {
      expect(html).toContain(score);
    }
    // The version stands alone on the button; the model heads the row.
    expect(html).toContain(">v4<");
    expect(html).toContain(">Plain<");
    // The registered name is still what a screen reader and a tooltip give.
    expect(html).toContain("Add A + RAG v2 to the conversation");
  });

  it("every arm is one switch: no separate compare buttons", () => {
    const html = render();
    expect(html).not.toContain("+ compare</button>");
    // 4 arms, 1 pressed, none disabled below the cap.
    expect(html.match(/aria-pressed="(true|false)"/g)).toHaveLength(4);
    expect(html).not.toContain('disabled=""');
  });

  it("disables adding at the cap instead of allowing a fourth column", () => {
    const html = render({
      selected: ["b-rag-v4", "d-sft", "a-rag-v2"].slice(0, MAX_COMPARE_MODELS),
    });
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(3);
    // The one arm left out cannot be added; the three chosen can be taken out.
    expect(html.match(/disabled=""/g)).toHaveLength(1);
  });

  it("offers the plain model beside the leader in one press", () => {
    const field: PickerCandidate[] = [
      cand("m-rag-v4", "M + Igala RAG v4", "rag", "rag-v4"),
      cand("m", "M", "baseline"),
    ];
    const ranked = rankChatCandidates(
      field,
      new Map([
        ["M + Igala RAG v4", 90],
        ["M", 40],
      ]),
    );
    const html = renderToStaticMarkup(
      <ModelPicker
        ranked={ranked}
        selected={["m-rag-v4"]}
        scoresState="ready"
        onAddCompare={() => {}}
        onRemove={() => {}}
        onCopyLink={() => {}}
        copied={false}
        droppedUnknown={[]}
      />,
    );
    expect(html).toContain("+ compare with plain M<");
    // One row for the model, holding both arms.
    expect(html.match(/sm:grid-cols-\[11rem_1fr\]/g)).toHaveLength(1);
  });

  it("folds plain-only models behind a disclosure", () => {
    const html = render();
    expect(html).toContain("<details");
    expect(html).toContain("Show 1 more model");
    // The baseline renders inside the details block; the leader before it.
    expect(html.indexOf("Plain C")).toBeGreaterThan(html.indexOf("<details"));
    expect(html.indexOf("B + RAG v4")).toBeLessThan(html.indexOf("<details"));
  });

  it("announces the fallback ordering when scores are unavailable", () => {
    const html = render({ scores: null, scoresState: "error", selected: [] });
    expect(html).toContain("Live scores unavailable");
    // versionLabel desc: the v4 arm still leads the list.
    expect(html.indexOf("B + RAG v4")).toBeLessThan(html.indexOf("A + RAG v2"));
    // With nothing scored the tail is not drawn - collapsing everything would
    // hide all the models.
    expect(html).not.toContain("<details");
  });

  it("renders a loading state while scores fetch", () => {
    const html = render({ scores: null, scoresState: "loading", selected: [] });
    expect(html).toContain("Loading live agreement scores");
  });
});
