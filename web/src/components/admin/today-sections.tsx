import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { shortMemo } from "@/lib/short-memo";
import { pairingsOf } from "@/lib/arena/pairing-labels";
import { computeAnnotationInsights } from "@/lib/annotation-insights";
import { computeMethodMetrics } from "@/lib/method-metrics";
import { loadSpeechMeasure } from "@/lib/admin/measure/data";
import { speechHeadline } from "@/lib/admin/measure/headline";
import { benchmarkLeader } from "@/lib/admin/today";
import { loadGrowthDays } from "@/lib/admin/growth-data";
import { firstDay, fromParams, lagosDay } from "@/lib/admin/growth";
import { GrowthPanel } from "@/components/admin/growth-panel";
import type { TodayWork } from "@/lib/admin/today-data";
import { NeedsYou } from "@/components/admin/needs-you";
import {
  AgreementTile,
  HoldingsLine,
  SpeechTile,
  VerdictTile,
} from "@/components/admin/today-tiles";
import { WeekWorkTable } from "@/components/admin/week-work-table";

/**
 * The blocks of Today as async server components. The page checks the
 * researcher first, then starts the two loads once and hands each block the
 * promise it needs, so a block paints as soon as its own data is in and no
 * query runs twice. Nothing here fetches from the browser.
 */

const heading = "font-mono text-xs uppercase tracking-widest text-text-muted";

export async function NeedsYouBlock({ work }: { work: Promise<TodayWork> }) {
  return <NeedsYou lines={(await work).needs} />;
}

/**
 * The models. One call to computeAnnotationInsights, one to
 * computeMethodMetrics, and the speech measures when speech is on.
 */
// Both read the whole corpus and neither depends on the week, so they are
// kept for a minute: pressing "Last week" no longer recomputes them.
const insightsNow = shortMemo(60_000, () => computeAnnotationInsights(prisma));
const metricsNow = shortMemo(60_000, () => computeMethodMetrics(prisma));

export async function ModelsBlock({
  speech,
  lead,
}: {
  speech: boolean;
  /** What listeners decided is loaded for a research lead only. */
  lead: boolean;
}) {
  const [insights, metrics, measure] = await Promise.all([
    insightsNow(),
    metricsNow(),
    speech ? loadSpeechMeasure(prisma, { human: lead }) : null,
  ]);
  return (
    <section aria-labelledby="the-models">
      <h2 id="the-models" className={heading}>
        The models
      </h2>
      <div className="mt-3 grid gap-4 lg:grid-cols-3">
        <VerdictTile
          headline={insights.headline}
          lead={
            pairingsOf(insights.pairings ?? [], insights.latestName ?? null)[0]
          }
        />
        <AgreementTile leader={benchmarkLeader(metrics.candidates)} />
        <SpeechTile headline={measure ? speechHeadline(measure) : null} />
      </div>
    </section>
  );
}

/**
 * Text and speech added, over time. The whole record by day is one small
 * result (a row per day with anything in it), read once and kept for a
 * minute, so choosing a month, a week or a day never comes back here.
 */
const growthNow = shortMemo(60_000, () => loadGrowthDays(prisma));

export async function GrowthBlock({
  speech,
  now,
  params,
}: {
  speech: boolean;
  now: Date;
  /** The page's query string: which month, week or day to open on. */
  params: Parameters<typeof fromParams>[0];
}) {
  // This block is an extra on a page people open to work. If its queries
  // fail, the rest of Today must still come up: say so here and go on.
  let days;
  try {
    days = await growthNow();
  } catch (error) {
    console.error("Today: text and speech added could not be loaded", error);
    return (
      <section aria-labelledby="growth-title">
        <h2 id="growth-title" className={heading}>
          {speech ? "Text and speech added" : "Text added"}
        </h2>
        <p className="mt-3 rounded-lg border border-border bg-surface px-5 py-4 text-sm text-text-tertiary">
          These numbers could not be loaded just now. Reload the page to try
          again. Everything else on this page is unaffected.
        </p>
      </section>
    );
  }
  const today = lagosDay(now);
  return (
    <GrowthPanel
      days={days}
      today={today}
      initial={fromParams(params, firstDay(days, today), today)}
      speech={speech}
    />
  );
}

export async function WeekWorkBlock({
  work,
  speech,
  thisWeek,
}: {
  work: Promise<TodayWork>;
  speech: boolean;
  thisWeek: boolean;
}) {
  const { rows, totals } = await work;
  return (
    <section aria-labelledby="week-work">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="week-work" className={heading}>
          {thisWeek ? "This week's work" : "That week's work"}
        </h2>
        <Link
          href="/admin/people"
          className="text-sm font-medium text-accent-text"
        >
          Hours, all weeks and CSV
        </Link>
      </div>
      <div className="mt-3">
        <WeekWorkTable rows={rows} totals={totals} speech={speech} />
      </div>
    </section>
  );
}

export async function HoldingsBlock({
  work,
  thisWeek,
}: {
  work: Promise<TodayWork>;
  thisWeek: boolean;
}) {
  return (
    <section aria-labelledby="what-we-hold">
      <h2 id="what-we-hold" className={heading}>
        What we hold
      </h2>
      <div className="mt-3">
        <HoldingsLine
          holdings={(await work).holdings}
          period={thisWeek ? "this week" : "that week"}
        />
      </div>
    </section>
  );
}
