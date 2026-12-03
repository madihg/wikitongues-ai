"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  addMonths,
  bucketsOf,
  change,
  dayLabel,
  firstDay,
  GROWTH_PARAMS,
  indexDays,
  isDay,
  minutes,
  monthLabel,
  monthOf,
  monthsOnRecord,
  periodOf,
  plural,
  scaleFor,
  rangeLabel,
  settle,
  spanOf,
  speechMsOf,
  toParams,
  whole,
  wordsOf,
  type Amount,
  type Bucket,
  type Day,
  type GrowthDay,
  type GrowthState,
} from "@/lib/admin/growth";

/**
 * "Text and speech added" on Today: how many words were written and how many
 * minutes were recorded, as bars over time. It opens on this month, week by
 * week. A week opens into its days, a day can be picked out, and the month
 * can be stepped or chosen, back to the first one on record.
 *
 * The server sends one row per day that has anything (counts only), so every
 * step here is instant: nothing is fetched after the page has loaded. The
 * view is written into the address bar, so it survives a reload and can be
 * sent to someone.
 *
 * There is no floating tooltip. The two lines under the headline say what
 * the period is made of, and while a bar is under the pointer (or has the
 * keyboard) they say what that bar is made of instead, in both cards at
 * once. Nothing covers the bars, and it reads the same on a phone.
 *
 * All the arithmetic is in lib/admin/growth.ts. This file only draws.
 */

const eyebrow = "font-mono text-xs uppercase tracking-widest text-text-muted";
const PRIMARY = "var(--wt-data-1)";
// The second part of a bar is the same blue, lighter: one hue, two steps.
const SECONDARY = "color-mix(in oklab, var(--wt-data-1) 58%, var(--surface))";

interface Part {
  label: string;
  color: string;
  /** The length of this part of the bar. */
  value: (a: Amount) => number;
  /** Said beside its name: "685 words in 45 answers". */
  say: (a: Amount) => string;
}

interface Measure {
  key: string;
  title: string;
  /** After the big number: "words written". */
  unit: (a: Amount) => string;
  total: (a: Amount) => number;
  /** The big number, and any amount of it in a sentence. */
  figure: (n: number) => string;
  /** "2,230 words", for the comparison line and the tooltip. */
  withUnit: (n: number) => string;
  /** What one step of the scale is counted in: a word, or a minute. */
  per: number;
  parts: [Part, Part];
}

const MIN = 60_000;

const TEXT: Measure = {
  key: "text",
  title: "Text",
  unit: (a) => (wordsOf(a) === 1 ? "word written" : "words written"),
  total: wordsOf,
  figure: whole,
  withUnit: (n) => plural(n, "word", "words"),
  per: 1,
  parts: [
    {
      label: "Own answers",
      color: PRIMARY,
      value: (a) => a.answerWords,
      say: (a) =>
        `${plural(a.answerWords, "word", "words")} in ${plural(a.answers, "answer", "answers")}`,
    },
    {
      label: "Corrections",
      color: SECONDARY,
      value: (a) => a.correctionWords,
      say: (a) =>
        `${plural(a.correctionWords, "word", "words")} in ${plural(a.corrections, "correction", "corrections")}`,
    },
  ],
};

const SPEECH: Measure = {
  key: "speech",
  title: "Speech",
  unit: (a) =>
    minutes(speechMsOf(a)) === "1" ? "minute recorded" : "minutes recorded",
  total: speechMsOf,
  figure: minutes,
  withUnit: (n) => `${minutes(n)} min`,
  per: MIN,
  parts: [
    {
      label: "Igala",
      color: PRIMARY,
      value: (a) => a.igalaMs,
      say: (a) =>
        `${minutes(a.igalaMs)} min in ${plural(a.igalaClips, "clip", "clips")}`,
    },
    {
      label: "English",
      color: SECONDARY,
      value: (a) => a.englishMs,
      say: (a) =>
        `${minutes(a.englishMs)} min in ${plural(a.englishClips, "clip", "clips")}`,
    },
  ],
};

export function GrowthPanel({
  days,
  today,
  initial,
  speech,
}: {
  /** One row per Lagos day with anything added, oldest first. */
  days: GrowthDay[];
  /** Today in Lagos, from the server, so both renders agree. */
  today: Day;
  /** The view the address bar asked for, already settled. */
  initial: GrowthState;
  /** Whether the speech card is shown (the lab is on). */
  speech: boolean;
}) {
  const [state, setState] = useState(initial);
  /** The bar under the pointer or the keyboard, shared by both charts. */
  const [active, setActive] = useState<string | null>(null);

  const index = useMemo(() => indexDays(days), [days]);
  const first = useMemo(() => firstDay(days, today), [days, today]);
  const months = useMemo(() => monthsOnRecord(first, today), [first, today]);
  const { view, day } = state;

  const go = (next: GrowthState) => {
    setActive(null);
    setState(settle(next, first, today));
  };

  // Keep the address bar in step, without asking the server for anything.
  // The page's own week toggle rewrites the query string; reading it here
  // makes this run again after that, so the view is written back.
  const query = useSearchParams().toString();
  useEffect(() => {
    const url = new URL(window.location.href);
    for (const k of GROWTH_PARAMS) url.searchParams.delete(k);
    for (const [k, v] of toParams(state, today)) url.searchParams.set(k, v);
    const next = url.pathname + url.search + url.hash;
    if (next !== window.location.pathname + window.location.search + window.location.hash)
      window.history.replaceState(window.history.state, "", next);
  }, [state, today, query]);

  const buckets = useMemo(
    () => bucketsOf(index, view, first, today),
    [index, view, first, today],
  );
  const period = useMemo(
    () => periodOf(index, state, first, today),
    [index, state, first, today],
  );

  const open = (b: Bucket) => {
    if (b.future) return;
    if (b.opens === "month")
      go({ view: { scope: "month", month: monthOf(b.from), by: "week" }, day: null });
    else if (b.opens === "week" && view.scope === "month")
      go({ view: { ...view, by: "week", week: b.from }, day: null });
    else if (b.opens === "day") go({ view, day: day === b.from ? null : b.from });
  };

  const month = view.scope === "month" ? view.month : null;
  const step = (n: number) =>
    month &&
    go({ view: { scope: "month", month: addMonths(month, n), by: view.scope === "month" ? view.by : "week" }, day: null });

  const control =
    "h-9 rounded-md border border-border-strong bg-surface text-sm text-text-primary";
  const arrow = `${control} w-9 disabled:border-border disabled:text-text-tertiary disabled:opacity-60`;
  const seg = (on: boolean) =>
    `rounded px-3 py-1.5 text-sm font-medium transition-colors ${
      on
        ? "bg-accent-subtle text-accent-text"
        : "text-text-tertiary hover:text-text-primary"
    }`;
  const link = "font-medium text-accent-text underline-offset-2 hover:underline";

  const measures = speech ? [TEXT, SPEECH] : [TEXT];
  const zoomed = view.scope === "month" && view.week !== undefined;
  const span = spanOf(view, first, today);

  return (
    <section aria-labelledby="growth-title">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <h2 id="growth-title" className={eyebrow}>
          {speech ? "Text and speech added" : "Text added"}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              className={arrow}
              aria-label="The month before"
              disabled={!month || month <= months[0]}
              onClick={() => step(-1)}
            >
              <span aria-hidden="true">‹</span>
            </button>
            <select
              aria-label="Which month"
              className={`${control} px-2`}
              value={month ?? "all"}
              onChange={(e) =>
                go(
                  e.target.value === "all"
                    ? { view: { scope: "all" }, day: null }
                    : {
                        view: {
                          scope: "month",
                          month: e.target.value,
                          by: view.scope === "month" ? view.by : "week",
                        },
                        day: null,
                      },
                )
              }
            >
              {[...months].reverse().map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                  {m === monthOf(today) ? " (this month)" : ""}
                </option>
              ))}
              <option value="all">All months</option>
            </select>
            <button
              type="button"
              className={arrow}
              aria-label="The month after"
              disabled={!month || month >= monthOf(today)}
              onClick={() => step(1)}
            >
              <span aria-hidden="true">›</span>
            </button>
          </div>
          {view.scope === "month" && (
            <div
              role="group"
              aria-label="Bars show"
              className="inline-flex rounded-md border border-border bg-surface p-0.5"
            >
              <button
                type="button"
                aria-pressed={view.by === "week" && !zoomed}
                className={seg(view.by === "week" && !zoomed)}
                onClick={() =>
                  go({ view: { scope: "month", month: view.month, by: "week" }, day: null })
                }
              >
                Weeks
              </button>
              <button
                type="button"
                aria-pressed={view.by === "day" && !zoomed}
                className={seg(view.by === "day" && !zoomed)}
                onClick={() =>
                  go({ view: { scope: "month", month: view.month, by: "day" }, day })
                }
              >
                Days
              </button>
            </div>
          )}
          <label className="flex items-center gap-2 text-sm text-text-tertiary">
            <span>Go to a day</span>
            <input
              type="date"
              className={`${control} px-2`}
              min={first}
              max={today}
              value={day ?? ""}
              onChange={(e) => {
                const d = e.target.value;
                if (!d) go({ view, day: null });
                else if (isDay(d) && d >= first && d <= today)
                  go({
                    view: { scope: "month", month: monthOf(d), by: "day" },
                    day: d,
                  });
              }}
            />
          </label>
        </div>
      </div>

      {/* Where you are, and the way back. Always one line, so nothing jumps. */}
      <p className="mt-2 min-h-5 text-sm text-text-tertiary" aria-live="polite">
        {view.scope === "all"
          ? "Every month on record. Press a month to open it."
          : zoomed
            ? `${rangeLabel(span.from, span.to)}, day by day.`
            : view.by === "week"
              ? "Week by week, Monday to Sunday. Press a week to see its days."
              : "Day by day."}
        {view.scope === "month" && (zoomed || view.by === "day") && (
          <> {day ? `${dayLabel(day)} is picked.` : "Press a day to pick it out."}</>
        )}
        {view.scope === "month" && zoomed && (
          <>
            {" "}
            <button
              type="button"
              className={link}
              onClick={() =>
                go({ view: { scope: "month", month: view.month, by: "week" }, day: null })
              }
            >
              Back to {monthLabel(view.month)}
            </button>
          </>
        )}
        {day && (
          <>
            {zoomed ? <span aria-hidden="true"> · </span> : " "}
            <button type="button" className={link} onClick={() => go({ view, day: null })}>
              Clear the day
            </button>
          </>
        )}
      </p>

      <div className={`mt-3 grid gap-4 ${speech ? "lg:grid-cols-2" : ""}`}>
        {measures.map((m) => (
          <Card
            key={m.key}
            measure={m}
            buckets={buckets}
            period={period}
            picked={day}
            active={active}
            onActive={setActive}
            onOpen={open}
          />
        ))}
      </div>

      <p className="mt-3 max-w-[68ch] text-sm text-text-tertiary">
        Words are counted in the answers speakers wrote themselves and in the
        model answers they corrected.
        {speech &&
          " Speech is every clip we keep, checked or not yet checked, in Igala and in English."}{" "}
        Days are Lagos days.
      </p>
    </section>
  );
}

function Card({
  measure: m,
  buckets,
  period,
  picked,
  active,
  onActive,
  onOpen,
}: {
  measure: Measure;
  buckets: Bucket[];
  period: ReturnType<typeof periodOf>;
  picked: Day | null;
  active: string | null;
  onActive: (key: string | null) => void;
  onOpen: (b: Bucket) => void;
}) {
  const now = m.total(period.amount);
  const before = period.before ? m.total(period.before.amount) : null;
  const pct = before !== null ? change(now, before) : null;
  const shown = buckets.find((b) => b.key === active) ?? null;

  return (
    <div className="rounded-lg border border-border bg-surface p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className={eyebrow}>{m.title}</h3>
        <p className="text-sm text-text-tertiary">{period.label}</p>
      </div>
      <p className="mt-3 text-4xl tabular-nums text-text-primary">
        {m.figure(now)}
        <span className="ml-2 text-base text-text-secondary">
          {m.unit(period.amount)}
        </span>
      </p>
      <p className="mt-1 min-h-5 text-sm text-text-tertiary">
        {period.everything ? (
          "Everything on record."
        ) : period.before === null || before === null ? (
          "The first days on record: nothing earlier to set this against."
        ) : before === 0 ? (
          `Nothing ${period.before.phrase}.`
        ) : (
          <>
            {pct && (
              <span className="mr-1.5 font-medium tabular-nums text-text-primary">
                {pct}
              </span>
            )}
            {pct ? "against" : "Against"} {m.withUnit(before)} {period.before.phrase}.
          </>
        )}
      </p>

      {/* The key to the two blues, and the reading of whatever is pointed at. */}
      <div className="mt-4 text-sm" role="status">
        <p className="text-text-tertiary">
          {shown ? (
            <>
              <span className="font-medium tabular-nums text-text-primary">
                {shown.label}
                {shown.running ? ", so far" : ""}: {m.withUnit(m.total(shown.amount))}
              </span>
              {m.total(shown.amount) > 0 ? ", made of" : ""}
            </>
          ) : (
            "Made of"
          )}
        </p>
        <ul className="mt-1 space-y-0.5 text-text-secondary">
          {m.parts.map((p) => (
            <li key={p.label} className="flex items-baseline gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px]"
                style={{ background: p.color }}
              />
              <span>
                {p.label}:{" "}
                <span className="tabular-nums text-text-primary">
                  {p.say((shown ?? period).amount)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <Bars
        measure={m}
        buckets={buckets}
        picked={picked}
        active={active}
        onActive={onActive}
        onOpen={onOpen}
      />
    </div>
  );
}

const PLOT_PX = 168;

function Bars({
  measure: m,
  buckets,
  picked,
  active,
  onActive,
  onOpen,
}: {
  measure: Measure;
  buckets: Bucket[];
  picked: Day | null;
  active: string | null;
  onActive: (key: string | null) => void;
  onOpen: (b: Bucket) => void;
}) {
  const tableId = useId();
  const max = Math.max(0, ...buckets.map((b) => m.total(b.amount)));
  // The scale is chosen in the measure's own unit (whole minutes, not
  // milliseconds), so the lines fall on numbers a person would say.
  const inUnit = scaleFor(max / m.per);
  const scale = {
    top: inUnit.top * m.per,
    lines: inUnit.lines.map((v) => ({ at: v * m.per, label: v.toLocaleString("en-US") })),
  };
  const dense = buckets.length > 14;
  const px = (v: number) => (v / scale.top) * PLOT_PX;

  return (
    // `relative` keeps the hidden table below inside this box. Without it the
    // table hangs from the page itself, far below the fold, and the whole
    // app (sidebar included) scrolls away under the window.
    <div className="relative mt-3">
      <div className="flex">
        {/* The scale. Its labels sit on the lines they name. */}
        <div
          aria-hidden="true"
          className="relative w-10 shrink-0 text-xs tabular-nums text-text-tertiary"
          style={{ height: PLOT_PX }}
        >
          {scale.lines.map((l) => (
            <span
              key={l.at}
              className="absolute right-2"
              style={{ bottom: px(l.at), transform: "translateY(50%)" }}
            >
              {l.label}
            </span>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
          <div
            className="relative border-b border-border-strong"
            style={{ height: PLOT_PX }}
            onPointerLeave={() => onActive(null)}
          >
            {scale.lines.map((l) => (
              <div
                key={l.at}
                aria-hidden="true"
                className="absolute inset-x-0 border-t border-border"
                style={{ bottom: px(l.at) }}
              />
            ))}

            <div className="absolute inset-0 flex">
              {buckets.map((b) => {
                const total = m.total(b.amount);
                const on = b.key === active;
                const isPicked = picked !== null && b.from === picked && b.opens === "day";
                const parts = m.parts
                  .map((p) => ({ ...p, v: p.value(b.amount) }))
                  .filter((p) => p.v > 0);
                const does =
                  b.opens === "day"
                    ? isPicked
                      ? "Press to clear it."
                      : "Press to pick this day."
                    : b.opens === "week"
                      ? "Press to see its days."
                      : "Press to open the month.";
                return (
                  <button
                    key={b.key}
                    type="button"
                    disabled={b.future}
                    aria-pressed={b.opens === "day" ? isPicked : undefined}
                    aria-label={
                      b.future
                        ? `${b.label}: not yet.`
                        : `${b.label}: ${m.withUnit(total)}${b.running ? " so far" : ""}. ${does}`
                    }
                    className={`group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end outline-none ${
                      b.future ? "cursor-default" : "cursor-pointer"
                    }`}
                    onPointerEnter={() => !b.future && onActive(b.key)}
                    onFocus={() => !b.future && onActive(b.key)}
                    onBlur={() => onActive(null)}
                    onClick={() => onOpen(b)}
                  >
                    {/* The whole column answers the pointer, not just the bar. */}
                    <span
                      aria-hidden="true"
                      className={`absolute inset-y-0 inset-x-px rounded-sm transition-colors group-focus-visible:ring-2 group-focus-visible:ring-accent ${
                        isPicked
                          ? "border-b-2 border-accent bg-accent-subtle"
                          : on
                            ? "bg-surface-sunken"
                            : ""
                      }`}
                    />
                    <span
                      aria-hidden="true"
                      className="relative flex flex-col-reverse"
                      style={{
                        width: dense ? "64%" : "56%",
                        maxWidth: 44,
                        minWidth: 3,
                        gap: 2,
                      }}
                    >
                      {parts.map((p, i) => (
                        <span
                          key={p.label}
                          style={{
                            background: p.color,
                            // A part that exists is never drawn thinner than
                            // 2px, or a small day would look like no day.
                            height: Math.max(2, px(p.v) - (i > 0 ? 2 : 0)),
                            borderRadius:
                              i === parts.length - 1 ? "3px 3px 0 0" : 0,
                          }}
                        />
                      ))}
                    </span>
                  </button>
                );
              })}
            </div>

            {max === 0 && (
              <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-text-tertiary">
                {buckets.every((b) => b.future)
                  ? "Not yet."
                  : "Nothing was added in this period."}
              </p>
            )}

          </div>

          <div aria-hidden="true" className="mt-1.5 flex text-xs tabular-nums">
            {buckets.map((b) => (
              <span
                key={b.key}
                className={`min-w-0 flex-1 overflow-visible whitespace-nowrap text-center ${
                  b.future
                    ? "text-text-tertiary opacity-60"
                    : b.key === active || (picked !== null && b.from === picked && b.opens === "day")
                      ? "font-medium text-text-primary"
                      : "text-text-tertiary"
                }`}
              >
                {b.tick ?? " "}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* The same numbers as a table, for a screen reader. */}
      <table className="sr-only" aria-describedby={tableId}>
        <caption id={tableId}>
          {m.title} added, {buckets.length === 0 ? "nothing" : `${buckets[0].label} to ${buckets[buckets.length - 1].label}`}
        </caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">Total</th>
            {m.parts.map((p) => (
              <th key={p.label} scope="col">
                {p.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {buckets
            .filter((b) => !b.future)
            .map((b) => (
              <tr key={b.key}>
                <th scope="row">{b.label}</th>
                <td>{m.withUnit(m.total(b.amount))}</td>
                {m.parts.map((p) => (
                  <td key={p.label}>{p.say(b.amount)}</td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}
