import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireResearcher } from "@/lib/api-auth";
import {
  generateForCandidate,
  streamForCandidate,
  type RagChunk,
} from "@/lib/arena/providers";
import {
  describeViolations,
  streamWithRepairRound,
} from "@/lib/arena/repair-round";
import {
  buildV4FamilyTurn,
  isV4FamilyVersionLabel,
  runsRepairRound,
  servesGrammarBlock,
  type V4FamilyVersionLabel,
} from "@/lib/arena/frozen-exam";
import {
  referenceFormRefusal,
  renderReferenceForm,
  rendersReferenceForm,
} from "@/lib/arena/reference-form";
import {
  buildGrammarBlock,
  buildGrammarBlocksByRowSet,
  grammarRowSetKey,
} from "@/lib/arena/grammar-block";
import { asksForTone } from "@/lib/arena/tone-request";
import {
  encodeChatEvent,
  type ChatReply,
  type ChatStreamEvent,
  type ColumnStage,
} from "@/lib/arena/chat-stream";
import {
  formatServerTiming,
  timeStage,
  type TimedStage,
} from "@/lib/arena/server-timing";
import { searchRag } from "@/lib/rag";
import {
  retrieveGoldExamples,
  type GoldPoolEntry,
} from "@/lib/arena/gold-retrieval";
import { MAX_CHAT_MODELS } from "@/lib/arena/chat-selection";
import {
  noteProviderDown,
  providerRefusal,
} from "@/lib/arena/provider-refusal";
import {
  buildRetrievalV2,
  type RetrievalV2Result,
} from "@/lib/arena/retrieval-v2";
import {
  buildRetrievalV4,
  type RetrievalV4Result,
} from "@/lib/arena/retrieval-v4";
import { IGALA_SYSTEM_V2, buildUserTurnV2 } from "@/lib/generation-prompt-v2";
import { IGALA_SYSTEM_V3 } from "@/lib/generation-prompt-v3";
import {
  deadlineAlarm,
  hasBudgetForReference,
  turnDeadlineFrom,
  TURN_CUTOFF_NOTICE,
} from "@/lib/arena/turn-budget";
import { usableColdAnswer } from "@/lib/excluded-answers";

/**
 * POST /api/arena/chat - talk to several registered candidates at once.
 *
 * Built so a native speaker can judge candidates conversationally. Automatic
 * scoring cannot see most of what is wrong with this output: chrF on an
 * 18-character target says nothing about whether a greeting is usable, whether
 * the register is right, or whether an answer is fluent Yoruba wearing Igala
 * spelling. A speaker finds that in one exchange.
 *
 * WHY THE RETRIEVAL IS ASSEMBLED THE SAME WAY AS THE BENCHMARK
 * ------------------------------------------------------------
 * A "+ Igala RAG" candidate scored on the frozen bank receives BOTH retrieved
 * knowledge chunks and retrieved community gold exemplars. If chat served only
 * one of those, the reviewer would be judging a system we never measured and
 * do not deploy, and her verdict would not transfer to the numbers. So this
 * route reproduces the same composition.
 *
 * TWO GUARDS THAT MATTER HERE
 * ---------------------------
 * 1. Holdout-sourced gold is excluded. Nothing here is scored, so this is not
 *    contamination in the strict sense - but it stops a chat window from
 *    displaying a frozen benchmark answer to the very people whose independent
 *    judgement the benchmark depends on.
 * 2. consentTraining is honoured on the exemplar pool, because using a
 *    speaker's answer as an in-context demonstration is exactly the use that
 *    flag governs.
 *
 * THE REFERENCE FORM, HERE AND NOWHERE ELSE
 * -----------------------------------------
 * A rag-v4-5 column gets a second model pass once its answer has closed: the
 * same text rendered with tone marks on every word and no contraction
 * (reference-form.ts), the form Salem Ejeba and Lydia Wiernik asked to read
 * beside the community form. Chat is the only path that runs it. The fill,
 * the exam and the queue never see it, so no stored or judged answer changes
 * and no benchmark number moves (FR-10 of the Oct 8 PRD). A failure of that
 * pass costs the column its reference form and nothing else.
 */

/**
 * MUST BE A LITERAL. Next validates route segment config statically, before
 * any module graph is resolved, so `= CHAT_MAX_DURATION_S` fails the build
 * with "Invalid segment configuration export detected" - which is exactly how
 * this line broke production once already. A literal cannot import, so the
 * agreement with turn-budget.ts is enforced by test instead: route.test.ts
 * asserts this export equals CHAT_MAX_DURATION_S, and fails if either moves.
 * Change both together, or the test tells you that you did not.
 */
export const maxDuration = 120;

interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/** How many exemplars and knowledge chunks a RAG candidate receives. */
const GOLD_K = 8;
const RAG_K = 4;

/** Cached across models within one request - the pool is identical for each. */
async function loadGoldPool(): Promise<GoldPoolEntry[]> {
  const rows = await prisma.coldAuthorAnswer.findMany({
    where: { isDemo: false, consentTraining: true, ...usableColdAnswer },
    select: {
      id: true,
      promptId: true,
      answerText: true,
      bucket: true,
      consentTraining: true,
      isDemo: true,
      verificationStatus: true,
      prompt: {
        select: { promptId: true, text: true, isHoldout: true, bucket: true },
      },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    promptId: r.promptId,
    promptRef: r.prompt.promptId,
    promptText: r.prompt.text,
    answerText: r.answerText,
    bucket: r.bucket ?? r.prompt.bucket,
    isHoldout: r.prompt.isHoldout,
    isDemo: r.isDemo,
    consentTraining: r.consentTraining,
    verificationStatus: r.verificationStatus,
  }));
}

/**
 * The v1 retrieval context: encyclopedic chunks and gold exemplars for
 * candidates still on the original composition. The two legs are independent,
 * so they run concurrently.
 */
async function loadV1Context(userMessage: string): Promise<{
  ragContext: RagChunk[];
  goldExamples: { id: string; question: string; answer: string }[];
}> {
  const [ragContext, goldPool] = await Promise.all([
    searchRag(userMessage, "igala", RAG_K)
      .then((entries) =>
        entries.map((e) => ({
          id: e.id,
          content: e.content,
          topic: e.topic,
          chunkType: e.chunkType,
        })),
      )
      // Degrade loudly in the response rather than silently serving nothing.
      .catch(() => [] as RagChunk[]),
    loadGoldPool(),
  ]);
  const retrieved = retrieveGoldExamples(
    // A free-text question belongs to no prompt. Marking it holdout keeps the
    // guard at its strictest, so no frozen-bank answer can be displayed here.
    {
      promptId: "__chat__",
      text: userMessage,
      bucket: null,
      isHoldout: true,
    },
    goldPool,
    { k: GOLD_K },
  );
  return {
    ragContext,
    goldExamples: retrieved.examples.map((e) => ({
      id: e.id,
      question: e.question,
      answer: e.answer,
    })),
  };
}

/** The most prior turns one column's history may carry. */
const MAX_HISTORY_TURNS = 60;

/**
 * Read `histories`: prior turns keyed by candidate slug. Anything that is not
 * a well-formed turn is dropped rather than refused, and an empty turn is
 * dropped too (a provider rejects a message with no content). An absent or
 * malformed field gives an empty map, which means "use the shared history".
 */
function parseHistories(raw: unknown): Map<string, ChatTurn[]> {
  const out = new Map<string, ChatTurn[]>();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
  for (const [slug, turns] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(turns)) continue;
    const clean: ChatTurn[] = [];
    for (const t of turns) {
      if (!t || typeof t !== "object") continue;
      const { role, content } = t as { role?: unknown; content?: unknown };
      if (role !== "user" && role !== "assistant") continue;
      if (typeof content !== "string" || !content.trim()) continue;
      clean.push({ role, content });
    }
    out.set(slug, clean.slice(-MAX_HISTORY_TURNS));
  }
  return out;
}

/**
 * The stream a turn returns when the deadline arrived before any model could
 * be called - during retrieval, the one pre-flush stage slow enough to spend a
 * whole budget.
 *
 * It is the ORDINARY wire format, not a special case: one `reply` per selected
 * column, each closed, each carrying the same plain-language cutoff notice a
 * mid-stream cutoff carries. A client needs no new code to render it, and the
 * reviewer gets a sentence instead of a bodiless gateway error.
 */
function cutoffOnlyStream(
  ordered: { slug: string; name: string }[],
  requestStart: number,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const candidate of ordered) {
        controller.enqueue(
          encoder.encode(
            encodeChatEvent({
              type: "reply",
              reply: {
                slug: candidate.slug,
                name: candidate.name,
                // Nothing was generated, so there is nothing to keep and
                // nothing to account for. The notice is the whole answer.
                text: "",
                latencyMs: Date.now() - requestStart,
                tokensIn: null,
                tokensOut: null,
                retrievedChunks: 0,
                retrievedExemplars: 0,
                error: TURN_CUTOFF_NOTICE,
              },
            }),
          ),
        );
      }
      controller.close();
    },
  });
}

export async function POST(req: Request) {
  // Server-Timing instrumentation. Every stage measured here is one that
  // completes BEFORE the response head is flushed, which on a streaming
  // response is the only thing a header can honestly report - see
  // server-timing.ts for what that excludes and where those numbers live
  // instead. The point is that "why is the chat slow" becomes a question you
  // answer from the network tab: retrieval build per version, separately
  // timed, next to the total time before the first byte.
  const requestStart = Date.now();
  // The whole turn is on one clock from here. Everything downstream - the
  // repair round's re-ask decision, the mid-stream cutoff - measures against
  // this single absolute moment rather than its own timer.
  const deadlineAt = turnDeadlineFrom(requestStart);
  let authMs = 0;
  let candidatesMs = 0;
  let retrievalV1Ms = 0;
  let retrievalV2Ms = 0;
  let retrievalV4Ms = 0;

  // The response head, built the same way whichever of the two streams below
  // is returned. Names and durations only, never a `desc` - the only free text
  // in reach of this route is the reviewer's question and the candidate
  // registry, and neither belongs in a response header. The stage SET is fixed
  // rather than conditional on the selection, so the header's shape describes
  // the route, not the request. formatServerTiming enforces an allowlist of
  // stage names, so a stage timed per candidate or per question could not
  // reach the wire even if someone added one - a candidate slug looks exactly
  // like a safe token, and only enumeration stops it.
  const chatStreamHeaders = (): HeadersInit => {
    const timingStages: TimedStage[] = [
      { name: "auth", durMs: authMs },
      { name: "candidates", durMs: candidatesMs },
      { name: "retrieval-v1", durMs: retrievalV1Ms },
      { name: "retrieval-v2", durMs: retrievalV2Ms },
      { name: "retrieval-v4", durMs: retrievalV4Ms },
      { name: "total", durMs: Date.now() - requestStart },
    ];
    return {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Server-Timing": formatServerTiming(timingStages),
    };
  };

  const guard = await timeStage(
    () => requireResearcher(),
    (ms) => (authMs = ms),
  );
  if (guard.error) return guard.error;

  let body: { slugs?: unknown; messages?: unknown; histories?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const slugs = Array.isArray(body.slugs)
    ? body.slugs.filter((s): s is string => typeof s === "string")
    : [];
  const messages = Array.isArray(body.messages)
    ? (body.messages.filter(
        (m): m is ChatTurn =>
          !!m &&
          typeof m === "object" &&
          (m as ChatTurn).role !== undefined &&
          typeof (m as ChatTurn).content === "string",
      ) as ChatTurn[])
    : [];

  if (slugs.length === 0) {
    return NextResponse.json({ error: "No models selected" }, { status: 400 });
  }
  if (slugs.length > MAX_CHAT_MODELS) {
    return NextResponse.json(
      { error: `At most ${MAX_CHAT_MODELS} models per message` },
      { status: 400 },
    );
  }

  const last = [...messages].reverse().find((m) => m.role === "user");
  if (!last?.content.trim()) {
    return NextResponse.json({ error: "No user message" }, { status: 400 });
  }
  const userMessage = last.content.trim();
  // Everything before the final user turn is prior conversation.
  const sharedHistory = messages.slice(0, messages.lastIndexOf(last));
  // EACH COLUMN ITS OWN CONVERSATION. `messages` carries one history for
  // every model, which is the first column's: a second model then continued
  // a conversation whose earlier answers were another model's, and the
  // side-by-side comparison stopped being independent after the first
  // question. A client that knows better sends `histories`, the prior turns
  // per slug, and a column named there reads its own. A column that is not
  // named, and any older client, gets the shared history exactly as before.
  const ownHistories = parseHistories(body.histories);
  const historyOf = (slug: string): ChatTurn[] =>
    ownHistories.get(slug) ?? sharedHistory;

  const candidates = await timeStage(
    () =>
      prisma.candidateModel.findMany({
        where: { slug: { in: slugs }, archived: false },
      }),
    (ms) => (candidatesMs = ms),
  );
  if (candidates.length === 0) {
    return NextResponse.json({ error: "No such candidates" }, { status: 404 });
  }

  // provider "derived" (scripts/derive-tone-stripped-arms.ts) never resolves
  // to a real endpoint - it exists only to be scored, so a request naming one
  // gets a clear refusal instead of a provider-probe crash deep in
  // generateForCandidate.
  const derivedRequested = candidates.filter((c) => c.provider === "derived");
  if (derivedRequested.length > 0) {
    return NextResponse.json(
      {
        error: `Cannot chat with a derived arm (measurement-only, never served): ${derivedRequested
          .map((c) => c.slug)
          .join(", ")}`,
      },
      { status: 400 },
    );
  }

  // Order the answers the way the caller listed the models, so the columns a
  // reviewer reads left-to-right match the order that was chosen for her.
  // Decided BEFORE retrieval, because the deadline can arrive during retrieval
  // too and the cutoff response below has to know which columns to close.
  const bySlug = new Map(candidates.map((c) => [c.slug, c]));
  const ordered = slugs
    .map((s) => bySlug.get(s))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  // rag-v2/rag-v3 and every v4-FAMILY candidate use their versioned
  // retrieval paths exclusively, so the v1 retrieval below only runs when a
  // v1 RAG candidate is actually selected - v1 composition for v1 candidates
  // stays byte-identical either way. The v4 family is asked as a SET
  // (frozen-exam.ts owns the list) so a new arm cannot be half-wired: before
  // this, rag-v4-1-norepair fell through to v1 retrieval here while the
  // build below never ran for it.
  const needsRetrieval = candidates.some(
    (c) =>
      c.ragEnabled &&
      c.versionLabel !== "rag-v2" &&
      c.versionLabel !== "rag-v3" &&
      !isV4FamilyVersionLabel(c.versionLabel),
  );

  // The three per-version context builds are independent of each other, so
  // they run CONCURRENTLY - a mixed selection (a v1 candidate beside a v3 and
  // a v4) used to pay for all three sequentially before any model was even
  // called. Each build keeps its exact former inputs, so every version's
  // composition stays byte-identical.
  //
  // One v2 context per request, shared by every rag-v2 AND rag-v3 candidate -
  // v3 changes only the system prompt (the enshrined grammar), never the
  // retrieval composition, so the two labels share one build. A free-text
  // chat question belongs to no prompt, so promptId is synthetic and
  // isHoldout is forced true: the strictest guard, so no frozen-bank answer
  // can ever be displayed to the very reviewers whose independent judgement
  // the benchmark depends on.
  //
  // rag-v4 gets its OWN build (never shared with v2/v3): its retrieval
  // composition differs - source-diversified parallel pairs plus the
  // corrections block - so sharing would either change the v2/v3 serving
  // (forbidden: those paths are frozen for comparability) or serve v4
  // candidates a context nobody registered. Same synthetic-holdout guard.
  // Every other v4-FAMILY label SHARES the v4 build: v4.1 and v4.2 change
  // only the system prompt and add the repair round, never the retrieval
  // composition (the spec pins retrieval-v4.ts unchanged), so they share one
  // build the same way rag-v2 and rag-v3 share the v2 build.
  const chatQuery = {
    promptId: "__chat__",
    text: userMessage,
    bucket: null,
    isHoldout: true,
  };
  // The same predicate buildGrammarBlock applies to chatQuery.text, so the
  // row-set keys below name exactly the rows each block read.
  const chatAllowsTone = asksForTone(userMessage);
  //
  // Each leg is timed SEPARATELY even though they run concurrently: they are
  // the stages a "the v4 arm feels slow" report needs disambiguated, and a
  // single combined number would only ever report the slowest one.
  //
  // AND THE DEADLINE APPLIES HERE TOO. Retrieval runs BEFORE the response head
  // is flushed, so a turn that spends its whole budget assembling references
  // has no open stream to explain itself down - it is exactly the bodiless
  // gateway error again, one stage earlier. So the build races the same
  // deadline, and if the deadline wins the route answers with the ordinary
  // NDJSON stream: one closed column per model, each carrying the cutoff
  // notice. The abandoned queries finish into nothing, as they do when a
  // client disconnects.
  const retrievalAlarm = deadlineAlarm(deadlineAt);
  const built = await Promise.race([
    Promise.all([
      candidates.some(
        (c) => c.versionLabel === "rag-v2" || c.versionLabel === "rag-v3",
      )
        ? timeStage(
            () => buildRetrievalV2(prisma, chatQuery),
            (ms) => (retrievalV2Ms = ms),
          )
        : Promise.resolve<RetrievalV2Result | null>(null),
      candidates.some((c) => isV4FamilyVersionLabel(c.versionLabel))
        ? timeStage(
            () => buildRetrievalV4(prisma, chatQuery),
            (ms) => (retrievalV4Ms = ms),
          )
        : Promise.resolve<RetrievalV4Result | null>(null),
      needsRetrieval
        ? timeStage(
            () => loadV1Context(userMessage),
            (ms) => (retrievalV1Ms = ms),
          )
        : Promise.resolve({
            ragContext: [] as RagChunk[],
            goldExamples: [] as {
              id: string;
              question: string;
              answer: string;
            }[],
          }),
      // The grammar block is its OWN leg, never folded into the v4 build:
      // the v4 build is shared by every v4-family column and is frozen for
      // comparability. Only the labels servesGrammarBlock names read it.
      // Labels can read different row sets (rag-v4-5 adds its own chunkType,
      // grammarChunkTypesFor), so one block is built per distinct set the
      // turn's columns need, keyed by that set, and a column reads its own.
      buildGrammarBlocksByRowSet(
        candidates
          .map((c) => c.versionLabel)
          .filter(
            (l): l is V4FamilyVersionLabel =>
              isV4FamilyVersionLabel(l) && servesGrammarBlock(l),
          ),
        (label) => buildGrammarBlock(prisma, chatQuery, label),
        chatAllowsTone,
      ),
    ]),
    retrievalAlarm.reached,
  ]);
  // Unconditional, on both outcomes: a live timer holds the event loop open
  // for the rest of the budget.
  retrievalAlarm.cancel();

  if (built === "deadline") {
    return new Response(cutoffOnlyStream(ordered, requestStart), {
      headers: chatStreamHeaders(),
    });
  }
  const [v2, v4, v1, grammarByRowSet] = built;
  const { ragContext, goldExamples } = v1;

  // STREAMING, NOT BUFFERING. The buffered version held the response until
  // the SLOWEST provider finished its LAST token - the reviewer stared at a
  // spinner for the entire completion time, which is what "the v3 arm is
  // slow" mostly was. Now every model's tokens are forwarded as they arrive,
  // multiplexed over one NDJSON response (see chat-stream.ts). Each model's
  // closing `reply` event carries the exact object the buffered contract
  // returned, so accounting and error semantics are unchanged - one dead
  // provider key still must not blank the whole comparison.
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: ChatStreamEvent) => {
        try {
          controller.enqueue(encoder.encode(encodeChatEvent(event)));
        } catch {
          // The client went away mid-stream; the providers' own iteration
          // still runs to completion, there is just nobody left to tell.
        }
      };

      // Per-column state the DEADLINE has to be able to reach: what has
      // already gone out on the wire for this column, and whether the column
      // has closed itself yet. Without this the cutoff below could only close
      // columns by throwing away everything they had streamed, which is the
      // half-fix - a red card instead of a red card with the answer in it.
      const columns = ordered.map((candidate) => ({
        candidate,
        started: Date.now(),
        streamed: "",
        settled: false,
      }));
      type Column = (typeof columns)[number];

      // A column closes EXACTLY ONCE, by whichever arrives first: its model,
      // a provider error, or the turn deadline.
      const settle = (column: Column, reply: ChatReply) => {
        if (column.settled) return;
        column.settled = true;
        send({ type: "reply", reply });
      };

      // THE REFERENCE FORM, AFTER THE COLUMN HAS CLOSED (rag-v4-5 only).
      //
      // The second pass runs once the `reply` event is out, so the answer the
      // reviewer judges is complete and on the wire before the rendering is
      // even requested, and nothing the rendering does can reach it. It is
      // delivered as its own additive `reference` event: an old client drops
      // the line and sees exactly the column it saw before. A `rendering`
      // stage goes out first, so the status line says what the still-open
      // stream is for (the client has already released its composer: see
      // allRepliesClosed). It races the same turn deadline as everything
      // else; if the deadline wins, the stream closes on the column's answer
      // with no cutoff notice, because the column already carries everything
      // it was asked for. A provider failure is logged and the column simply
      // has no reference form; so does an empty or refused rendering.
      //
      // Whatever the outcome, the column hears that the pass is over: a pass
      // that delivers nothing sends the empty-text `reference` signal, so its
      // status line leaves "rendering" now instead of when the slowest column
      // closes the stream. (At the deadline the stream is closing anyway and
      // the signal may not get out; the client settles rendering columns at
      // stream end for exactly that case.)
      const renderReference = async (column: Column, communityText: string) => {
        send({
          type: "stage",
          slug: column.candidate.slug,
          stage: "rendering",
        });
        const alarm = deadlineAlarm(deadlineAt);
        let delivered = false;
        try {
          const rendered = await Promise.race([
            renderReferenceForm(
              column.candidate,
              communityText,
              generateForCandidate,
            ),
            alarm.reached,
          ]);
          if (rendered === "deadline") return;
          // Empty, pinned at its cap, or missing a quarter of the answer: a
          // partial rendering beside a full answer is worse than none.
          const refusal = referenceFormRefusal(rendered);
          if (refusal !== null) {
            console.warn(
              `chat: reference form not shown for ${column.candidate.slug}: ${refusal}`,
            );
            return;
          }
          send({
            type: "reference",
            slug: column.candidate.slug,
            text: rendered.text,
            report: rendered.report,
            latencyMs: rendered.latencyMs,
            tokensIn: rendered.tokensIn,
            tokensOut: rendered.tokensOut,
          });
          delivered = true;
        } catch (e) {
          console.warn(
            `chat: reference form skipped for ${column.candidate.slug}: ${(e as Error).message?.slice(0, 200)}`,
          );
        } finally {
          alarm.cancel();
          if (!delivered) {
            send({
              type: "reference",
              slug: column.candidate.slug,
              text: "",
              report: null,
              latencyMs: null,
              tokensIn: null,
              tokensOut: null,
            });
          }
        }
      };

      const runColumn = async (column: Column) => {
        const candidate = column.candidate;
        // This column's own prior turns (see historyOf above).
        const history = historyOf(candidate.slug);
        // Advisory progress for this column. A streaming column narrates
        // itself through its deltas; these events cover the gaps where it
        // cannot - the seconds before the first token, and the pause on the
        // repaired arm while the serving lint reads a finished attempt.
        // Fixed enum values only: no prompt text, no model id, nothing a
        // client could render as content.
        const sendStage = (stage: ColumnStage) =>
          send({ type: "stage", slug: candidate.slug, stage });
        const isV2 =
          (candidate.versionLabel === "rag-v2" ||
            candidate.versionLabel === "rag-v3") &&
          v2 !== null;
        // v4Label is the ONE place the column's v4-family identity is
        // decided; isRepaired follows from the shared label registry, so the
        // repaired arms and the plain ones can never disagree with the exam.
        const v4Label = isV4FamilyVersionLabel(candidate.versionLabel)
          ? candidate.versionLabel
          : null;
        const isV4Family = v4Label !== null && v4 !== null;
        const isRepaired = isV4Family && runsRepairRound(v4Label);
        // This column's own grammar block: the one built for its row set.
        const grammar =
          v4Label !== null
            ? (grammarByRowSet?.get(grammarRowSetKey(v4Label, chatAllowsTone)) ??
              null)
            : null;
        // Every delta is BOTH sent and remembered: the remembered copy is
        // what a deadline-cut column serves as its partial answer, so the
        // reviewer keeps the text she was already reading.
        const onDelta = (delta: string) => {
          column.streamed += delta;
          send({ type: "delta", slug: candidate.slug, text: delta });
        };
        let reply: ChatReply;
        try {
          // The v2/v3 path swaps all three levers at once: dictionary +
          // parallel examples appended to the user turn (dictionary last,
          // immediately above the question - the DiPMT position), gold
          // exemplars as prior turns, and the version's system prompt - the
          // ONLY thing that differs between rag-v2 and rag-v3. The v4 path
          // is the same shape with its own retrieval build (corrections
          // block + register-guarded, source-diversified pairs) and
          // IGALA_SYSTEM_V4. Everything flows through the same
          // streamForCandidate call so latency/token accounting and error
          // handling stay identical.
          //
          // rag-v4-1 STREAMS TOO, repair applied after. It used to be the
          // one buffered column, because the repair round must see a
          // complete answer before it can judge it. But v4.1 is the
          // default-selected model, so buffering made the first thing every
          // reviewer saw a blank panel for the length of TWO generations -
          // 30-60s on an open-ended question, with no feedback. Now the
          // first attempt streams like any other column; if the checker
          // finds violations, a `revision` event tells the client to discard
          // what it has and names the rule families in plain language, and
          // the repaired attempt streams in its place. The closing `reply`
          // still carries the final text, so the FINAL RENDERED TEXT is
          // exactly what the buffered round would have produced - which is
          // what the exam measures (streamWithRepairRound and
          // generateWithRepairRound share one core, pinned by test).
          //
          // Both v4-family labels assemble their request through
          // buildV4FamilyTurn, the same builder the eval-generation route
          // and the frozen exam use, so chat cannot drift from the measured
          // composition. The only addition is conversationHistory: chat is a
          // conversation, the exam is one prompt.
          const v4Turn = isV4Family
            ? buildV4FamilyTurn(
                v4Label,
                { text: userMessage, bucket: null },
                v4!,
                grammar ?? undefined,
              )
            : null;
          // Every arm announces that its provider call has started, so a
          // column that has not produced a token yet still says something
          // truer than nothing. On the repaired arm the wrapper below also
          // marks the gap between attempts: attempt one returns, the lint
          // runs (`checking`), and if it re-asks, attempt two announces
          // `writing` again as it goes out.
          sendStage("writing");
          let attempt = 0;
          const result = isRepaired
            ? await streamWithRepairRound(
                candidate,
                { ...v4Turn!.args, conversationHistory: history },
                async (a, onAttemptDelta) => {
                  attempt += 1;
                  if (attempt > 1) sendStage("writing");
                  const generated = await streamForCandidate(
                    candidate,
                    a,
                    onAttemptDelta,
                  );
                  // Only the FIRST attempt is checked; after the second the
                  // column is finished and the `reply` event says so.
                  if (attempt === 1) sendStage("checking");
                  return generated;
                },
                {
                  onDelta,
                  onRevision: (violations, applied) => {
                    // An APPLIED revision replaces the column, so the
                    // partial text held for the deadline is superseded too:
                    // a cutoff during the rewrite must show the rewrite's
                    // prefix, never the abandoned first attempt.
                    if (applied) column.streamed = "";
                    send({
                      type: "revision",
                      slug: candidate.slug,
                      reasons: describeViolations(violations),
                      // Absent means applied - the historical meaning, and
                      // what every client already does with it.
                      ...(applied ? {} : { applied: false }),
                    });
                  },
                },
                // R8.3: saturation is requested behavior when the question
                // itself asks about tone. Same gate as the exam's.
                v4Turn!.opts,
                // THE ONLY CALLER THAT PASSES A BUDGET. The exam and the
                // eval route pass none and keep their exact behaviour; here
                // a lint violation found with no time left to rewrite keeps
                // the first answer instead of losing both to a 504.
                { deadlineMs: deadlineAt },
              )
            : isV4Family
              ? await streamForCandidate(
                  candidate,
                  { ...v4Turn!.args, conversationHistory: history },
                  onDelta,
                )
              : isV2
                ? await streamForCandidate(
                    candidate,
                    {
                      userMessage: buildUserTurnV2(userMessage, v2!, null),
                      conversationHistory: history,
                      goldExamples: v2!.exampleTurns,
                      systemPromptOverride:
                        candidate.versionLabel === "rag-v3"
                          ? IGALA_SYSTEM_V3
                          : IGALA_SYSTEM_V2,
                    },
                    onDelta,
                  )
                : await streamForCandidate(
                    candidate,
                    {
                      userMessage,
                      conversationHistory: history,
                      ragContext,
                      goldExamples,
                    },
                    onDelta,
                  );
          reply = {
            slug: candidate.slug,
            name: candidate.name,
            text: result.text,
            latencyMs: result.latencyMs,
            tokensIn: result.tokensIn ?? null,
            tokensOut: result.tokensOut ?? null,
            // For v2/v4, "chunks" is the served lexicon + parallel (+ v4
            // corrections) material - the audit-trail ids minus the gold
            // exemplars.
            retrievedChunks: isV4Family
              ? v4!.contextIds.filter((id) => !id.startsWith("gold:")).length +
                (servesGrammarBlock(v4Label) && grammar
                  ? grammar.grammarIds.length
                  : 0)
              : isV2
                ? v2!.contextIds.filter((id) => !id.startsWith("gold:")).length
                : candidate.ragEnabled
                  ? ragContext.length
                  : 0,
            retrievedExemplars: isV4Family
              ? v4!.exampleTurns.length
              : isV2
                ? v2!.exampleTurns.length
                : candidate.ragEnabled
                  ? goldExamples.length
                  : 0,
            error: null,
          };
        } catch (e) {
          // One dead provider key must not blank the whole comparison - the
          // other models still have something worth reading.
          //
          // The partial text is KEPT here for the same reason the deadline
          // path keeps it: a provider that dies mid-stream (a 5xx from the
          // host, a dropped socket) has already put real tokens on the
          // reviewer's screen, and replacing them with a bare error string is
          // the empty-card failure again, one layer down. Text and error are
          // independent all the way to the component that renders them.
          //
          // A provider that refuses outright (no credit, no valid key) is
          // remembered for a few minutes, so the Chat tab's next load opens
          // on a pair that can answer (pair-health.ts). This column still
          // reports its own error: the chat never swaps a model mid-answer.
          const refusal = providerRefusal(e);
          if (refusal) noteProviderDown(candidate, refusal);
          reply = {
            slug: candidate.slug,
            name: candidate.name,
            text: column.streamed,
            latencyMs: Date.now() - column.started,
            tokensIn: null,
            tokensOut: null,
            retrievedChunks: 0,
            retrievedExemplars: 0,
            error: (e as Error).message.slice(0, 300),
          };
        }
        // Read BEFORE settle: a column the deadline already closed (with its
        // partial text and the cutoff notice) is settled by the time a slow
        // provider returns here, settle() is then a no-op, and `reply` holds
        // an answer the reviewer never received. Rendering that would pay for
        // a second call to annotate text nobody saw.
        const served = !column.settled;
        settle(column, reply);
        // Only an answer this column actually served is rendered, only with
        // enough of the turn left for the pass to land (a rendering that
        // cannot arrive is still paid for), and never a failed or empty one.
        if (
          served &&
          rendersReferenceForm(candidate.versionLabel) &&
          reply.error === null &&
          reply.text.trim().length > 0 &&
          hasBudgetForReference(deadlineAt)
        ) {
          await renderReference(column, reply.text);
        }
      };

      // THE DEADLINE, ENFORCED.
      //
      // Past this point the platform is going to kill the function, and when
      // it does the client gets a gateway error with no body: no partial text,
      // no reason, nothing to render but an empty red card. So the route stops
      // FIRST, on its own terms, and spends its remaining margin saying what
      // happened through the wire format the client already speaks - one
      // `reply` per unfinished column, carrying the text that column had
      // already streamed plus a plain-language note in `error`.
      //
      // The abandoned provider calls keep running to completion in the
      // background; there is simply nobody left to tell, exactly as when a
      // client disconnects mid-stream.
      const alarm = deadlineAlarm(deadlineAt);
      const cutOff = alarm.reached.then(() => {
        for (const column of columns) {
          if (column.settled) continue;
          settle(column, {
            slug: column.candidate.slug,
            name: column.candidate.name,
            // The partial answer is KEPT. It is real output from the model
            // the reviewer asked, and it was already on her screen.
            text: column.streamed,
            latencyMs: Date.now() - column.started,
            // Nothing final to report: the generation never finished, and
            // inventing a token count for a cut-off answer would be a lie in
            // the one place the cost ledger reads from.
            tokensIn: null,
            tokensOut: null,
            retrievedChunks: 0,
            retrievedExemplars: 0,
            error: TURN_CUTOFF_NOTICE,
          });
        }
      });

      void Promise.race([Promise.all(columns.map(runColumn)), cutOff]).finally(
        () => {
          // Cancel unconditionally: a live timer for the length of the budget
          // would hold the event loop open long after the answer was served.
          alarm.cancel();
          try {
            controller.close();
          } catch {
            // Already closed by cancellation.
          }
        },
      );
    },
  });

  // The same head the cutoff-only response uses - see chatStreamHeaders above
  // for why the stage set is fixed and why no stage may carry free text.
  return new Response(stream, { headers: chatStreamHeaders() });
}
