"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SystemSwitch } from "./system-switch";
import { StandInNotice } from "./stand-in-notice";
import type { SystemMode } from "@/lib/arena/system-mode";
import { lookupArticle, type WikipediaArticle } from "@/lib/wikipedia/api";
import {
  parseWikipediaSource,
  type WikipediaHost,
} from "@/lib/wikipedia/source";
import {
  countWords,
  parseExtract,
  sectionLabel,
  type WikiSection,
} from "@/lib/wikipedia/sections";
import {
  passagesForSections,
  passagesForText,
  totalWords,
  type Passage,
} from "@/lib/wikipedia/passages";
import {
  assemblePlainText,
  assembleWikitext,
  translationEditSummary,
} from "@/lib/wikipedia/copy-out";
import {
  CONCURRENCY,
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
  type Column,
  type Task,
} from "@/lib/wikipedia/run";

/**
 * Translate a Wikipedia article into Igala, passage by passage.
 *
 * THE FLOW, IN THE ORDER A PERSON MEETS IT
 * 1. Give it an article: a link (or a title), or the text itself.
 * 2. For a link, tick the sections to translate. The introduction is ticked.
 * 3. Translate. Every passage goes out as its own small request, a few at a
 *    time, and each cell fills in as its answer lands.
 * 4. Copy the Igala text out, as plain text or ready for Wikipedia's editor.
 *
 * Wikipedia is read by the browser itself (lib/wikipedia/api.ts). The only
 * thing our server does is translate one passage (api/arena/translate).
 * Nothing is saved anywhere: leaving the page discards the run.
 *
 * WHICH MODELS. The page arrives with the pair to use (the base model and
 * our system on it), and names that pair in every request so a run stays on
 * one model. If the server answers with another pair, because the first
 * one's provider began refusing mid-run, the page follows it and says so.
 */

/** The base model and our system on it, as the page names them. */
export interface TranslatorPair {
  base: { slug: string; name: string };
  system: { slug: string; name: string };
}

type LookupState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "missing";
      host: WikipediaHost;
      asked: string;
      suggestions: string[];
    }
  | { status: "found"; article: WikipediaArticle; sections: WikiSection[] };

interface RunInfo {
  passages: Passage[];
  columns: Column[];
  /** The article the passages came from; null for pasted text. */
  article: WikipediaArticle | null;
}

interface TranslateAnswer {
  text: string;
  latencyMs: number;
  repaired: boolean;
  repairReasons: string[];
  repairSkippedForTime: boolean;
  cutShort: boolean;
  /** The pair that wrote it, when the server says. */
  pair: TranslatorPair | null;
}

/** A pair as the server describes it, or null when it is not one. */
function readPair(value: unknown): TranslatorPair | null {
  if (typeof value !== "object" || value === null) return null;
  const side = (v: unknown) => {
    if (typeof v !== "object" || v === null) return null;
    const o = v as Record<string, unknown>;
    return typeof o.slug === "string" && typeof o.name === "string"
      ? { slug: o.slug, name: o.name }
      : null;
  };
  const o = value as Record<string, unknown>;
  const base = side(o.base);
  const system = side(o.system);
  return base && system ? { base, system } : null;
}

/** A request that did not produce a translation. status 0: it never arrived. */
class TranslateFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Articles a first visitor can try with one click. Chosen on 2026-11-29 as
 * articles of the region that English Wikipedia has and Igala Wikipedia did
 * not yet: the case this page exists for.
 */
const EXAMPLES = ["Benue River", "Niger River", "Cassava"];

/**
 * Where this browser keeps what one call took with a given system, so the
 * estimate before the next run is a measured one. A convenience only: the
 * page works the same when the browser refuses storage.
 */
const speedKey = (systemSlug: string) => `wt-translate-seconds:${systemSlug}`;

function storedSpeed(systemSlug: string): number | null {
  if (typeof window === "undefined") return null;
  try {
    return readLearnedSeconds(window.localStorage.getItem(speedKey(systemSlug)));
  } catch {
    return null;
  }
}

function storeSpeed(systemSlug: string, seconds: number): void {
  try {
    window.localStorage.setItem(speedKey(systemSlug), String(seconds));
  } catch {
    // Private windows and blocked storage: the estimate stays the default.
  }
}

const COLUMN_TITLE: Record<Column, string> = {
  base: "Base model",
  system: "Our system",
};

const PRIMARY_BUTTON =
  "cursor-pointer rounded bg-accent px-4 py-2 text-sm font-medium text-accent-contrast hover:bg-accent-hover disabled:cursor-default disabled:opacity-40 max-[899px]:min-h-11";
const QUIET_BUTTON =
  "cursor-pointer rounded border border-border px-3 py-1.5 text-sm text-text-secondary hover:border-border-strong hover:text-text-primary disabled:cursor-default disabled:opacity-40 max-[899px]:min-h-11";

/** How far a section sits in from the left in the list: a step per depth. */
const sectionIndent = (level: number) => `${Math.max(0, level - 1) * 16}px`;

async function requestTranslation(
  task: Task,
  signal: AbortSignal,
  systemSlug: string,
): Promise<TranslateAnswer> {
  let res: Response;
  try {
    res = await fetch("/api/arena/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        passage: task.passage.text,
        mode: task.column,
        kind: task.passage.kind,
        // The pair this page is showing: the server uses it unless its
        // provider refuses outright.
        system: systemSlug,
      }),
      signal,
    });
  } catch {
    throw new TranslateFailure(failureMessage(0, null), 0);
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // A gateway error has no JSON body; the status says enough.
  }
  const field = (name: string) =>
    typeof data === "object" && data !== null
      ? (data as Record<string, unknown>)[name]
      : undefined;
  if (!res.ok) {
    const said = field("error");
    throw new TranslateFailure(
      failureMessage(res.status, typeof said === "string" ? said : null),
      res.status,
    );
  }
  const text = field("text");
  if (typeof text !== "string" || !text.trim()) {
    throw new TranslateFailure("The answer came back empty.", 502);
  }
  const reasons = field("repairReasons");
  return {
    text,
    latencyMs: typeof field("latencyMs") === "number" ? (field("latencyMs") as number) : 0,
    repaired: field("repaired") === true,
    repairReasons: Array.isArray(reasons)
      ? reasons.filter((r): r is string => typeof r === "string")
      : [],
    repairSkippedForTime: field("repairSkippedForTime") === true,
    cutShort: field("cutShort") === true,
    pair: readPair(field("pair")),
  };
}

/** One quiet second try for the failures a second try can fix. */
async function translateWithRetry(
  task: Task,
  signal: AbortSignal,
  systemSlug: () => string,
): Promise<TranslateAnswer> {
  try {
    return await requestTranslation(task, signal, systemSlug());
  } catch (e) {
    if (signal.aborted) throw e;
    if (!(e instanceof TranslateFailure) || !isRetryableStatus(e.status)) {
      throw e;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
    if (signal.aborted) throw e;
    return requestTranslation(task, signal, systemSlug());
  }
}

/** Copy to the clipboard, with the older way as a fallback. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}

function CopyButton({
  id,
  label,
  getText,
  copied,
  onCopied,
  disabled = false,
  primary = false,
}: {
  id: string;
  label: string;
  getText: () => string;
  copied: string | null;
  onCopied: (id: string) => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  const state =
    copied === id ? "Copied" : copied === `${id}:failed` ? "Could not copy" : label;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={async () => {
        const ok = await copyText(getText());
        onCopied(ok ? id : `${id}:failed`);
      }}
      className={primary ? PRIMARY_BUTTON : QUIET_BUTTON}
    >
      {state}
    </button>
  );
}

/** One cell: what a passage looks like in one column, in every state. */
function CellBody({
  cell,
  nowMs,
  onRetry,
  canRetry,
  heading,
}: {
  cell: Cell | undefined;
  nowMs: number;
  onRetry: () => void;
  canRetry: boolean;
  heading: boolean;
}) {
  if (!cell || cell.status === "queued") {
    return <p className="text-sm text-text-muted">Waiting</p>;
  }
  if (cell.status === "working") {
    const seconds =
      cell.startedAt !== null && nowMs > cell.startedAt
        ? Math.floor((nowMs - cell.startedAt) / 1000)
        : 0;
    return (
      <p className="flex items-center gap-2 text-sm text-text-tertiary">
        <span
          aria-hidden="true"
          className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent"
        />
        Translating{seconds >= 3 ? ` · ${seconds}s` : "…"}
      </p>
    );
  }
  if (cell.status === "stopped") {
    return <p className="text-sm text-text-muted">Stopped</p>;
  }
  if (cell.status === "failed") {
    return (
      <div>
        <p className="text-sm text-danger">{cell.error ?? "It failed."}</p>
        {canRetry && (
          <button type="button" onClick={onRetry} className={`mt-2 ${QUIET_BUTTON}`}>
            Retry this passage
          </button>
        )}
      </div>
    );
  }
  return (
    <div>
      <p
        className={`igala whitespace-pre-wrap text-base leading-relaxed text-text-primary ${
          heading ? "font-semibold" : ""
        }`}
      >
        {cell.text}
      </p>
      {cell.rewrittenFor && (
        <p className="mt-1 text-xs text-text-tertiary">
          Written twice
          {cell.rewrittenFor.length > 0
            ? `: the first attempt used ${cell.rewrittenFor.join(", ")}.`
            : "."}
        </p>
      )}
      {cell.cutShort && (
        <p className="mt-1 text-xs text-warning">
          This one may stop early.
          {canRetry && (
            <>
              {" "}
              <button
                type="button"
                onClick={onRetry}
                className="cursor-pointer underline underline-offset-2"
              >
                Translate it again
              </button>
            </>
          )}
        </p>
      )}
    </div>
  );
}

export function WikipediaTranslator({
  pair,
  preferred = null,
}: {
  /** The pair to translate with: the best one whose provider is answering. */
  pair: TranslatorPair;
  /** The registry's best pair: the one `pair` stands in for when they differ. */
  preferred?: TranslatorPair | null;
}) {
  const [sourceKind, setSourceKind] = useState<"link" | "text">("link");
  const [linkInput, setLinkInput] = useState("");
  const [textInput, setTextInput] = useState("");
  const [lookup, setLookup] = useState<LookupState>({ status: "idle" });
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [mode, setMode] = useState<SystemMode>("both");

  const [run, setRun] = useState<RunInfo | null>(null);
  const [cells, setCells] = useState<Cells>({});
  const [running, setRunning] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);

  // The pair in use. It starts as the page's and only changes if the server
  // answers with another one (the first pair's provider began refusing).
  // The ref is what requests read: a worker started before the change must
  // name the new pair in its next request.
  const [activePair, setActivePair] = useState<TranslatorPair>(pair);
  const activePairRef = useRef<TranslatorPair>(pair);
  const [tookOver, setTookOver] = useState<{
    from: TranslatorPair;
    to: TranslatorPair;
  } | null>(null);
  const baseName = activePair.base.name;
  const systemName = activePair.system.name;

  // The run in flight, for "about a minute left": when it started and how
  // many of its calls have come back.
  const [clock, setClock] = useState<{
    startedAt: number;
    total: number;
    settled: number;
  } | null>(null);
  // What one call took with each system the last time a run finished here.
  const [speeds, setSpeeds] = useState<Record<string, number>>(() => {
    const known = storedSpeed(pair.system.slug);
    return known === null ? {} : { [pair.system.slug]: known };
  });
  const secondsPerCall = speeds[activePair.system.slug] ?? SECONDS_PER_CALL;

  // A newer lookup or a newer run makes the older one's late answers void.
  const lookupTicket = useRef(0);
  const runTicket = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);

  // Leaving the page ends the run: nothing should keep spending in the dark.
  useEffect(() => {
    return () => {
      runTicket.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  // The seconds counters only tick while something is in flight.
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);

  const noteCopied = useCallback((id: string) => {
    setCopied(id);
    setTimeout(() => setCopied((c) => (c === id ? null : c)), 2000);
  }, []);

  // ── 1. the article ───────────────────────────────────────────────────────

  const findArticle = useCallback(async (input: string) => {
    const source = parseWikipediaSource(input);
    if (!source.ok) {
      setLookup({ status: "error", message: source.message });
      return;
    }
    const ticket = ++lookupTicket.current;
    setLookup({ status: "loading" });
    const answer = await lookupArticle(source.host, source.title);
    if (ticket !== lookupTicket.current) return;
    if (answer.kind === "failed") {
      setLookup({ status: "error", message: answer.message });
      return;
    }
    if (answer.kind === "missing") {
      setLookup({
        status: "missing",
        host: source.host,
        asked: source.title,
        suggestions: answer.suggestions,
      });
      return;
    }
    const sections = parseExtract(answer.article.extract);
    if (sections.length === 0) {
      setLookup({
        status: "error",
        message: "That article has no text to translate.",
      });
      return;
    }
    setLookup({ status: "found", article: answer.article, sections });
    // The introduction is what most people want first.
    setChosen(new Set([sections[0].id]));
  }, []);

  const article = lookup.status === "found" ? lookup.article : null;
  const sections = lookup.status === "found" ? lookup.sections : null;

  // What would be sent if Translate were pressed now.
  const planned = useMemo<Passage[]>(() => {
    if (sourceKind === "text") return passagesForText(textInput);
    if (!sections) return [];
    return passagesForSections(sections.filter((s) => chosen.has(s.id)));
  }, [sourceKind, textInput, sections, chosen]);
  const plannedWords = useMemo(() => totalWords(planned), [planned]);
  const plannedColumns = columnsForMode(mode);
  const plannedCalls = planned.length * plannedColumns.length;
  const tooLong = plannedWords > MAX_RUN_WORDS;
  const chosenCount = sections
    ? sections.filter((s) => chosen.has(s.id)).length
    : 0;

  // ── 2. the run ───────────────────────────────────────────────────────────

  const launch = useCallback((tasks: Task[]) => {
    if (tasks.length === 0) return;
    const mine = ++runTicket.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    const launchedAt = Date.now();
    setNowMs(launchedAt);
    setClock({ startedAt: launchedAt, total: tasks.length, settled: 0 });
    // How long each answered call took, by this browser's clock.
    const durations: number[] = [];
    const launchedOn = activePairRef.current.system.slug;
    const settle = () =>
      setClock((c) =>
        c && c.startedAt === launchedAt ? { ...c, settled: c.settled + 1 } : c,
      );

    const patch = (key: string, change: Partial<Cell>) =>
      setCells((prev) =>
        prev[key] ? { ...prev, [key]: { ...prev[key], ...change } } : prev,
      );

    const queue = [...tasks];
    const worker = async () => {
      for (;;) {
        if (runTicket.current !== mine) return;
        const task = queue.shift();
        if (!task) return;
        const sentAt = Date.now();
        patch(task.key, {
          status: "working",
          startedAt: sentAt,
          error: null,
        });
        try {
          const answer = await translateWithRetry(
            task,
            controller.signal,
            () => activePairRef.current.system.slug,
          );
          if (runTicket.current !== mine) return;
          durations.push(Date.now() - sentAt);
          settle();
          if (
            answer.pair &&
            answer.pair.system.slug !== activePairRef.current.system.slug
          ) {
            // Another pair wrote this one: follow it from here on.
            const from = activePairRef.current;
            activePairRef.current = answer.pair;
            setActivePair(answer.pair);
            setTookOver({ from, to: answer.pair });
          }
          patch(task.key, {
            status: "done",
            text: answer.text,
            latencyMs: answer.latencyMs,
            rewrittenFor: answer.repaired ? answer.repairReasons : null,
            cutShort: answer.cutShort,
            startedAt: null,
          });
        } catch (e) {
          // Stopped: the stop handler has already said what happened.
          if (runTicket.current !== mine) return;
          settle();
          patch(task.key, {
            status: "failed",
            error: e instanceof Error ? e.message : "It failed.",
            startedAt: null,
          });
        }
      }
    };
    void Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker),
    ).then(() => {
      if (runTicket.current !== mine) return;
      setRunning(false);
      setClock(null);
      // Remember how fast this system was, for the next estimate. A run that
      // changed model half way says nothing clean about either one.
      const finishedOn = activePairRef.current.system.slug;
      const seconds = learnedSeconds(durations);
      if (seconds !== null && finishedOn === launchedOn) {
        setSpeeds((prev) => ({ ...prev, [finishedOn]: seconds }));
        storeSpeed(finishedOn, seconds);
      }
    });
  }, []);

  const start = useCallback(() => {
    if (planned.length === 0 || tooLong) return;
    const columns = columnsForMode(mode);
    const fresh = initialCells(planned, columns);
    setTookOver(null);
    setRun({
      passages: planned,
      columns,
      article: sourceKind === "link" ? article : null,
    });
    setCells(fresh);
    launch(tasksFor(planned, columns, fresh));
    // Bring the first rows into view: the form above can be a screen tall.
    setTimeout(
      () =>
        resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      50,
    );
  }, [planned, tooLong, mode, sourceKind, article, launch]);

  const stop = useCallback(() => {
    runTicket.current += 1;
    abortRef.current?.abort();
    setRunning(false);
    setClock(null);
    setCells((prev) => stopCells(prev));
  }, []);

  /** Send again whatever is failed or stopped (or just the given cells). */
  const resume = useCallback(
    (onlyKeys?: string[]) => {
      if (!run || running) return;
      const again = tasksFor(run.passages, run.columns, cells, [
        "failed",
        "stopped",
        // A finished cell is only re-sent when it is named.
        ...(onlyKeys ? (["done"] as const) : []),
      ]).filter((t) => !onlyKeys || onlyKeys.includes(t.key));
      if (again.length === 0) return;
      setCells((prev) =>
        requeueCells(
          prev,
          again.map((t) => t.key),
        ),
      );
      launch(again);
    },
    [run, running, cells, launch],
  );

  const startOver = useCallback(() => {
    runTicket.current += 1;
    abortRef.current?.abort();
    setRunning(false);
    setClock(null);
    setRun(null);
    setCells({});
    setTookOver(null);
  }, []);

  // The translation on screen can be of an earlier article: finding another
  // one leaves it there until Translate or Clear is pressed.
  const runIsOfThisSource =
    run !== null &&
    (sourceKind === "text"
      ? run.article === null
      : run.article !== null &&
        article !== null &&
        run.article.url === article.url);

  const progress = useMemo(() => progressOf(cells), [cells]);
  const leftover = progress.failed + progress.stopped;
  // Time left, from how this run has gone so far.
  const secondsLeft =
    running && clock
      ? remainingSeconds(nowMs - clock.startedAt, clock.settled, clock.total)
      : null;

  // The switch also works on a finished run: it hides a column that was
  // translated, without asking for anything new. A column the run never had
  // cannot be shown; Translate again makes it.
  const visibleColumns = useMemo<Column[]>(() => {
    if (!run) return [];
    const wanted = columnsForMode(mode);
    const shown = run.columns.filter((c) => wanted.includes(c));
    return shown.length > 0 ? shown : run.columns;
  }, [run, mode]);

  // The column the Wikipedia copy is taken from: ours when it is on screen.
  const copyColumn: Column | null =
    visibleColumns.length === 0
      ? null
      : visibleColumns.includes("system")
        ? "system"
        : visibleColumns[0];
  const copyTranslations = useMemo(
    () =>
      run && copyColumn ? translationsOf(run.passages, copyColumn, cells) : {},
    [run, copyColumn, cells],
  );
  const copyReady = Object.keys(copyTranslations).length > 0;
  const copyMissing = run
    ? assemblePlainText(run.passages, copyTranslations).missing
    : 0;

  const gridCols =
    visibleColumns.length === 2 ? "lg:grid-cols-3" : "lg:grid-cols-2";

  // The page opened on a stand-in, or moved to one during a run.
  const standingInFor =
    preferred && preferred.system.slug !== activePair.system.slug
      ? preferred
      : null;

  return (
    <div className="flex flex-col gap-6">
      {standingInFor && (
        <StandInNotice
          preferredName={standingInFor.base.name}
          activeName={activePair.base.name}
        />
      )}
      {/* ── 1. the article ─────────────────────────────────────────────── */}
      <section
        aria-label="The article"
        className="rounded border border-border bg-surface p-4"
      >
        <div
          role="group"
          aria-label="Where the text comes from"
          className="mb-4 inline-flex rounded-md border border-border bg-surface p-0.5"
        >
          {(
            [
              ["link", "Wikipedia link"],
              ["text", "Paste text"],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              aria-pressed={sourceKind === kind}
              disabled={running}
              onClick={() => setSourceKind(kind)}
              className={`cursor-pointer rounded px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-default disabled:opacity-50 max-[899px]:min-h-11 ${
                sourceKind === kind
                  ? "bg-accent-subtle text-accent-text"
                  : "text-text-tertiary hover:text-text-primary"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {sourceKind === "link" ? (
          <div>
            <form
              className="flex flex-col gap-2 sm:flex-row sm:items-center"
              onSubmit={(e) => {
                e.preventDefault();
                void findArticle(linkInput);
              }}
            >
              <label htmlFor="wikipedia-link" className="sr-only">
                Wikipedia link or article title
              </label>
              <input
                id="wikipedia-link"
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                disabled={running}
                placeholder="https://en.wikipedia.org/wiki/Igala_people"
                className="min-h-11 flex-1 rounded border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={running || !linkInput.trim() || lookup.status === "loading"}
                className={PRIMARY_BUTTON}
              >
                {lookup.status === "loading" ? "Finding…" : "Find article"}
              </button>
            </form>
            <p className="mt-2 text-xs text-text-tertiary">
              Paste the address of an English Wikipedia article, or type its
              title. Or try one:{" "}
              {EXAMPLES.map((title, i) => (
                <span key={title}>
                  {i > 0 && ", "}
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => {
                      setLinkInput(title);
                      void findArticle(title);
                    }}
                    className="cursor-pointer text-accent-text underline underline-offset-2 disabled:cursor-default disabled:opacity-50"
                  >
                    {title}
                  </button>
                </span>
              ))}
              .
            </p>

            {lookup.status === "error" && (
              <p role="alert" className="mt-3 text-sm text-danger">
                {lookup.message}
              </p>
            )}

            {lookup.status === "missing" && (
              <div role="alert" className="mt-3 text-sm text-text-secondary">
                <p>
                  English Wikipedia has no article called &ldquo;{lookup.asked}
                  &rdquo;.
                  {lookup.suggestions.length > 0
                    ? " Did you mean one of these?"
                    : " Check the spelling, or paste the article's link."}
                </p>
                {lookup.suggestions.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {lookup.suggestions.map((title) => (
                      <button
                        key={title}
                        type="button"
                        onClick={() => {
                          setLinkInput(title);
                          void findArticle(title);
                        }}
                        className={QUIET_BUTTON}
                      >
                        {title}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {article && sections && (
              <div className="mt-4 border-t border-border pt-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-lg text-text-primary">{article.title}</h2>
                  <a
                    href={article.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm text-accent-text underline underline-offset-2"
                  >
                    Open on Wikipedia
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </div>
                {article.description && (
                  <p className="mt-1 text-sm text-text-secondary">
                    {article.description}
                  </p>
                )}
                {article.igala && (
                  <p className="mt-2 text-sm text-text-secondary">
                    This article already exists on Igala Wikipedia as{" "}
                    <a
                      href={article.igala.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent-text underline underline-offset-2"
                    >
                      {article.igala.title}
                    </a>
                    . A translation here can fill in what it is missing.
                  </p>
                )}
                {article.disambiguation && (
                  <p className="mt-2 text-sm text-warning">
                    This page only lists several articles that share a name.
                    Open the one you mean on Wikipedia and paste its link.
                  </p>
                )}

                <fieldset className="mt-4" disabled={running}>
                  <legend className="mb-2 flex w-full flex-wrap items-baseline justify-between gap-2 text-sm font-medium text-text-primary">
                    <span>
                      Sections to translate{" "}
                      <span className="ml-1 text-xs font-normal text-text-tertiary">
                        {chosenCount} of {sections.length} chosen
                      </span>
                    </span>
                    <span className="flex gap-3 text-xs font-normal">
                      <button
                        type="button"
                        onClick={() =>
                          setChosen(new Set(sections.map((s) => s.id)))
                        }
                        className="cursor-pointer text-accent-text underline underline-offset-2"
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => setChosen(new Set())}
                        className="cursor-pointer text-accent-text underline underline-offset-2"
                      >
                        None
                      </button>
                    </span>
                  </legend>
                  {/* Read down each column, the order the article has them.
                      Every section is on the page: a long article makes a
                      long list, never a hidden one. */}
                  <ul className="columns-1 gap-x-8 sm:columns-2 xl:columns-3">
                    {sections.map((s) => (
                      <li key={s.id} className="break-inside-avoid">
                        {s.under.map((group) => (
                          <p
                            key={`${group.level}:${group.heading}`}
                            className="flex min-h-9 items-center text-sm font-medium text-text-tertiary"
                            style={{ paddingLeft: sectionIndent(group.level) }}
                          >
                            <span className="min-w-0 truncate">
                              {group.heading}
                            </span>
                          </p>
                        ))}
                        <label
                          className="flex min-h-9 cursor-pointer items-center gap-2 text-sm text-text-secondary"
                          style={{ paddingLeft: sectionIndent(s.level) }}
                        >
                          <input
                            type="checkbox"
                            checked={chosen.has(s.id)}
                            onChange={(e) => {
                              const next = new Set(chosen);
                              if (e.target.checked) next.add(s.id);
                              else next.delete(s.id);
                              setChosen(next);
                            }}
                            className="h-4 w-4 accent-[var(--accent)]"
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {sectionLabel(s)}
                          </span>
                          <span className="shrink-0 text-xs tabular-nums text-text-muted">
                            {s.words.toLocaleString("en-US")} words
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </fieldset>
                <p className="mt-3 text-xs text-text-tertiary">
                  Text from{" "}
                  <a
                    href={article.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2"
                  >
                    Wikipedia
                  </a>
                  , shared under the{" "}
                  <a
                    href="https://creativecommons.org/licenses/by-sa/4.0/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2"
                  >
                    CC BY-SA 4.0
                  </a>{" "}
                  licence.
                </p>
              </div>
            )}
          </div>
        ) : (
          <div>
            <label
              htmlFor="wikipedia-text"
              className="mb-1 block text-sm text-text-secondary"
            >
              The English text
            </label>
            <textarea
              id="wikipedia-text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              disabled={running}
              rows={8}
              placeholder="Paste a paragraph or a whole section here."
              className="w-full resize-y rounded border border-border bg-surface px-3 py-2 text-sm leading-relaxed text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none disabled:opacity-50"
            />
            <p className="mt-1 text-xs text-text-tertiary">
              {countWords(textInput).toLocaleString("en-US")} words. Reference
              marks like [1] are removed for you.
            </p>
          </div>
        )}

        {/* ── what to show, and go ─────────────────────────────────────── */}
        {(sourceKind === "text" || article) && (
          <div className="mt-4 border-t border-border pt-4">
            <SystemSwitch
              mode={mode}
              onChange={setMode}
              baseName={baseName}
              systemName={systemName}
              disabled={running}
            />
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={start}
                disabled={running || planned.length === 0 || tooLong}
                className={PRIMARY_BUTTON}
              >
                {runIsOfThisSource && !running ? "Translate again" : "Translate"}
              </button>
              <p
                className={`text-sm ${tooLong ? "text-danger" : "text-text-tertiary"}`}
              >
                {planned.length === 0
                  ? sourceKind === "text"
                    ? "Paste some text first."
                    : "Tick at least one section."
                  : tooLong
                    ? `That is ${plannedWords.toLocaleString("en-US")} words. One run takes up to ${MAX_RUN_WORDS.toLocaleString("en-US")}: choose less, and translate the rest in a second run.`
                    : `${plannedWords.toLocaleString("en-US")} words in ${planned.length} ${
                        planned.length === 1 ? "passage" : "passages"
                      }, ${describeWait(estimateSeconds(plannedCalls, secondsPerCall))}.`}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* ── 2. the translation ─────────────────────────────────────────── */}
      {run && (
        <section
          ref={resultsRef}
          aria-label="The translation"
          className="scroll-mt-4"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="mb-1 text-base text-text-primary">
                {run.article
                  ? `Translation of ${run.article.title}`
                  : "Translation of the pasted text"}
              </h2>
              <p className="text-sm text-text-secondary" role="status" aria-live="polite">
                {running
                  ? `Translating: ${progress.done} of ${progress.total} done${
                      secondsLeft !== null
                        ? `, ${describeWait(secondsLeft)} left`
                        : ""
                    }.`
                  : progress.done === progress.total
                    ? progress.total === 1
                      ? "Done: translated."
                      : `Done: all ${progress.total} translated.`
                    : `${progress.done} of ${progress.total} translated${
                        progress.failed > 0 ? `, ${progress.failed} failed` : ""
                      }${progress.stopped > 0 ? `, ${progress.stopped} not started` : ""}.`}
              </p>
              <div
                className="mt-2 h-1.5 w-full max-w-md overflow-hidden rounded-full bg-surface-sunken"
                aria-hidden="true"
              >
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-500"
                  style={{
                    width: `${progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * 100)}%`,
                  }}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {running && (
                <button type="button" onClick={stop} className={QUIET_BUTTON}>
                  Stop
                </button>
              )}
              {!running && leftover > 0 && (
                <button
                  type="button"
                  onClick={() => resume()}
                  className={PRIMARY_BUTTON}
                >
                  Translate the {leftover} left
                </button>
              )}
              {!running && copyReady && (
                <CopyButton
                  id="wikitext-top"
                  label="Copy for Wikipedia"
                  copied={copied}
                  onCopied={noteCopied}
                  getText={() =>
                    assembleWikitext(run.passages, copyTranslations).text
                  }
                />
              )}
              {!running && (
                <button type="button" onClick={startOver} className={QUIET_BUTTON}>
                  Clear
                </button>
              )}
            </div>
          </div>

          {tookOver && (
            <p role="status" className="mb-3 text-sm text-warning">
              {tookOver.from.base.name} stopped answering during this run, so{" "}
              {tookOver.to.base.name} wrote the rest. Press Translate again for
              one consistent set.
            </p>
          )}

          {/* Column titles. */}
          <div
            className={`hidden gap-4 border-b border-border pb-2 lg:grid ${gridCols}`}
          >
            <p className="text-xs font-medium uppercase tracking-wide text-text-tertiary">
              English
            </p>
            {visibleColumns.map((column) => (
              <div key={column} className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-text-tertiary">
                  {COLUMN_TITLE[column]}
                  <span className="ml-2 font-normal normal-case tracking-normal text-text-muted">
                    {column === "base" ? baseName : systemName}
                  </span>
                </p>
              </div>
            ))}
          </div>

          <ol className="divide-y divide-border">
            {run.passages.map((p) => (
              <li
                key={p.id}
                className={`grid grid-cols-1 gap-x-4 gap-y-2 py-3 ${gridCols}`}
              >
                <div>
                  <p className="mb-1 text-xs font-medium uppercase tracking-wide text-text-muted lg:hidden">
                    English
                  </p>
                  <p
                    className={`text-sm leading-relaxed text-text-secondary ${
                      p.kind === "heading" ? "font-semibold text-text-primary" : ""
                    }`}
                  >
                    {p.text}
                  </p>
                </div>
                {visibleColumns.map((column) => {
                  const key = cellKey(p.id, column);
                  return (
                    <div key={column}>
                      <p className="mb-1 text-xs font-medium uppercase tracking-wide text-text-muted lg:hidden">
                        {COLUMN_TITLE[column]}
                      </p>
                      <CellBody
                        cell={cells[key]}
                        nowMs={nowMs}
                        canRetry={!running}
                        onRetry={() => resume([key])}
                        heading={p.kind === "heading"}
                      />
                    </div>
                  );
                })}
              </li>
            ))}
          </ol>

          {/* ── 3. take it away ────────────────────────────────────────── */}
          <div className="mt-6 rounded border border-border bg-surface-sunken p-4">
            <h2 className="text-sm font-semibold text-text-primary">
              Take it to Igala Wikipedia
            </h2>
            <ol className="mt-3 flex flex-col gap-4 text-sm text-text-secondary">
              <li>
                <p>
                  <span className="font-medium text-text-primary">
                    1. Copy the Igala text
                  </span>{" "}
                  ({copyColumn ? COLUMN_TITLE[copyColumn].toLowerCase() : ""}
                  ).
                  {copyReady && copyMissing > 0 && (
                    <span className="text-warning">
                      {" "}
                      {copyMissing} {copyMissing === 1 ? "passage is" : "passages are"}{" "}
                      not translated yet and will be left out.
                    </span>
                  )}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <CopyButton
                    id="wikitext"
                    label="Copy for Wikipedia"
                    primary
                    disabled={!copyReady}
                    copied={copied}
                    onCopied={noteCopied}
                    getText={() =>
                      assembleWikitext(run.passages, copyTranslations).text
                    }
                  />
                  <CopyButton
                    id="plain"
                    label="Copy as plain text"
                    disabled={!copyReady}
                    copied={copied}
                    onCopied={noteCopied}
                    getText={() =>
                      assemblePlainText(run.passages, copyTranslations).text
                    }
                  />
                  {copyColumn === "system" && run.columns.includes("base") && (
                    <CopyButton
                      id="base-plain"
                      label="Copy the base model's text"
                      disabled={
                        Object.keys(
                          translationsOf(run.passages, "base", cells),
                        ).length === 0
                      }
                      copied={copied}
                      onCopied={noteCopied}
                      getText={() =>
                        assemblePlainText(
                          run.passages,
                          translationsOf(run.passages, "base", cells),
                        ).text
                      }
                    />
                  )}
                </div>
                <p className="mt-2 text-xs text-text-tertiary">
                  &ldquo;Copy for Wikipedia&rdquo; writes each heading between
                  equals signs, the way Wikipedia&apos;s editor expects.
                </p>
              </li>
              <li>
                <span className="font-medium text-text-primary">
                  2. Read it and correct it.
                </span>{" "}
                This is a first draft written by a machine. A fluent speaker
                should check every sentence before it is published.
              </li>
              <li>
                <p>
                  <span className="font-medium text-text-primary">
                    3. Credit the source.
                  </span>{" "}
                  {run.article
                    ? "Wikipedia asks for this sentence in the edit summary when you save, so the authors of the English article are credited:"
                    : "If the text came from a Wikipedia article, name that article in the edit summary when you save, so its authors are credited."}
                </p>
                {run.article && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <code className="min-w-0 flex-1 break-words rounded border border-border bg-surface px-2 py-1.5 text-xs text-text-secondary">
                      {translationEditSummary(
                        run.article.host,
                        run.article.title,
                      )}
                    </code>
                    <CopyButton
                      id="summary"
                      label="Copy"
                      copied={copied}
                      onCopied={noteCopied}
                      getText={() =>
                        translationEditSummary(
                          run.article!.host,
                          run.article!.title,
                        )
                      }
                    />
                  </div>
                )}
              </li>
            </ol>
          </div>
        </section>
      )}
    </div>
  );
}
