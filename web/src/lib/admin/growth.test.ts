import { describe, it, expect } from "vitest";
import {
  NOTHING,
  addDays,
  addMonths,
  bucketsOf,
  change,
  dayLabel,
  daysIn,
  defaultState,
  firstDay,
  fromParams,
  indexDays,
  isDay,
  isMonth,
  lagosDay,
  lastOfMonth,
  minutes,
  monthsOnRecord,
  periodOf,
  rangeLabel,
  scaleFor,
  settle,
  speechMsOf,
  sumRange,
  toParams,
  weeksOfMonth,
  wordsOf,
  type GrowthDay,
  type GrowthState,
} from "./growth";

const day = (d: string, over: Partial<GrowthDay> = {}): GrowthDay => ({
  ...NOTHING,
  day: d,
  ...over,
});

// A small record: late September to the first of December 2026.
const DAYS = [
  day("2026-09-28", { answers: 2, answerWords: 20 }),
  day("2026-10-01", { answers: 1, answerWords: 10 }),
  day("2026-10-31", { corrections: 3, correctionWords: 30 }),
  day("2026-11-01", { answers: 4, answerWords: 40 }),
  day("2026-11-02", { answers: 1, answerWords: 5, igalaClips: 2, igalaMs: 60_000 }),
  day("2026-11-08", { corrections: 1, correctionWords: 7 }),
  day("2026-11-09", { englishClips: 1, englishMs: 30_000 }),
  day("2026-11-30", { answers: 2, answerWords: 9 }),
  day("2026-12-01", { igalaClips: 4, igalaMs: 40_000 }),
];
const INDEX = indexDays(DAYS);
const TODAY = "2026-12-01";
const FIRST = firstDay(DAYS, TODAY);
const month = (m: string, by: "week" | "day" = "week", week?: string): GrowthState => ({
  view: { scope: "month", month: m, by, ...(week ? { week } : {}) },
  day: null,
});

describe("days", () => {
  it("reads the Lagos day, one hour ahead of UTC", () => {
    expect(lagosDay(new Date("2026-11-30T22:59:00Z"))).toBe("2026-11-30");
    expect(lagosDay(new Date("2026-11-30T23:00:00Z"))).toBe("2026-12-01");
  });

  it("steps over month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(lastOfMonth("2028-02")).toBe("2028-02-29");
    expect(daysIn("2026-11-01", "2026-11-30")).toBe(30);
  });

  it("refuses a day or a month that is not on the calendar", () => {
    expect(isDay("2026-02-31")).toBe(false);
    expect(isDay("2026-2-3")).toBe(false);
    expect(isDay("2026-02-28")).toBe(true);
    expect(isMonth("2026-13")).toBe(false);
    expect(isMonth("2026-11")).toBe(true);
    expect(isMonth(undefined)).toBe(false);
  });

  it("writes days and ranges the way the page says them", () => {
    expect(dayLabel("2026-12-08")).toBe("Tue 8 Dec 2026");
    expect(rangeLabel("2026-12-07", "2026-12-13")).toBe("7 to 13 Dec");
    expect(rangeLabel("2026-11-30", "2026-12-06")).toBe("30 Nov to 6 Dec");
    expect(rangeLabel("2026-11-01", "2026-11-01")).toBe("1 Nov");
  });
});

describe("the record", () => {
  it("adds up a range, both ends included", () => {
    const nov = sumRange(INDEX, "2026-11-01", "2026-11-30");
    expect(nov.answers).toBe(7);
    expect(wordsOf(nov)).toBe(61);
    expect(speechMsOf(nov)).toBe(90_000);
  });

  it("gives the same sum whichever way it walks", () => {
    // A range longer than the record walks the record instead of the days.
    const all = sumRange(INDEX, "2020-01-01", "2030-01-01");
    const byDay = DAYS.reduce((n, d) => n + d.answerWords + d.correctionWords, 0);
    expect(wordsOf(all)).toBe(byDay);
  });

  it("lists every month from the first on record to this one", () => {
    expect(monthsOnRecord(FIRST, TODAY)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
    expect(monthsOnRecord(firstDay([], TODAY), TODAY)).toEqual(["2026-12"]);
  });
});

describe("the weeks of a month", () => {
  it("cuts Monday to Sunday at the month's edges", () => {
    // November 2026 starts on a Sunday and ends on a Monday.
    expect(weeksOfMonth("2026-11")).toEqual([
      { from: "2026-11-01", to: "2026-11-01" },
      { from: "2026-11-02", to: "2026-11-08" },
      { from: "2026-11-09", to: "2026-11-15" },
      { from: "2026-11-16", to: "2026-11-22" },
      { from: "2026-11-23", to: "2026-11-29" },
      { from: "2026-11-30", to: "2026-11-30" },
    ]);
  });

  it("covers every day of any month exactly once", () => {
    for (let m = "2026-01"; m <= "2028-12"; m = addMonths(m, 1)) {
      const weeks = weeksOfMonth(m);
      expect(weeks[0].from).toBe(`${m}-01`);
      expect(weeks[weeks.length - 1].to).toBe(lastOfMonth(m));
      weeks.forEach((w, i) => {
        if (i > 0) expect(w.from).toBe(addDays(weeks[i - 1].to, 1));
        expect(daysIn(w.from, w.to)).toBeLessThanOrEqual(7);
      });
    }
  });
});

describe("the bars", () => {
  it("opens on this month, week by week, with the weeks to come left empty", () => {
    const b = bucketsOf(INDEX, defaultState(TODAY).view, FIRST, TODAY);
    expect(b.map((x) => x.tick)).toEqual(["1-6", "7-13", "14-20", "21-27", "28-31"]);
    expect(b[0].running).toBe(true);
    expect(b[0].future).toBe(false);
    expect(speechMsOf(b[0].amount)).toBe(40_000);
    expect(b.slice(1).every((x) => x.future && x.amount === NOTHING)).toBe(true);
    expect(b.every((x) => x.opens === "week")).toBe(true);
  });

  it("makes the weeks of a month add up to the month", () => {
    const b = bucketsOf(INDEX, month("2026-11").view, FIRST, TODAY);
    expect(b).toHaveLength(6);
    expect(b[0].label).toBe("1 Nov");
    expect(b[1].label).toBe("2 to 8 Nov");
    const total = b.reduce((n, x) => n + wordsOf(x.amount), 0);
    expect(total).toBe(wordsOf(sumRange(INDEX, "2026-11-01", "2026-11-30")));
  });

  it("draws a month day by day and prints only its Mondays and its first day", () => {
    const b = bucketsOf(INDEX, month("2026-10", "day").view, FIRST, TODAY);
    expect(b).toHaveLength(31);
    // October 2026 starts on a Thursday.
    expect(b.filter((x) => x.tick).map((x) => x.tick)).toEqual(["1", "5", "12", "19", "26"]);
    expect(b.every((x) => x.opens === "day")).toBe(true);
  });

  it("does not print a first day that would touch the Monday after it", () => {
    // November 2026 starts on a Sunday: "1" and "2" would run together.
    const b = bucketsOf(INDEX, month("2026-11", "day").view, FIRST, TODAY);
    expect(b.filter((x) => x.tick).map((x) => x.tick)).toEqual(["2", "9", "16", "23", "30"]);
  });

  it("opens one week into its own days only", () => {
    const b = bucketsOf(INDEX, month("2026-11", "week", "2026-11-02").view, FIRST, TODAY);
    expect(b.map((x) => x.tick)).toEqual([
      "Mon 2", "Tue 3", "Wed 4", "Thu 5", "Fri 6", "Sat 7", "Sun 8",
    ]);
    const first = bucketsOf(INDEX, month("2026-11", "week", "2026-11-01").view, FIRST, TODAY);
    expect(first.map((x) => x.key)).toEqual(["2026-11-01"]);
  });

  it("shows every month on record, with the year where it starts", () => {
    const b = bucketsOf(INDEX, { scope: "all" }, "2026-11-20", "2027-02-03");
    expect(b.map((x) => x.tick)).toEqual(["Nov 26", "Dec", "Jan 27", "Feb"]);
    expect(b[0].label).toBe("November 2026");
    expect(b[3].running).toBe(true);
    expect(b.every((x) => x.opens === "month")).toBe(true);
  });
});

describe("the headline", () => {
  it("sets a finished month against the month before", () => {
    const p = periodOf(INDEX, month("2026-11"), FIRST, TODAY);
    expect(p.label).toBe("November 2026");
    expect(wordsOf(p.amount)).toBe(61);
    expect(p.before?.phrase).toBe("in October");
    expect(wordsOf(p.before!.amount)).toBe(40);
  });

  it("sets a month still running against the same days of the month before", () => {
    const p = periodOf(INDEX, month("2026-12"), FIRST, TODAY);
    expect(p.to).toBe(TODAY);
    expect(p.before?.phrase).toBe("on 1 Nov");
    expect(wordsOf(p.before!.amount)).toBe(40);
    const mid = periodOf(INDEX, month("2026-12"), FIRST, "2026-12-14");
    expect(mid.before?.phrase).toBe("from 1 to 14 Nov");
  });

  it("never reaches past the end of a shorter month", () => {
    const p = periodOf(INDEX, month("2027-03"), FIRST, "2027-03-30");
    expect(p.before?.phrase).toBe("from 1 to 28 Feb");
  });

  it("has nothing to set the first month against", () => {
    expect(periodOf(INDEX, month("2026-09"), FIRST, TODAY).before).toBeNull();
    expect(periodOf(INDEX, { view: { scope: "all" }, day: null }, FIRST, TODAY).before).toBeNull();
    expect(periodOf(INDEX, { view: { scope: "all" }, day: null }, FIRST, TODAY).label).toBe(
      "Since September 2026",
    );
  });

  it("sets an opened week against the same number of days before it", () => {
    const p = periodOf(INDEX, month("2026-11", "week", "2026-11-02"), FIRST, TODAY);
    expect(p.label).toBe("2 to 8 Nov");
    expect(wordsOf(p.amount)).toBe(12);
    expect(p.before?.phrase).toBe("the 7 days before");
    // 26 October to 1 November.
    expect(wordsOf(p.before!.amount)).toBe(70);
  });

  it("lets a picked day win over the view", () => {
    const p = periodOf(
      INDEX,
      { ...month("2026-11", "day"), day: "2026-11-02" },
      FIRST,
      TODAY,
    );
    expect(p.label).toBe("Mon 2 Nov 2026");
    expect(wordsOf(p.amount)).toBe(5);
    expect(p.before?.phrase).toBe("the day before");
    expect(wordsOf(p.before!.amount)).toBe(40);
  });

  it("writes a change only when there is something to divide by", () => {
    expect(change(150, 100)).toBe("+50%");
    expect(change(31, 100)).toBe("-69%");
    expect(change(100, 100)).toBe("0%");
    expect(change(5, 0)).toBeNull();
    // Nothing yet is not "-100%", and 1.7 minutes to 25.6 is not "+1449%".
    expect(change(0, 74)).toBeNull();
    expect(change(25.6, 1.7)).toBeNull();
    expect(change(1099, 100)).toBe("+999%");
  });
});

describe("settle", () => {
  it("pulls a month outside the record back to its nearest edge", () => {
    expect(settle(month("2025-01"), FIRST, TODAY).view).toMatchObject({ month: "2026-09" });
    expect(settle(month("2031-01"), FIRST, TODAY).view).toMatchObject({ month: "2026-12" });
  });

  it("drops a week that is not a week of its month, or has not started", () => {
    expect(settle(month("2026-11", "week", "2026-11-03"), FIRST, TODAY).view).toEqual(
      month("2026-11").view,
    );
    expect(settle(month("2026-12", "week", "2026-12-07"), FIRST, TODAY).view).toEqual(
      month("2026-12").view,
    );
    expect(settle(month("2026-12", "week", "2026-12-01"), FIRST, TODAY).view).toEqual(
      month("2026-12", "week", "2026-12-01").view,
    );
  });

  it("keeps a picked day only where days are drawn and the day has come", () => {
    const keep = (s: GrowthState) => settle(s, FIRST, TODAY).day;
    expect(keep({ ...month("2026-11", "day"), day: "2026-11-09" })).toBe("2026-11-09");
    expect(keep({ ...month("2026-11"), day: "2026-11-09" })).toBeNull();
    expect(keep({ ...month("2026-11", "week", "2026-11-02"), day: "2026-11-09" })).toBeNull();
    expect(keep({ ...month("2026-12", "day"), day: "2026-12-02" })).toBeNull();
    expect(keep({ view: { scope: "all" }, day: "2026-11-09" })).toBeNull();
  });
});

describe("the address bar", () => {
  const round = (s: GrowthState) =>
    fromParams(Object.fromEntries(toParams(s, TODAY)), FIRST, TODAY);

  it("writes nothing for the view the page opens on", () => {
    expect(toParams(defaultState(TODAY), TODAY)).toEqual([]);
    expect(fromParams({}, FIRST, TODAY)).toEqual(defaultState(TODAY));
  });

  it("brings every view back as it was", () => {
    const views: GrowthState[] = [
      defaultState(TODAY),
      { view: { scope: "all" }, day: null },
      month("2026-11"),
      month("2026-11", "day"),
      month("2026-12", "day"),
      month("2026-11", "week", "2026-11-09"),
      { ...month("2026-11", "day"), day: "2026-11-09" },
      { ...month("2026-11", "week", "2026-11-09"), day: "2026-11-10" },
      { ...month("2026-12", "day"), day: "2026-12-01" },
    ];
    for (const v of views) expect(round(v)).toEqual(v);
  });

  it("understands a day on its own", () => {
    expect(fromParams({ day: "2026-10-31" }, FIRST, TODAY)).toEqual({
      ...month("2026-10", "day"),
      day: "2026-10-31",
    });
  });

  it("falls back to the opening view on anything it cannot read", () => {
    expect(fromParams({ added: "nonsense", by: "hour" }, FIRST, TODAY)).toEqual(defaultState(TODAY));
    expect(fromParams({ added: ["2026-11", "x"], day: "2026-99-99" }, FIRST, TODAY)).toEqual(
      month("2026-11"),
    );
    expect(fromParams({ added: "2026-11", from: "2026-11-04" }, FIRST, TODAY)).toEqual(
      month("2026-11"),
    );
  });
});

describe("numbers as text", () => {
  it("writes minutes to one decimal", () => {
    expect(minutes(40_617)).toBe("0.7");
    expect(minutes(1_696_035)).toBe("28.3");
    expect(minutes(0)).toBe("0");
  });

  it("chooses a round top that holds the tallest bar", () => {
    expect(scaleFor(0)).toEqual({ top: 1, lines: [] });
    expect(scaleFor(2230)).toEqual({ top: 3000, lines: [1000, 2000, 3000] });
    expect(scaleFor(7)).toEqual({ top: 10, lines: [5, 10] });
    for (const max of [1, 3, 9, 14, 61, 99, 100, 685, 13215, 0.4 * 60_000]) {
      const s = scaleFor(max);
      expect(s.top).toBeGreaterThanOrEqual(max);
      expect(s.lines.length).toBeGreaterThanOrEqual(2);
      expect(s.lines.length).toBeLessThanOrEqual(4);
      expect(s.lines[s.lines.length - 1]).toBeCloseTo(s.top);
    }
  });
});
