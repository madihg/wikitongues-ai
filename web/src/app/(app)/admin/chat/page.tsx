import Link from "next/link";
import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { approachLabel } from "@/lib/method-metrics";
import { ModelChat, type ChatCandidate } from "@/components/arena/model-chat";
import { HelpButton } from "@/components/help-button";
import { requireResearcherPage } from "@/lib/admin/page-gate";
import { rankBaseAndSystemPairs } from "@/lib/arena/base-and-system";
import { resolveWorkingPair } from "@/lib/arena/pair-health";
import { StandInNotice } from "@/components/arena/stand-in-notice";

/**
 * Chat with the model: the simple way in.
 *
 * The chat has existed since the summer, but after the dashboard was reduced
 * to five views it sat three clicks deep (Text model, Compare, Ask a
 * question) behind a picker of thirty-odd registered models, and people
 * stopped finding it. This page is the same chat and the same route, opened
 * on the one comparison a visitor needs: the base model beside our system,
 * with a switch to read either alone. The full picker is still where it was,
 * and linked from here.
 *
 * Which two models: the best pair in the registry whose provider account is
 * answering today (pair-health.ts). When that is not the very best pair, one
 * line above the chat says so.
 */
export const dynamic = "force-dynamic";

async function ChatSurface() {
  // Whole rows, server side only: the health check needs each model's
  // endpoint. Only the six fields mapped below ever reach the browser.
  const rows = await prisma.candidateModel.findMany({
    // provider "derived" is a scoring device, never a model that can answer.
    where: { archived: false, language: "igala", provider: { not: "derived" } },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
  });

  const list: ChatCandidate[] = rows.map((c) => ({
    slug: c.slug,
    name: c.name,
    kind: c.kind,
    ragEnabled: c.ragEnabled,
    versionLabel: c.versionLabel,
    approach: approachLabel(c.kind, c.versionLabel),
  }));

  // No base-and-system pair in the registry: the full picker, as on Compare.
  const working = await resolveWorkingPair(rankBaseAndSystemPairs(rows));
  return (
    <div className="flex flex-col gap-4">
      {working?.standIn && (
        <StandInNotice
          preferredName={working.preferred.base.name}
          activeName={working.pair.base.name}
        />
      )}
      <ModelChat
        candidates={list}
        pair={
          working
            ? { base: working.pair.base.slug, system: working.pair.system.slug }
            : undefined
        }
      />
    </div>
  );
}

export default async function ChatPage() {
  await requireResearcherPage();
  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl text-text-primary">Chat with the model</h1>
        <p className="mt-2 max-w-3xl text-sm text-text-secondary">
          Ask anything, in Igala or in English. The base model and our system
          answer the same question side by side, so you can see what our work
          changes. Use the switch to read one of them alone. Nothing you type
          here is recorded.
        </p>
        <p className="mt-1 text-sm text-text-tertiary">
          To put other models side by side, open{" "}
          <Link
            href="/admin/arena/chat"
            className="text-accent-text underline underline-offset-2"
          >
            Text model, Compare
          </Link>
          .
        </p>
      </div>

      <Suspense
        fallback={<p className="text-sm text-text-tertiary">Loading…</p>}
      >
        <ChatSurface />
      </Suspense>

      <HelpButton
        title="Chat with the model"
        description="Type a question and both answer it: the base model, which is the language model exactly as its maker ships it, and our system, which is the same model after it has been shown our Igala dictionary, our grammar notes and answers written by Igala speakers. Each keeps its own conversation, so neither sees what the other said. Our system here is the one we measure on the benchmark, built the same way. Answers from the frozen benchmark are never shown to the model on this page. Nothing typed here is saved or used for training. Each question costs one real model call per column."
      />
    </div>
  );
}
