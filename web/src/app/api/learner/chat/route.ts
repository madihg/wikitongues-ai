import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { CHAT_LIMITS, chatBudget, requireChatUser } from "@/lib/chat-guard";
import { rankBaseAndSystemPairs } from "@/lib/arena/base-and-system";
import { resolveWorkingPair } from "@/lib/arena/pair-health";
import {
  buildV4FamilyTurn,
  isV4FamilyVersionLabel,
  runsRepairRound,
  servesGrammarBlock,
} from "@/lib/arena/frozen-exam";
import { buildRetrievalV4 } from "@/lib/arena/retrieval-v4";
import { buildGrammarBlock } from "@/lib/arena/grammar-block";
import { streamForCandidate } from "@/lib/arena/providers";
import { streamWithRepairRound } from "@/lib/arena/repair-round";
import {
  noteProviderDown,
  providerRefusal,
} from "@/lib/arena/provider-refusal";
import {
  deadlineAlarm,
  turnDeadlineFrom,
  TURN_CUTOFF_NOTICE,
} from "@/lib/arena/turn-budget";
import { demoAccountFor } from "@/lib/demo-account";
import { encodeLearnerEvent, type LearnerEvent } from "@/lib/learner/stream";
import { asLearnerTurn } from "@/lib/learner/turn";

/**
 * POST /api/learner/chat: one turn of the learner's conversation with the
 * latest Igala model.
 *
 * WHICH MODEL. "Our system" as the researcher Chat page serves it: the newest
 * registered version of the retrieval system, on the best underlying model
 * whose account answers today (base-and-system.ts, pair-health.ts). The turn
 * is assembled by buildV4FamilyTurn, the builder the benchmark and the
 * researcher chat use, so a learner talks to the system we measure and not to
 * a cousin of it. Registering a newer version moves this route to it with no
 * code change.
 *
 * WHAT IT ANSWERS IN. Igala, whatever language the question is in. The
 * system was written to put a benchmark prompt into Igala, so the turn is
 * told that this is a conversation and the message is to be answered
 * (lib/learner/turn.ts). The English of an answer, or of a learner's own
 * Igala message, is a separate request made only when the learner asks for
 * it (/api/learner/english).
 *
 * THE SAME GATE AND BUDGET AS THE OLD TUTOR (/api/chat): a signed-in account,
 * its own messages-per-minute and per-day budget counted in the database, a
 * maximum message length, and a conversation that belongs to the account
 * that started it. The learner's message is stored before any model is
 * called, so a message that reached a model is always counted.
 *
 * The frozen benchmark is guarded as in the researcher chat: the question
 * belongs to no prompt, so it is marked holdout and no benchmark answer can
 * be retrieved for it.
 */

// A literal: Next reads it before any import is resolved.
export const maxDuration = 120;

/** Prior turns of the conversation the model is shown. */
const HISTORY_MESSAGES = 12;

export async function POST(req: Request) {
  const requestStart = Date.now();
  const gate = await requireChatUser();
  if (gate.error) return gate.error;
  const user = gate.user;

  let body: { conversationId?: unknown; message?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) {
    return NextResponse.json({ error: "message is required" }, { status: 400 });
  }
  if (message.length > CHAT_LIMITS.maxMessageChars) {
    return NextResponse.json(
      {
        error: `A message can be at most ${CHAT_LIMITS.maxMessageChars} characters.`,
      },
      { status: 400 },
    );
  }

  const budget = await chatBudget(
    prisma,
    user.id,
    new Date(),
    demoAccountFor(user.email)?.chatPerDay,
  );
  if (!budget.ok) {
    return NextResponse.json(
      { error: budget.error },
      {
        status: 429,
        headers: { "Retry-After": String(budget.retryAfterSeconds) },
      },
    );
  }

  // The model, before anything is stored: with no model there is no turn.
  const rows = await prisma.candidateModel.findMany({
    where: { archived: false, language: "igala", provider: { not: "derived" } },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
  });
  const working = await resolveWorkingPair(rankBaseAndSystemPairs(rows));
  const system = working?.pair.system;
  const label = system?.versionLabel;
  if (!system || !isV4FamilyVersionLabel(label)) {
    return NextResponse.json(
      { error: "The Igala model is not available right now." },
      { status: 503 },
    );
  }

  // The conversation: a new one, or one this account started. Someone
  // else's conversation answers exactly like one that does not exist.
  let conversationId =
    typeof body.conversationId === "string" ? body.conversationId : null;
  if (conversationId) {
    const existing = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { learnerId: true },
    });
    if (!existing || existing.learnerId !== user.id) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 },
      );
    }
  } else {
    const created = await prisma.conversation.create({
      data: { language: "igala", learnerId: user.id },
    });
    conversationId = created.id;
  }

  // What was said before this message, oldest first.
  const earlier = await prisma.message.findMany({
    where: { conversationId },
    orderBy: { createdAt: "desc" },
    take: HISTORY_MESSAGES,
    select: { role: true, content: true },
  });
  const history = earlier
    .reverse()
    .filter((m) => m.role === "user" || m.role === "assistant");

  const stored = await prisma.message.create({
    data: { conversationId, role: "user", content: message, source: "human" },
    select: { id: true },
  });

  // The whole turn is on one clock, as in the researcher chat: the route
  // stops by itself, with the text written so far and a sentence saying why,
  // before the platform can cut it off with nothing.
  const deadlineAt = turnDeadlineFrom(requestStart);
  const encoder = new TextEncoder();
  const turnConversation = conversationId;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: LearnerEvent) => {
        try {
          controller.enqueue(encoder.encode(encodeLearnerEvent(event)));
        } catch {
          // The learner left the page. The answer is still stored below.
        }
      };
      send({
        type: "start",
        conversationId: turnConversation,
        userMessageId: stored.id,
        model: system.name,
      });

      let written = "";
      let closed = false;
      const finish = async (text: string, error: string | null) => {
        if (closed) return;
        closed = true;
        let id: string | null = null;
        if (text.trim()) {
          try {
            const saved = await prisma.message.create({
              data: {
                conversationId: turnConversation,
                role: "assistant",
                content: text,
                source: "ai",
              },
              select: { id: true },
            });
            id = saved.id;
            await prisma.conversation.update({
              where: { id: turnConversation },
              data: { updatedAt: new Date() },
            });
          } catch (e) {
            console.error("learner chat: answer not stored", e);
          }
        }
        send({ type: "done", id, text, error });
      };

      const run = async () => {
        const query = {
          promptId: "__chat__",
          text: message,
          bucket: null,
          isHoldout: true,
        };
        const [retrieval, grammar] = await Promise.all([
          buildRetrievalV4(prisma, query),
          servesGrammarBlock(label)
            ? buildGrammarBlock(prisma, query, label)
            : Promise.resolve(undefined),
        ]);
        const turn = buildV4FamilyTurn(
          label,
          { text: message, bucket: null },
          retrieval,
          grammar,
        );
        // The benchmark turn renders its prompt in Igala. A learner's message
        // is to be answered: lib/learner/turn.ts says so to the model.
        const args = {
          ...asLearnerTurn(turn.args, message),
          conversationHistory: history,
        };
        const onDelta = (delta: string) => {
          if (closed) return;
          written += delta;
          send({ type: "delta", text: delta });
        };
        const result = runsRepairRound(label)
          ? await streamWithRepairRound(
              system,
              args,
              (a, onAttemptDelta) =>
                streamForCandidate(system, a, onAttemptDelta),
              {
                onDelta,
                onRevision: (_violations, applied) => {
                  // A rewrite replaces what was shown; a flagged answer that
                  // there is no time left to rewrite stays as it is.
                  if (!applied || closed) return;
                  written = "";
                  send({ type: "reset" });
                },
              },
              turn.opts,
              { deadlineMs: deadlineAt },
            )
          : await streamForCandidate(system, args, onDelta);
        await finish(result.text, null);
      };

      const alarm = deadlineAlarm(deadlineAt);
      const cutOff = alarm.reached.then(() =>
        finish(written, TURN_CUTOFF_NOTICE),
      );
      const answered = run().catch(async (e) => {
        // A provider that refuses outright (no credit, no valid key) is
        // remembered, so the next message goes to a pair that can answer.
        const refusal = providerRefusal(e);
        if (refusal) noteProviderDown(system, refusal);
        console.error("learner chat: turn failed", e);
        await finish(
          written,
          "The model could not finish this answer. Please send your message again.",
        );
      });

      void Promise.race([answered, cutOff]).finally(() => {
        alarm.cancel();
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
