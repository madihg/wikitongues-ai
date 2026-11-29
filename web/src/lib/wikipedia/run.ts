import type { SystemMode } from "@/lib/arena/system-mode";
import type { Passage } from "./passages";
import type { Translations } from "./copy-out";

/**
 * The bookkeeping of one translation run: which cell is waiting, working,
 * done or failed, how far the run is, and what to send next. Pure, so the
 * page's behaviour (what Stop leaves behind, what Retry picks up, what the
 * progress line says) is tested without a browser or a model.
 *
 * A cell is one passage in one column. Two columns side by side means two
 * cells, and two requests, per passage.
 */

export type Column = "base" | "system";

export type CellStatus = "queued" | "working" | "done" | "failed" | "stopped";

export interface Cell {
  status: CellStatus;
  /** The Igala text, once done. */
  text: string;
  /** Why it failed, in plain words. */
  error: string | null;
  /** When the request went out, for the seconds counter. */
  startedAt: number | null;
  /** How long the model took, once done. */
  latencyMs: number | null;
  /** The first answer broke a writing rule and was written again: the rules. */
  rewrittenFor: string[] | null;
  /** The model ran out of output allowance: the text may stop early. */
  cutShort: boolean;
}

export type Cells = Readonly<Record<string, Cell>>;

export interface Task {
  key: string;
  passage: Passage;
  column: Column;
}

/** How many requests are in flight at once. */
export const CONCURRENCY = 4;

/**
 * The most words one run takes. A model call is about twenty seconds and a
 * passage is about thirty words, so this is roughly ten minutes side by side.
 * A longer article is translated a few sections at a time.
 */
export const MAX_RUN_WORDS = 1500;

/**
 * What one model call takes, for the estimate shown before a first run: the
 * speed of the slowest model the page can open on. Once a run has finished
 * in this browser, the page uses what it measured instead (learnedSeconds).
 */
export const SECONDS_PER_CALL = 24;

export const EMPTY_CELL: Cell = {
  status: "queued",
  text: "",
  error: null,
  startedAt: null,
  latencyMs: null,
  rewrittenFor: null,
  cutShort: false,
};

export const cellKey = (passageId: string, column: Column) =>
  `${passageId}:${column}`;

/** The columns a mode shows, in reading order: base left, ours right. */
export function columnsForMode(mode: SystemMode): Column[] {
  if (mode === "system") return ["system"];
  if (mode === "base") return ["base"];
  return ["base", "system"];
}

/** Every cell of a new run, waiting. */
export function initialCells(passages: Passage[], columns: Column[]): Cells {
  const out: Record<string, Cell> = {};
  for (const p of passages)
    for (const c of columns) out[cellKey(p.id, c)] = EMPTY_CELL;
  return out;
}

/**
 * What to send, in reading order: passage by passage, both columns of a
 * passage together, so a row fills in before the next one starts. `only`
 * narrows it to the cells in those states (a retry sends failed and stopped
 * cells, never one that is done).
 */
export function tasksFor(
  passages: Passage[],
  columns: Column[],
  cells: Cells,
  only: readonly CellStatus[] = ["queued"],
): Task[] {
  const out: Task[] = [];
  for (const passage of passages) {
    for (const column of columns) {
      const key = cellKey(passage.id, column);
      const cell = cells[key];
      if (cell && only.includes(cell.status)) out.push({ key, passage, column });
    }
  }
  return out;
}

/** Stop: whatever has not finished is marked stopped, and can be resumed. */
export function stopCells(cells: Cells): Cells {
  const out: Record<string, Cell> = {};
  for (const [key, cell] of Object.entries(cells)) {
    out[key] =
      cell.status === "queued" || cell.status === "working"
        ? { ...cell, status: "stopped", startedAt: null }
        : cell;
  }
  return out;
}

/** Put the given cells back in line. */
export function requeueCells(cells: Cells, keys: readonly string[]): Cells {
  const out: Record<string, Cell> = { ...cells };
  for (const key of keys) if (out[key]) out[key] = EMPTY_CELL;
  return out;
}

export interface Progress {
  total: number;
  done: number;
  failed: number;
  stopped: number;
  /** Queued or working. */
  pending: number;
}

export function progressOf(cells: Cells): Progress {
  const p: Progress = { total: 0, done: 0, failed: 0, stopped: 0, pending: 0 };
  for (const cell of Object.values(cells)) {
    p.total += 1;
    if (cell.status === "done") p.done += 1;
    else if (cell.status === "failed") p.failed += 1;
    else if (cell.status === "stopped") p.stopped += 1;
    else p.pending += 1;
  }
  return p;
}

/** One column's finished translations, by passage id, for the copy buttons. */
export function translationsOf(
  passages: Passage[],
  column: Column,
  cells: Cells,
): Translations {
  const out: Record<string, string> = {};
  for (const p of passages) {
    const cell = cells[cellKey(p.id, column)];
    if (cell?.status === "done" && cell.text.trim()) out[p.id] = cell.text;
  }
  return out;
}

/** A rough wait, in seconds, for this many model calls. */
export function estimateSeconds(
  calls: number,
  secondsPerCall: number = SECONDS_PER_CALL,
): number {
  return Math.ceil(calls / CONCURRENCY) * secondsPerCall;
}

/**
 * How long the rest of a run will take, from how it has gone so far: null
 * until enough has finished to say (two calls), or when nothing is left.
 * Measured rather than assumed, so it is right for a fast model and a slow
 * one alike, and it corrects itself as the run goes.
 */
export function remainingSeconds(
  elapsedMs: number,
  settled: number,
  total: number,
): number | null {
  if (settled < 2 || settled >= total || elapsedMs <= 0) return null;
  return Math.ceil(((elapsedMs / settled) * (total - settled)) / 1000);
}

/** The fewest finished calls a measured speed is trusted from. */
export const MIN_CALLS_TO_LEARN = 3;

/**
 * What one call took in a finished run, in seconds, from the browser's own
 * clock (so the network and the lookups are in it): null when the run was too
 * short to say. Bounded, so one odd run cannot make the next estimate absurd.
 */
export function learnedSeconds(durationsMs: readonly number[]): number | null {
  const good = durationsMs.filter((d) => Number.isFinite(d) && d > 0);
  if (good.length < MIN_CALLS_TO_LEARN) return null;
  const mean = good.reduce((a, b) => a + b, 0) / good.length / 1000;
  return Math.min(120, Math.max(1, Math.round(mean * 10) / 10));
}

/** A stored speed, read back: only a sane number is believed. */
export function readLearnedSeconds(stored: string | null): number | null {
  if (stored === null) return null;
  const n = Number(stored);
  return Number.isFinite(n) && n >= 1 && n <= 120 ? n : null;
}

/** "about 40 seconds", "about 3 minutes": never a false precision. */
export function describeWait(seconds: number): string {
  if (seconds < 55) return `about ${Math.max(10, Math.round(seconds / 10) * 10)} seconds`;
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes === 1 ? "about a minute" : `about ${minutes} minutes`;
}

/** Can a failed request be worth sending again on its own? */
export function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

/** What a failed request is called on the page. */
export function failureMessage(status: number, serverMessage: string | null): string {
  if (status === 401)
    return "You are signed out. Sign in again in another tab, then retry.";
  if (status === 403) return "This account cannot use this page.";
  if (status === 0)
    return "The connection dropped. Check the internet and retry.";
  return serverMessage ?? `The request failed (${status}).`;
}
