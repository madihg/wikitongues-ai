import { LAGOS_OFFSET_MS } from "./week";

/**
 * "Text and speech added" on Today, the pure half: how days become the bars
 * of a month, a week or the whole record, what a period is compared with,
 * and how a view is written into the address bar. No database and no React,
 * so every boundary is tested on plain values (growth.test.ts).
 *
 * A day is a Lagos calendar day written "2026-11-05". Weeks run Monday to
 * Sunday, as everywhere else in the researcher views (week.ts). A week shown
 * inside a month is cut at the month's edges, so the bars of a month always
 * add up to the month.
 */

export type Day = string;

/** What was added. Counts and lengths only, never a word of text. */
export interface Amount {
  /** Own answers written, and the words in them. */
  answers: number;
  answerWords: number;
  /** Model answers corrected by a speaker, and the words of the corrected text. */
  corrections: number;
  correctionWords: number;
  /** Clips we keep (checked or not yet checked), by what was spoken. */
  igalaClips: number;
  igalaMs: number;
  englishClips: number;
  englishMs: number;
}

export interface GrowthDay extends Amount {
  day: Day;
}

export const NOTHING: Amount = {
  answers: 0,
  answerWords: 0,
  corrections: 0,
  correctionWords: 0,
  igalaClips: 0,
  igalaMs: 0,
  englishClips: 0,
  englishMs: 0,
};

const KEYS = Object.keys(NOTHING) as (keyof Amount)[];

export function add(a: Amount, b: Amount): Amount {
  const out = { ...a };
  for (const k of KEYS) out[k] += b[k];
  return out;
}

export const wordsOf = (a: Amount) => a.answerWords + a.correctionWords;
export const speechMsOf = (a: Amount) => a.igalaMs + a.englishMs;
export const clipsOf = (a: Amount) => a.igalaClips + a.englishClips;

// ─── days ───────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(\d{2})$/;

const utc = (day: Day) => {
  const m = DAY_RE.exec(day)!;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
};
const fromUtc = (ms: number): Day => new Date(ms).toISOString().slice(0, 10);

/** The Lagos calendar day an instant falls on. */
export const lagosDay = (at: Date): Day =>
  fromUtc(at.getTime() + LAGOS_OFFSET_MS);

export const addDays = (day: Day, n: number): Day =>
  fromUtc(utc(day) + n * DAY_MS);

/** Days from `from` to `to`, both included. */
export const daysIn = (from: Day, to: Day) =>
  Math.round((utc(to) - utc(from)) / DAY_MS) + 1;

export const monthOf = (day: Day) => day.slice(0, 7);
export const firstOfMonth = (month: string): Day => `${month}-01`;
export function lastOfMonth(month: string): Day {
  const [y, m] = month.split("-").map(Number);
  return fromUtc(Date.UTC(y, m, 0));
}
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  return fromUtc(Date.UTC(y, m - 1 + n, 1)).slice(0, 7);
}

/** A real calendar day, not just the right shape ("2026-02-31" is refused). */
export const isDay = (s: unknown): s is Day =>
  typeof s === "string" && DAY_RE.test(s) && fromUtc(utc(s)) === s;
export const isMonth = (s: unknown): s is string =>
  typeof s === "string" && MONTH_RE.test(s) && isDay(`${s}-01`);

/** 0 for Monday … 6 for Sunday. */
const sinceMonday = (day: Day) => (new Date(utc(day)).getUTCDay() + 6) % 7;

const dayNum = (day: Day) => Number(day.slice(8));
const monthName = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1];
const shortMonth = (month: string) => monthName(month).slice(0, 3);
const weekday = (day: Day) => WEEKDAYS[new Date(utc(day)).getUTCDay()];

/** "December 2026" */
export const monthLabel = (month: string) =>
  `${monthName(month)} ${month.slice(0, 4)}`;
/** "Tue 8 Dec 2026" */
export const dayLabel = (day: Day) =>
  `${weekday(day)} ${dayNum(day)} ${shortMonth(day)} ${day.slice(0, 4)}`;
/** "7 to 13 Dec", "30 Nov to 6 Dec", or "1 Dec" for a single day. */
export function rangeLabel(from: Day, to: Day): string {
  if (from === to) return `${dayNum(from)} ${shortMonth(from)}`;
  return monthOf(from) === monthOf(to)
    ? `${dayNum(from)} to ${dayNum(to)} ${shortMonth(to)}`
    : `${dayNum(from)} ${shortMonth(from)} to ${dayNum(to)} ${shortMonth(to)}`;
}

// ─── the record ─────────────────────────────────────────────────────────────

export type GrowthIndex = ReadonlyMap<Day, Amount>;

export const indexDays = (days: GrowthDay[]): GrowthIndex =>
  new Map(days.map(({ day, ...amount }) => [day, amount]));

/** Everything added from `from` to `to`, both included. */
export function sumRange(index: GrowthIndex, from: Day, to: Day): Amount {
  let out = NOTHING;
  // Walk whichever is shorter: the days of the range or the days on record.
  if (daysIn(from, to) <= index.size) {
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const a = index.get(d);
      if (a) out = add(out, a);
    }
  } else {
    for (const [d, a] of index) if (d >= from && d <= to) out = add(out, a);
  }
  return out;
}

/** The first day anything was added, or today when the record is empty. */
export function firstDay(days: GrowthDay[], today: Day): Day {
  let first = today;
  for (const d of days) if (d.day < first) first = d.day;
  return first;
}

/** Every month from the first one on record to this one, oldest first. */
export function monthsOnRecord(first: Day, today: Day): string[] {
  const out: string[] = [];
  for (let m = monthOf(first); m <= monthOf(today); m = addMonths(m, 1))
    out.push(m);
  return out;
}

// ─── the view ───────────────────────────────────────────────────────────────

export type GrowthView =
  | { scope: "all" }
  | {
      scope: "month";
      month: string;
      /** How the month is cut into bars. */
      by: "week" | "day";
      /** One week of the month opened day by day: its first day. */
      week?: Day;
    };

export interface GrowthState {
  view: GrowthView;
  /** One day picked out. Its numbers replace the period's in the headline. */
  day: Day | null;
}

export const defaultState = (today: Day): GrowthState => ({
  view: { scope: "month", month: monthOf(today), by: "week" },
  day: null,
});

/** The weeks of a month, Monday to Sunday, cut at the month's edges. */
export function weeksOfMonth(month: string): { from: Day; to: Day }[] {
  const end = lastOfMonth(month);
  const out: { from: Day; to: Day }[] = [];
  let from = firstOfMonth(month);
  while (from <= end) {
    const sunday = addDays(from, 6 - sinceMonday(from));
    const to = sunday < end ? sunday : end;
    out.push({ from, to });
    from = addDays(to, 1);
  }
  return out;
}

/** The first and last day a view covers, whether or not they have come yet. */
export function spanOf(
  view: GrowthView,
  first: Day,
  today: Day,
): { from: Day; to: Day } {
  if (view.scope === "all") return { from: first, to: today };
  if (view.week) {
    const w = weeksOfMonth(view.month).find((x) => x.from === view.week);
    if (w) return w;
  }
  return { from: firstOfMonth(view.month), to: lastOfMonth(view.month) };
}

/**
 * Bring any state back inside the record: a month we hold nothing for, a
 * week that is not a week of its month, or a day outside the view on screen
 * all fall back to the nearest thing that is real. Used on what the address
 * bar says and after every step, so no control can leave the record.
 */
export function settle(state: GrowthState, first: Day, today: Day): GrowthState {
  let { view } = state;
  if (view.scope === "month") {
    const months = monthsOnRecord(first, today);
    const month = !isMonth(view.month)
      ? monthOf(today)
      : view.month < months[0]
        ? months[0]
        : view.month > monthOf(today)
          ? monthOf(today)
          : view.month;
    const asked = view.week;
    const week =
      asked &&
      weeksOfMonth(month).some((w) => w.from === asked && w.from <= today)
        ? asked
        : undefined;
    view = {
      scope: "month",
      month,
      by: view.by === "day" ? "day" : "week",
      ...(week ? { week } : {}),
    };
  }
  const span = spanOf(view, first, today);
  const day =
    state.day &&
    isDay(state.day) &&
    state.day >= span.from &&
    state.day <= span.to &&
    state.day <= today &&
    // A day can only be picked out where days are drawn.
    view.scope === "month" &&
    (view.by === "day" || view.week !== undefined)
      ? state.day
      : null;
  return { view, day };
}

// ─── the bars ───────────────────────────────────────────────────────────────

export interface Bucket {
  key: string;
  from: Day;
  to: Day;
  /** Said in full: "7 to 13 Dec", "Tue 8 Dec 2026", "November 2026". */
  label: string;
  /** Under the bar. Null when the axis would be too crowded to print it. */
  tick: string | null;
  amount: Amount;
  /** Wholly after today: drawn as an empty slot, cannot be opened. */
  future: boolean;
  /** Holds today, so the bar is still filling. */
  running: boolean;
  /** What a click does. */
  opens: "month" | "week" | "day";
}

export function bucketsOf(
  index: GrowthIndex,
  view: GrowthView,
  first: Day,
  today: Day,
): Bucket[] {
  const make = (
    from: Day,
    to: Day,
    opens: Bucket["opens"],
    label: string,
    tick: string | null,
  ): Bucket => ({
    key: from,
    from,
    to,
    label,
    tick,
    opens,
    future: from > today,
    running: from <= today && today <= to,
    amount: from > today ? NOTHING : sumRange(index, from, to),
  });

  if (view.scope === "all") {
    const months = monthsOnRecord(first, today);
    return months.map((m, i) =>
      make(
        firstOfMonth(m),
        lastOfMonth(m),
        "month",
        monthLabel(m),
        // The year is printed where it starts, and once at the left edge.
        i === 0 || m.endsWith("-01")
          ? `${shortMonth(m)} ${m.slice(2, 4)}`
          : shortMonth(m),
      ),
    );
  }

  const span = spanOf(view, first, today);
  if (view.by === "week" && !view.week) {
    return weeksOfMonth(view.month).map((w) =>
      make(
        w.from,
        w.to,
        "week",
        rangeLabel(w.from, w.to),
        w.from === w.to
          ? `${dayNum(w.from)}`
          : `${dayNum(w.from)}-${dayNum(w.to)}`,
      ),
    );
  }

  const out: Bucket[] = [];
  const crowded = daysIn(span.from, span.to) > 10;
  for (let d = span.from; d <= span.to; d = addDays(d, 1)) {
    out.push(
      make(
        d,
        d,
        "day",
        dayLabel(d),
        // A whole month of days prints its Mondays, and the 1st.
        !crowded
          ? `${weekday(d)} ${dayNum(d)}`
          : sinceMonday(d) === 0 || (d === span.from && sinceMonday(d) < 5)
            ? `${dayNum(d)}`
            : null,
      ),
    );
  }
  return out;
}

// ─── the headline ───────────────────────────────────────────────────────────

export interface Period {
  from: Day;
  /** The last day counted: never after today. */
  to: Day;
  /** "December 2026", "7 to 13 Dec", "Tue 8 Dec 2026", "Since July 2026". */
  label: string;
  amount: Amount;
  /** The whole record: there is nothing it could be set against. */
  everything: boolean;
  /** What it is set against, or null when nothing earlier is on record. */
  before: { phrase: string; amount: Amount } | null;
}

/**
 * The numbers above the bars. A picked day wins over the view. The period is
 * set against the stretch of the same length just before it; a month is set
 * against the month before, and a month still running against the same days
 * of the month before, so 3 days are never held up against 30.
 */
export function periodOf(
  index: GrowthIndex,
  state: GrowthState,
  first: Day,
  today: Day,
): Period {
  const { view, day } = state;
  const cap = (d: Day) => (d > today ? today : d);
  const against = (from: Day, to: Day, phrase: string) =>
    to < first ? null : { phrase, amount: sumRange(index, from, to) };

  if (day) {
    const prev = addDays(day, -1);
    return {
      from: day,
      to: day,
      label: dayLabel(day),
      amount: sumRange(index, day, day),
      everything: false,
      before: against(prev, prev, "the day before"),
    };
  }

  if (view.scope === "all") {
    return {
      from: first,
      to: today,
      label: `Since ${monthLabel(monthOf(first))}`,
      amount: sumRange(index, first, today),
      everything: true,
      before: null,
    };
  }

  const span = spanOf(view, first, today);
  const to = cap(span.to);
  const amount = sumRange(index, span.from, to);

  if (view.week) {
    const n = daysIn(span.from, to);
    return {
      from: span.from,
      to,
      label: rangeLabel(span.from, span.to),
      amount,
      everything: false,
      before: against(
        addDays(span.from, -n),
        addDays(span.from, -1),
        n === 1 ? "the day before" : `the ${n} days before`,
      ),
    };
  }

  const prev = addMonths(view.month, -1);
  const running = to < span.to;
  const prevEnd = lastOfMonth(prev);
  const sameDays = addDays(firstOfMonth(prev), daysIn(span.from, to) - 1);
  const prevTo = running && sameDays < prevEnd ? sameDays : prevEnd;
  return {
    from: span.from,
    to,
    label: monthLabel(view.month),
    amount,
    everything: false,
    before: against(
      firstOfMonth(prev),
      prevTo,
      running
        ? prevTo === firstOfMonth(prev)
          ? `on ${rangeLabel(prevTo, prevTo)}`
          : `from ${rangeLabel(firstOfMonth(prev), prevTo)}`
        : `in ${monthName(prev)}`,
    ),
  };
}

/**
 * "+12%", "-40%", or null when a percentage would say nothing: there is
 * nothing to divide by, nothing has been added yet (always "-100%"), or the
 * earlier amount was so small that the answer runs to four figures.
 */
export function change(now: number, before: number): string | null {
  if (before <= 0 || now <= 0) return null;
  const pct = Math.round(((now - before) / before) * 100);
  if (pct > 999) return null;
  return `${pct > 0 ? "+" : pct < 0 ? "-" : ""}${Math.abs(pct)}%`;
}

// ─── the address bar ────────────────────────────────────────────────────────

/**
 * The view as query parameters, so a view can be bookmarked or sent to
 * someone. The default view writes nothing. The names stay clear of `week`,
 * which the page's own "This week / Last week" toggle uses.
 */
export function toParams(state: GrowthState, today: Day): [string, string][] {
  const { view, day } = state;
  const out: [string, string][] = [];
  if (view.scope === "all") return [["added", "all"]];
  if (view.month !== monthOf(today)) out.push(["added", view.month]);
  if (view.week) out.push(["from", view.week]);
  else if (view.by === "day") out.push(["by", "day"]);
  if (day) out.push(["day", day]);
  return out;
}

export const GROWTH_PARAMS = ["added", "by", "from", "day"] as const;

type Params = Partial<Record<(typeof GROWTH_PARAMS)[number], string | string[]>>;

export function fromParams(p: Params, first: Day, today: Day): GrowthState {
  const one = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;
  const added = one(p.added);
  const from = one(p.from);
  const day = one(p.day);
  if (added === "all") return { view: { scope: "all" }, day: null };
  // A day alone is enough: it names its own month.
  const month = isMonth(added)
    ? added
    : isDay(day)
      ? monthOf(day)
      : isDay(from)
        ? monthOf(from)
        : monthOf(today);
  return settle(
    {
      view: {
        scope: "month",
        month,
        by: one(p.by) === "day" || (isDay(day) && !isDay(from)) ? "day" : "week",
        ...(isDay(from) ? { week: from } : {}),
      },
      day: isDay(day) ? day : null,
    },
    first,
    today,
  );
}

// ─── numbers as text ────────────────────────────────────────────────────────

export const whole = (n: number) => Math.round(n).toLocaleString("en-US");

/** Minutes to one decimal, as "What we hold" writes them. */
export const minutes = (ms: number) =>
  (Math.round(ms / 6_000) / 10).toLocaleString("en-US");

export const plural = (n: number, one: string, many: string) =>
  `${whole(n)} ${n === 1 ? one : many}`;

/**
 * A round top for the scale and the lines under it: 1, 2 or 5 times a power
 * of ten, so the labels on the left are numbers a person would have chosen.
 */
export function scaleFor(max: number): { top: number; lines: number[] } {
  if (max <= 0) return { top: 1, lines: [] };
  const rough = max / 3;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= rough)!;
  const top = Math.ceil(max / step) * step;
  const lines: number[] = [];
  for (let v = step; v <= top + step / 1e6; v += step)
    lines.push(Number(v.toPrecision(12)));
  return { top, lines };
}
