import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireChatUser } from "@/lib/chat-guard";
import { rankBaseAndSystemPairs } from "@/lib/arena/base-and-system";
import { resolveWorkingPair } from "@/lib/arena/pair-health";
import { generateForCandidate } from "@/lib/arena/providers";
import { referenceFormCandidate } from "@/lib/arena/reference-form";
import { buildEnglishTurn } from "@/lib/learner/english";

/**
 * POST /api/learner/english: the English of one message of the learner chat.
 *
 * Asked for by the learner, never made ahead of time: under an answer of the
 * model, or under their own message when they wrote it in Igala.
 *
 * It takes the ID of a stored message, not a text. So the only thing this
 * route will ever send to a model is a message of a conversation the account
 * itself started, and those are already counted by the chat's budget. It
 * cannot be used as a free translator for arbitrary text.
 *
 * The base model does the pass (the same underlying model that answers, with
 * no retrieval and nothing but the text), at temperature 0. The English is
 * not stored: it is a reading aid, and the page keeps it for as long as the
 * page is open. A small per-instance memory keeps a second click on the same
 * message from paying twice.
 */

export const maxDuration = 60;

/** English already made on this instance, by message ID. */
const made = new Map<string, string>();
const MADE_MAX = 500;

/** Requests one account may make per minute, on this instance. */
const PER_MINUTE = 20;
const recent = new Map<string, number[]>();

function overBudget(userId: string, now: number): boolean {
  const times = (recent.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (times.length >= PER_MINUTE) {
    recent.set(userId, times);
    return true;
  }
  times.push(now);
  recent.set(userId, times);
  return false;
}

export async function POST(req: Request) {
  const gate = await requireChatUser();
  if (gate.error) return gate.error;
  const user = gate.user;

  let body: { messageId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const messageId = typeof body.messageId === "string" ? body.messageId : "";
  if (!messageId) {
    return NextResponse.json(
      { error: "messageId is required" },
      { status: 400 },
    );
  }

  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      content: true,
      conversation: { select: { learnerId: true } },
    },
  });
  // Someone else's message answers exactly like one that does not exist.
  if (!message || message.conversation.learnerId !== user.id) {
    return NextResponse.json({ error: "Message not found" }, { status: 404 });
  }

  const known = made.get(messageId);
  if (known) return NextResponse.json({ english: known });

  if (overBudget(user.id, Date.now())) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": "30" } },
    );
  }

  const rows = await prisma.candidateModel.findMany({
    where: { archived: false, language: "igala", provider: { not: "derived" } },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
  });
  const working = await resolveWorkingPair(rankBaseAndSystemPairs(rows));
  if (!working) {
    return NextResponse.json(
      { error: "The model is not available right now." },
      { status: 503 },
    );
  }

  try {
    // The base model as a one-answer pass: temperature 0, no retrieval, and
    // an output budget that leaves room for a Google model's hidden reasoning.
    const result = await generateForCandidate(
      referenceFormCandidate(working.pair.base),
      buildEnglishTurn(message.content),
    );
    const english = result.text.trim();
    if (!english) {
      return NextResponse.json(
        { error: "The model gave no English for this. Please try again." },
        { status: 502 },
      );
    }
    if (made.size >= MADE_MAX) {
      const oldest = made.keys().next().value;
      if (oldest !== undefined) made.delete(oldest);
    }
    made.set(messageId, english);
    return NextResponse.json({ english });
  } catch (e) {
    console.error("learner english: pass failed", e);
    return NextResponse.json(
      { error: "The English could not be made. Please try again." },
      { status: 502 },
    );
  }
}
