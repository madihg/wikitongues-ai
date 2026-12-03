import type { CandidateScore } from "@/lib/method-metrics";

/**
 * LLM-benchmark-style horizontal bar chart for the Community Agreement Score:
 * a short readable name on the left, bar in the middle, score in a column on
 * the right, the best model highlighted in the accent, a numbered axis with a
 * dashed line at 100 labeled "native speaker agreement", 95% CI whiskers
 * where n allows them, and the controls set apart under their own heading.
 *
 * Server-rendered SVG, no chart library. Every number rendered here arrives
 * through computeMethodMetrics - this file draws, it never computes a score,
 * and it never clamps: a model that beats one speaker's agreement with
 * another draws PAST the 100 line, because hiding that would be a lie in the
 * flattering direction.
 *
 * Top `topN` models render by default; the full field lives inside a
 * <details> so the page stays scannable without hiding anything.
 */

// Drawn at its own pixel size and never stretched: the chart used to scale
// with the page, so on a wide window a 12px label became a 30px one and the
// rows grew with it.
const LABEL_W = 372;
const CHART_W = 400;
const SCORE_W = 56;
const ROW_H = 28;
const TOP_PAD = 42;
const BOTTOM_PAD = 26;
const BAR_H = 10;
/** Height of the divider and heading that set the controls apart. */
const CONTROLS_HEAD_H = 46;

const CONTROL: CandidateScore["approach"] = "control (tone removed)";

/**
 * What a row is called on the chart. The registered names all open with the
 * same words ("Gemini 3.1 Pro + Igala RAG v4.5"), so the part that tells two
 * rows apart was the part cut off. Here the method version leads and the
 * model it runs on follows. A control says which answers it was made from:
 * "v4 with tones removed" is OUR v4 method with the tone marks deleted, not a
 * plain model. Naming only: no score is touched, and the registered name and
 * approach stay in each row's tooltip and in the chart's aria-label.
 */
export function barLabel(c: Pick<CandidateScore, "name" | "approach">): {
  label: string;
  base: string | null;
} {
  const name = c.name.replace(/\s*\((?:tone-stripped|no repair)\)\s*$/i, "");
  const rag = name.match(/^(.*?)\s*\+\s*(?:Igala\s+)?RAG(?:\s+(v[\d.]+))?$/i);
  const base = (rag ? rag[1] : name).trim().replace(/^Plain\s+/i, "");
  const retrieval = c.approach.match(/^retrieval (v[\d.]+)( \(no repair\))?$/);
  if (c.approach === CONTROL) {
    if (rag)
      return {
        label: `${rag[2] ?? "v1"} with tones removed (control)`,
        base,
      };
    return { label: `Plain ${base}, tones removed (control)`, base: null };
  }
  if (retrieval && rag)
    return {
      label: retrieval[2]
        ? `${retrieval[1]} without the repair step (ours)`
        : `${retrieval[1]} (ours)`,
      base,
    };
  if (c.approach === "untouched")
    return { label: `Plain ${base}`, base: "no method" };
  return { label: c.name, base: c.approach };
}

function BarChart({
  rows,
  scaleMax,
  bestName,
  fullN,
}: {
  rows: CandidateScore[];
  scaleMax: number;
  bestName: string | null;
  /** The full leak-free exam size - a candidate scored on fewer prompts than
   * this gets its n flagged (finding 27: "mark n on the bar"). */
  fullN: number;
}) {
  // Real systems first, in the order given; the controls after them under
  // their own heading, so a control that outscores every system (it does
  // today) cannot be read as something we built.
  const systems = rows.filter((c) => c.approach !== CONTROL);
  const controls = rows.filter((c) => c.approach === CONTROL);
  const headH = controls.length > 0 ? CONTROLS_HEAD_H : 0;
  const ordered = [...systems, ...controls];

  const width = LABEL_W + CHART_W + SCORE_W;
  const plotBottom = TOP_PAD + rows.length * ROW_H + headH;
  const height = plotBottom + BOTTOM_PAD;
  const x = (v: number) => LABEL_W + (v / scaleMax) * CHART_W;
  const ticks: number[] = [];
  for (let t = 0; t <= scaleMax; t += 25) ticks.push(t);
  const headY = TOP_PAD + systems.length * ROW_H;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="block"
      role="img"
      aria-label={`Community Agreement Score by model: ${ordered
        .map((r) => `${r.name} ${r.agreementScore?.toFixed(1)}`)
        .join(", ")}. 100 marks native speaker agreement.`}
    >
      {/* the axis: a number over and under every grid line */}
      {ticks.map((t) => {
        const is100 = t === 100;
        return (
          <g key={t}>
            <line
              x1={x(t)}
              y1={TOP_PAD - 4}
              x2={x(t)}
              y2={plotBottom + 4}
              stroke={is100 ? "var(--accent-text)" : "var(--border)"}
              strokeWidth={is100 ? 1.5 : 1}
              strokeDasharray={is100 ? "4 3" : undefined}
            />
            {[TOP_PAD - 9, plotBottom + 17].map((ty) => (
              <text
                key={ty}
                x={x(t)}
                y={ty}
                fontSize="11"
                fontWeight={is100 ? 700 : 400}
                textAnchor="middle"
                fill={is100 ? "var(--accent-text)" : "var(--text-muted)"}
              >
                {t}
              </text>
            ))}
          </g>
        );
      })}
      <line
        x1={x(0)}
        y1={plotBottom + 4}
        x2={x(scaleMax)}
        y2={plotBottom + 4}
        stroke="var(--border-strong)"
        strokeWidth="1"
      />

      {/* what the 100 line is */}
      {scaleMax >= 100 && (
        <text
          x={x(100)}
          y={TOP_PAD - 25}
          fontSize="11"
          fontWeight="600"
          textAnchor="middle"
          fill="var(--accent-text)"
        >
          native speaker agreement
        </text>
      )}

      {controls.length > 0 && (
        <g>
          {/* masks the grid behind the heading, then the dividing rule */}
          <rect
            x={0}
            y={headY + 1}
            width={width}
            height={headH - 2}
            fill="var(--surface)"
          />
          <line
            x1={0}
            y1={headY + 12}
            x2={width}
            y2={headY + 12}
            stroke="var(--border)"
            strokeWidth="1"
          />
          <text
            x={0}
            y={headY + 30}
            fontSize="11"
            fontWeight="700"
            fill="var(--text-secondary)"
          >
            Controls
          </text>
          <text x={0} y={headY + 43} fontSize="10.5" fill="var(--text-muted)">
            Not systems: answers above with the tone marks deleted, to measure
            what tone marks cost.
          </text>
        </g>
      )}

      {ordered.map((c, i) => {
        const isControl = c.approach === CONTROL;
        const y = TOP_PAD + i * ROW_H + (isControl ? headH : 0);
        const midY = y + ROW_H / 2;
        const barY = midY - BAR_H / 2;
        const score = c.agreementScore ?? 0;
        const isBest = c.name === bestName;
        const hasWhisker =
          !c.agreementUnderpowered &&
          c.agreementCiLow !== null &&
          c.agreementCiHigh !== null;
        const { label, base } = barLabel(c);
        const partial = c.nClean < fullN;
        return (
          <g key={c.name}>
            <title>
              {`${c.name} (${c.approach}): ${score.toFixed(1)}` +
                (hasWhisker
                  ? `, 95% interval ${(c.agreementCiLow as number).toFixed(1)} to ${(c.agreementCiHigh as number).toFixed(1)}`
                  : "") +
                `, n=${c.nClean}`}
            </title>
            {/* label column: what it is, what it runs on, how many questions */}
            <text x={0} y={midY + 4} fontSize="12.5">
              <tspan
                fontWeight={isBest ? 700 : 500}
                fill={
                  isControl ? "var(--text-secondary)" : "var(--text-primary)"
                }
              >
                {label}
              </tspan>
              {base && (
                <tspan dx="7" fontSize="12" fill="var(--text-tertiary)">
                  {base}
                </tspan>
              )}
              <tspan
                dx="8"
                fontSize="11"
                fill={
                  partial ? "var(--warning-text, #b45309)" : "var(--text-muted)"
                }
                fontWeight={partial ? 700 : 400}
              >
                {partial ? `n=${c.nClean} of ${fullN}` : `n=${c.nClean}`}
              </tspan>
            </text>

            {/* bar: solid for a system, outlined for a control */}
            <rect
              x={x(0)}
              y={barY}
              width={Math.max(x(score) - x(0), 1.5)}
              height={BAR_H}
              rx={2}
              fill={
                isBest
                  ? "var(--accent)"
                  : isControl
                    ? "var(--surface-sunken)"
                    : "var(--border-strong)"
              }
              stroke={isControl && !isBest ? "var(--border-strong)" : undefined}
              strokeDasharray={isControl && !isBest ? "3 2" : undefined}
            />

            {/* 95% CI whisker */}
            {hasWhisker && (
              <g stroke="var(--text-secondary)" strokeWidth="1">
                <line
                  x1={x(c.agreementCiLow as number)}
                  y1={midY}
                  x2={x(c.agreementCiHigh as number)}
                  y2={midY}
                />
                <line
                  x1={x(c.agreementCiLow as number)}
                  y1={midY - 3}
                  x2={x(c.agreementCiLow as number)}
                  y2={midY + 3}
                />
                <line
                  x1={x(c.agreementCiHigh as number)}
                  y1={midY - 3}
                  x2={x(c.agreementCiHigh as number)}
                  y2={midY + 3}
                />
              </g>
            )}

            {/* score, in its own column so the numbers line up */}
            <text
              x={width}
              y={midY + 4}
              fontSize="12"
              textAnchor="end"
              fontFamily="var(--font-mono, monospace)"
              fontWeight={isBest ? 700 : 400}
              fill="var(--text-primary)"
            >
              {score.toFixed(1)}
              {c.agreementUnderpowered ? "*" : ""}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function BenchmarkBars({
  candidates,
  ceilingChrf,
  leakFreePrompts,
  topN = 8,
}: {
  candidates: CandidateScore[];
  /** MethodMetrics.agreementCeilingChrf - the raw chrF anchored to 100. */
  ceilingChrf: number | null;
  leakFreePrompts: number;
  topN?: number;
}) {
  // Sorted best-first by the metrics module (on strippedChrfClean); rendered
  // in that same order rather than re-sorted on agreementScore, which uses a
  // different, smaller prompt set (finding 2's like-for-like construction)
  // and is not guaranteed to agree on ordering at the margins.
  const scoreable = candidates.filter((c) => c.agreementScore !== null);

  if (ceilingChrf === null || scoreable.length === 0) {
    return (
      <div className="rounded-md border border-border bg-surface p-4 text-sm leading-relaxed text-text-secondary">
        The Community Agreement Score cannot be drawn yet: it needs at least one
        leak-free test question answered by two different native speakers to
        anchor its 100 line. Until then, no scale - not a made-up one.
      </div>
    );
  }

  const maxVal = Math.max(
    100,
    ...scoreable.map((c) =>
      Math.max(c.agreementScore ?? 0, c.agreementCiHigh ?? 0),
    ),
  );
  // One shared scale for the top-N and show-all charts. It ends on a labelled
  // tick past the longest whisker, so no interval runs off the axis.
  const scaleMax = Math.max(Math.ceil((maxVal + 2) / 25) * 25, 100);
  const bestName = scoreable[0].name;
  const top = scoreable.slice(0, topN);
  const rest = scoreable.slice(topN);
  const anyUnderpowered = scoreable.some((c) => c.agreementUnderpowered);

  const anyPartialExam = scoreable.some((c) => c.nClean < leakFreePrompts);

  return (
    <div className="rounded-md border border-border bg-surface p-4">
      <p className="mb-2 text-xs text-text-muted">
        Best of {scoreable.length} arms examined.
      </p>
      <div className="overflow-x-auto">
        <BarChart
          rows={top}
          scaleMax={scaleMax}
          bestName={bestName}
          fullN={leakFreePrompts}
        />
      </div>
      {rest.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm font-medium text-accent-text">
            Show all {scoreable.length} models
          </summary>
          <div className="mt-2 overflow-x-auto">
            <BarChart
              rows={rest}
              scaleMax={scaleMax}
              bestName={bestName}
              fullN={leakFreePrompts}
            />
          </div>
        </details>
      )}
      <p className="mt-3 max-w-3xl text-xs leading-relaxed text-text-muted">
        100 = one native speaker&apos;s agreement with another (chrF{" "}
        {ceilingChrf.toFixed(1)}, leave-one-out over deduplicated real
        speakers). Each model is scored the SAME way: for every held-out
        speaker, against the k-1 references that speaker&apos;s own peers are
        judged against, averaged over holdouts - never against more answer keys
        than a speaker gets. Scored on the {leakFreePrompts} leak-free frozen
        questions with at least two speakers; whiskers are 95% bootstrap
        intervals over per-question scores.
        {anyUnderpowered &&
          " * too few qualifying answers for an interval - point estimate only."}
        {anyPartialExam &&
          " n=X of Y marks an arm scored on fewer than the full leak-free set."}{" "}
        A bar past the 100 line is not a construction artifact here: it means
        the model measured closer to the community&apos;s writing than one
        speaker measured to another, on the same like-for-like construction used
        for every other bar.
      </p>
    </div>
  );
}
