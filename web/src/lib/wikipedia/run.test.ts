import { describe, it, expect } from "vitest";
import {
  CONCURRENCY,
  EMPTY_CELL,
  MAX_RUN_WORDS,
  SECONDS_PER_CALL,
  cellKey,
  columnsForMode,
  describeWait,
  estimateSeconds,
  failureMessage,
  initialCells,
  isRetryableStatus,
  learnedSeconds,
  progressOf,
  readLearnedSeconds,
  remainingSeconds,
  requeueCells,
  stopCells,
  tasksFor,
  translationsOf,
  type Cell,
  type Cells,
} from "./run";
import type { Passage } from "./passages";

const passages: Passage[] = [
  { id: "p0", kind: "heading", text: "History", paragraph: 0, level: 1 },
  { id: "p1", kind: "text", text: "It is old.", paragraph: 1, level: 0 },
  { id: "p2", kind: "text", text: "It grew.", paragraph: 1, level: 0 },
];

const cell = (over: Partial<Cell>): Cell => ({ ...EMPTY_CELL, ...over });

describe("columnsForMode", () => {
  it("shows the base model on the left and our system on the right", () => {
    expect(columnsForMode("both")).toEqual(["base", "system"]);
    expect(columnsForMode("system")).toEqual(["system"]);
    expect(columnsForMode("base")).toEqual(["base"]);
  });
});

describe("initialCells", () => {
  it("makes one waiting cell per passage per column", () => {
    const cells = initialCells(passages, ["base", "system"]);
    expect(Object.keys(cells)).toEqual([
      "p0:base",
      "p0:system",
      "p1:base",
      "p1:system",
      "p2:base",
      "p2:system",
    ]);
    expect(Object.values(cells).every((c) => c.status === "queued")).toBe(true);
  });

  it("makes cells for one column only when one is asked for", () => {
    expect(Object.keys(initialCells(passages, ["system"]))).toEqual([
      "p0:system",
      "p1:system",
      "p2:system",
    ]);
  });
});

describe("tasksFor", () => {
  it("sends row by row, both columns of a passage together", () => {
    const cells = initialCells(passages, ["base", "system"]);
    expect(tasksFor(passages, ["base", "system"], cells).map((t) => t.key)).toEqual([
      "p0:base",
      "p0:system",
      "p1:base",
      "p1:system",
      "p2:base",
      "p2:system",
    ]);
  });

  it("carries the passage and the column each request needs", () => {
    const cells = initialCells(passages, ["system"]);
    const [first] = tasksFor(passages, ["system"], cells);
    expect(first).toEqual({ key: "p0:system", passage: passages[0], column: "system" });
  });

  it("only sends cells in the states it is asked for", () => {
    const cells: Cells = {
      "p0:system": cell({ status: "done", text: "OUT" }),
      "p1:system": cell({ status: "failed", error: "x" }),
      "p2:system": cell({ status: "stopped" }),
    };
    expect(tasksFor(passages, ["system"], cells).map((t) => t.key)).toEqual([]);
    expect(
      tasksFor(passages, ["system"], cells, ["failed", "stopped"]).map((t) => t.key),
    ).toEqual(["p1:system", "p2:system"]);
  });

  it("skips a column the run never had", () => {
    const cells = initialCells(passages, ["system"]);
    expect(
      tasksFor(passages, ["base", "system"], cells).map((t) => t.column),
    ).toEqual(["system", "system", "system"]);
  });
});

describe("stopCells", () => {
  it("marks what has not finished as stopped and keeps what has", () => {
    const before: Cells = {
      a: cell({ status: "queued" }),
      b: cell({ status: "working", startedAt: 123 }),
      c: cell({ status: "done", text: "OUT" }),
      d: cell({ status: "failed", error: "x" }),
    };
    const after = stopCells(before);
    expect(after.a.status).toBe("stopped");
    expect(after.b).toMatchObject({ status: "stopped", startedAt: null });
    expect(after.c).toBe(before.c);
    expect(after.d).toBe(before.d);
  });
});

describe("requeueCells", () => {
  it("puts the named cells back in line, cleared", () => {
    const before: Cells = {
      a: cell({ status: "failed", error: "x" }),
      b: cell({ status: "done", text: "OUT", cutShort: true }),
      c: cell({ status: "done", text: "KEEP" }),
    };
    const after = requeueCells(before, ["a", "b", "nope"]);
    expect(after.a).toEqual(EMPTY_CELL);
    expect(after.b).toEqual(EMPTY_CELL);
    expect(after.c).toBe(before.c);
    expect(Object.keys(after)).toEqual(["a", "b", "c"]);
  });
});

describe("progressOf", () => {
  it("counts each state", () => {
    expect(
      progressOf({
        a: cell({ status: "queued" }),
        b: cell({ status: "working" }),
        c: cell({ status: "done" }),
        d: cell({ status: "done" }),
        e: cell({ status: "failed" }),
        f: cell({ status: "stopped" }),
      }),
    ).toEqual({ total: 6, done: 2, failed: 1, stopped: 1, pending: 2 });
  });

  it("is all zero for no cells", () => {
    expect(progressOf({})).toEqual({
      total: 0,
      done: 0,
      failed: 0,
      stopped: 0,
      pending: 0,
    });
  });
});

describe("translationsOf", () => {
  it("returns one column's finished text by passage", () => {
    const cells: Cells = {
      [cellKey("p0", "system")]: cell({ status: "done", text: "OUT-HEADING" }),
      [cellKey("p1", "system")]: cell({ status: "working" }),
      [cellKey("p2", "system")]: cell({ status: "done", text: "   " }),
      [cellKey("p1", "base")]: cell({ status: "done", text: "BASE-OUT" }),
    };
    expect(translationsOf(passages, "system", cells)).toEqual({
      p0: "OUT-HEADING",
    });
    expect(translationsOf(passages, "base", cells)).toEqual({ p1: "BASE-OUT" });
  });
});

describe("the estimate shown before a run", () => {
  it("counts the calls in rounds of the concurrency", () => {
    expect(estimateSeconds(0)).toBe(0);
    expect(estimateSeconds(1)).toBe(SECONDS_PER_CALL);
    expect(estimateSeconds(CONCURRENCY)).toBe(SECONDS_PER_CALL);
    expect(estimateSeconds(CONCURRENCY + 1)).toBe(2 * SECONDS_PER_CALL);
  });

  it("is said roughly, never to the second", () => {
    expect(describeWait(0)).toBe("about 10 seconds");
    expect(describeWait(24)).toBe("about 20 seconds");
    expect(describeWait(48)).toBe("about 50 seconds");
    expect(describeWait(60)).toBe("about a minute");
    expect(describeWait(96)).toBe("about 2 minutes");
    expect(describeWait(600)).toBe("about 10 minutes");
  });

  it("keeps one run to a size that finishes in minutes", () => {
    // Thirty-word passages, two columns, a few at a time.
    const calls = (MAX_RUN_WORDS / 30) * 2;
    expect(estimateSeconds(calls)).toBeLessThanOrEqual(15 * 60);
  });
});

describe("failures", () => {
  it("retries what a second try can fix, and nothing else", () => {
    for (const status of [0, 408, 429, 500, 502, 503, 504]) {
      expect(isRetryableStatus(status), String(status)).toBe(true);
    }
    for (const status of [400, 401, 403, 404, 413]) {
      expect(isRetryableStatus(status), String(status)).toBe(false);
    }
  });

  it("tells a signed-out reader how to carry on", () => {
    expect(failureMessage(401, "Unauthorized")).toMatch(/Sign in again/);
  });

  it("tells an account without access that it has none", () => {
    expect(failureMessage(403, "Forbidden")).toMatch(/cannot use this page/);
  });

  it("names a dropped connection", () => {
    expect(failureMessage(0, null)).toMatch(/connection dropped/);
  });

  it("passes on what the server said, or the status when it said nothing", () => {
    expect(failureMessage(504, "This passage took too long.")).toBe(
      "This passage took too long.",
    );
    expect(failureMessage(502, null)).toBe("The request failed (502).");
  });
});

describe("the estimate once a speed has been measured", () => {
  it("uses the measured seconds in place of the default", () => {
    expect(estimateSeconds(8, 3)).toBe(6);
    expect(estimateSeconds(9, 3)).toBe(9);
    expect(estimateSeconds(0, 3)).toBe(0);
  });
});

describe("remainingSeconds", () => {
  it("says nothing until two calls have come back", () => {
    expect(remainingSeconds(5_000, 0, 10)).toBeNull();
    expect(remainingSeconds(5_000, 1, 10)).toBeNull();
  });

  it("projects the rest of the run from how it has gone", () => {
    // 2 of 10 back after 6 s: 3 s each as the run goes, 8 left.
    expect(remainingSeconds(6_000, 2, 10)).toBe(24);
    // Half way after 30 s: another 30.
    expect(remainingSeconds(30_000, 26, 52)).toBe(30);
    // The last one outstanding still counts.
    expect(remainingSeconds(10_000, 9, 10)).toBe(2);
  });

  it("says nothing when the run is over, or the clock has not moved", () => {
    expect(remainingSeconds(10_000, 10, 10)).toBeNull();
    expect(remainingSeconds(10_000, 12, 10)).toBeNull();
    expect(remainingSeconds(0, 4, 10)).toBeNull();
    expect(remainingSeconds(-5, 4, 10)).toBeNull();
  });

  it("reads as a wait a person would say", () => {
    expect(describeWait(remainingSeconds(6_000, 2, 10)!)).toBe("about 20 seconds");
    expect(describeWait(remainingSeconds(60_000, 4, 40)!)).toBe("about 9 minutes");
  });
});

describe("learnedSeconds", () => {
  it("is the mean of what the calls took, to a tenth of a second", () => {
    expect(learnedSeconds([2_000, 3_000, 4_000])).toBe(3);
    expect(learnedSeconds([2_500, 2_500, 2_600, 2_700])).toBe(2.6);
  });

  it("is not trusted from fewer than three calls", () => {
    expect(learnedSeconds([])).toBeNull();
    expect(learnedSeconds([2_000, 3_000])).toBeNull();
  });

  it("ignores durations that are not real", () => {
    expect(learnedSeconds([0, -4, Number.NaN, 2_000, 2_000])).toBeNull();
    expect(learnedSeconds([0, Number.POSITIVE_INFINITY, 2_000, 2_000, 2_000])).toBe(2);
  });

  it("is bounded, so one odd run cannot make the next estimate absurd", () => {
    expect(learnedSeconds([10, 10, 10])).toBe(1);
    expect(learnedSeconds([900_000, 900_000, 900_000])).toBe(120);
  });

  it("turns a fast model's seven-minute default into what it really takes", () => {
    // 70 calls: the default says about 7 minutes; at 3.2 s a call, about one.
    expect(describeWait(estimateSeconds(70))).toBe("about 7 minutes");
    const measured = learnedSeconds([3_100, 3_300, 3_200])!;
    expect(describeWait(estimateSeconds(70, measured))).toBe("about a minute");
  });
});

describe("readLearnedSeconds", () => {
  it("believes a sane stored number", () => {
    expect(readLearnedSeconds("3.2")).toBe(3.2);
    expect(readLearnedSeconds("1")).toBe(1);
    expect(readLearnedSeconds("120")).toBe(120);
  });

  it("believes nothing else", () => {
    for (const stored of [null, "", "abc", "0", "0.5", "-3", "121", "NaN", "Infinity", "{}"]) {
      expect(readLearnedSeconds(stored), String(stored)).toBeNull();
    }
  });
});
