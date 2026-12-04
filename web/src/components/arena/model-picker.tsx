"use client";

import {
  MAX_COMPARE_MODELS,
  armParts,
  groupPicker,
  plainSibling,
  type PickerGroup,
  type RankedCandidate,
} from "@/lib/arena/chat-picker";

/**
 * The chat model picker: one short row per model, not one long row per arm.
 *
 * Thirty-odd arms used to be thirty-odd full-width rows whose names all
 * started the same way, with a detached "+ compare" button on each, and the
 * list ran under the ask box. Now each model is a row and its arms are small
 * buttons on it ("v4.5 122.7"), best first, so the whole field fits above the
 * conversation. A button is a plain switch: press to add that arm to the
 * conversation, press again to take it out, up to MAX_COMPARE_MODELS. Models
 * that only have their plain baseline sit behind a disclosure.
 *
 * Purely presentational: ranking, grouping, capping and URL state live in
 * chat-picker.ts / chat-selection.ts, which keeps this renderable (and
 * testable) with static markup like benchmark-bars.
 */

export type ScoresState = "loading" | "ready" | "error";

interface ModelPickerProps {
  ranked: RankedCandidate[];
  /** Selected slugs, in column order. May exceed the compare cap when the
   * page was opened from a legacy share link - those still render fully. */
  selected: string[];
  scoresState: ScoresState;
  onAddCompare: (slug: string) => void;
  onRemove: (slug: string) => void;
  onCopyLink: () => void;
  copied: boolean;
  droppedUnknown: string[];
}

function methodTitle(c: RankedCandidate): string {
  return c.ragEnabled
    ? "Retrieval: community gold exemplars plus reference chunks"
    : c.kind === "sft" || c.kind === "dpo"
      ? "Fine-tuned on community gold, no retrieval"
      : "Untuned baseline, no retrieval";
}

function scoreText(score: number | null, scoresState: ScoresState): string {
  if (scoresState === "loading") return "…";
  return score === null ? "not scored" : score.toFixed(1);
}

function GroupRow({
  g,
  selected,
  atCap,
  scoresState,
  onAddCompare,
  onRemove,
}: {
  g: PickerGroup;
  selected: string[];
  atCap: boolean;
  scoresState: ScoresState;
  onAddCompare: (slug: string) => void;
  onRemove: (slug: string) => void;
}) {
  return (
    <div className="grid grid-cols-1 items-start gap-x-4 gap-y-1 border-t border-border py-2 first:border-t-0 sm:grid-cols-[11rem_1fr]">
      <p className="pt-1.5 text-sm text-text-primary">{g.model}</p>
      <div className="flex flex-wrap gap-1.5">
        {g.arms.map((c) => {
          const on = selected.includes(c.slug);
          const blocked = !on && atCap;
          return (
            <button
              key={c.slug}
              type="button"
              aria-pressed={on}
              disabled={blocked}
              onClick={() => (on ? onRemove(c.slug) : onAddCompare(c.slug))}
              aria-label={
                on
                  ? `${c.name}, in the conversation. Press to take it out.`
                  : `Add ${c.name} to the conversation`
              }
              title={
                blocked
                  ? `Take one out first: at most ${MAX_COMPARE_MODELS} answer side by side`
                  : `${c.name}. ${methodTitle(c)}`
              }
              className={[
                "inline-flex min-h-8 items-center gap-1.5 rounded border px-2 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                on
                  ? "border-accent bg-accent text-accent-contrast"
                  : "border-border text-text-primary hover:border-border-strong",
              ].join(" ")}
            >
              <span className="font-medium">{c.label}</span>
              <span
                className={[
                  "tabular-nums",
                  on ? "text-accent-contrast" : "text-text-tertiary",
                ].join(" ")}
              >
                {scoreText(c.score, scoresState)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ModelPicker({
  ranked,
  selected,
  scoresState,
  onAddCompare,
  onRemove,
  onCopyLink,
  copied,
  droppedUnknown,
}: ModelPickerProps) {
  const { primary, tail } = groupPicker(ranked);
  const bySlug = new Map(ranked.map((c) => [c.slug, c]));
  const atCap = selected.length >= MAX_COMPARE_MODELS;
  // One press to the comparison this page is mostly opened for.
  const plain =
    selected.length === 1 ? plainSibling(ranked, selected[0]) : null;
  const row = (g: PickerGroup) => (
    <GroupRow
      key={g.model}
      g={g}
      selected={selected}
      atCap={atCap}
      scoresState={scoresState}
      onAddCompare={onAddCompare}
      onRemove={onRemove}
    />
  );

  return (
    <div className="rounded border border-border bg-surface p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-medium text-text-primary">Answering</h2>
          {selected.length === 0 && (
            <span className="text-xs text-text-tertiary">
              nobody yet: pick a model below
            </span>
          )}
          {selected.map((slug) => {
            const c = bySlug.get(slug);
            const parts = c ? armParts(c) : null;
            return (
              <span
                key={slug}
                title={c?.name ?? slug}
                className="inline-flex min-h-8 items-center gap-1 rounded-full border border-accent bg-accent-subtle pl-3 pr-1 text-xs text-accent-text"
              >
                {parts ? `${parts.model}, ${parts.label}` : slug}
                <button
                  type="button"
                  onClick={() => onRemove(slug)}
                  aria-label={`Remove ${c?.name ?? slug} from the conversation`}
                  className="flex min-h-6 min-w-6 items-center justify-center rounded-full text-sm hover:bg-surface"
                >
                  ×
                </button>
              </span>
            );
          })}
          {plain && (
            <button
              type="button"
              onClick={() => onAddCompare(plain.slug)}
              className="min-h-8 rounded-full border border-dashed border-border-strong px-3 text-xs text-text-secondary hover:text-text-primary"
            >
              + compare with plain {armParts(plain).model}
            </button>
          )}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-text-tertiary">
            {selected.length} selected
            {selected.length <= MAX_COMPARE_MODELS &&
              ` · up to ${MAX_COMPARE_MODELS} side by side`}
          </span>
          <button
            type="button"
            onClick={onCopyLink}
            className="min-h-8 rounded border border-border px-2 text-xs text-text-secondary hover:border-border-strong hover:text-text-primary"
          >
            {copied ? "Link copied" : "Copy link to share"}
          </button>
        </div>
      </div>

      {scoresState === "loading" && (
        <p className="mb-2 text-xs text-text-tertiary" role="status">
          Loading live agreement scores…
        </p>
      )}
      {scoresState === "error" && (
        <p className="mb-2 text-xs text-warning" role="status">
          Live scores unavailable - models are ordered by serving version
          instead.
        </p>
      )}

      <div role="group" aria-label="Choose which models answer">
        {primary.map(row)}

        {tail.length > 0 && (
          <details className="border-t border-border">
            <summary className="flex min-h-10 cursor-pointer items-center text-xs text-text-secondary hover:text-text-primary">
              Show {tail.length} more {tail.length === 1 ? "model" : "models"}{" "}
              (plain only, or not scored)
            </summary>
            <div>{tail.map(row)}</div>
          </details>
        )}
      </div>

      {droppedUnknown.length > 0 && (
        <p className="mt-3 text-xs text-warning">
          {droppedUnknown.length} model
          {droppedUnknown.length === 1 ? "" : "s"} in this link no longer exist
          and {droppedUnknown.length === 1 ? "was" : "were"} skipped.
        </p>
      )}
      <p className="mt-2 max-w-3xl text-xs text-text-tertiary">
        Press a version to add it to the conversation, press it again to take it
        out. v-numbers are versions of our method on that model; Plain is the
        model as shipped. The number is the Community Agreement Score, where 100
        is one native speaker agreeing with another.
      </p>
    </div>
  );
}
