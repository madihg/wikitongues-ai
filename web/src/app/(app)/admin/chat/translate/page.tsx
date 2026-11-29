import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { HelpButton } from "@/components/help-button";
import { requireResearcherPage } from "@/lib/admin/page-gate";
import {
  rankBaseAndSystemPairs,
  type BaseAndSystem,
  type PairCandidate,
} from "@/lib/arena/base-and-system";
import { resolveWorkingPair } from "@/lib/arena/pair-health";
import {
  WikipediaTranslator,
  type TranslatorPair,
} from "@/components/arena/wikipedia-translator";

/**
 * Translate Wikipedia into Igala.
 *
 * Asked for by Agnes for the Igala Wikimedia community (2026-11-27): show
 * how the model can help bring articles from English Wikipedia to Igala
 * Wikipedia.
 * Paste a link or the text; the article is translated passage by passage, by
 * the base model and by our system side by side, and the result can be copied
 * out for the Igala Wikipedia editor.
 *
 * Which two models: the best pair in the registry whose provider account is
 * answering today (pair-health.ts), the same choice the Chat tab makes.
 */
export const dynamic = "force-dynamic";

/** Only names and slugs cross to the browser, never a registry row. */
function describe(pair: BaseAndSystem<PairCandidate>): TranslatorPair {
  return {
    base: { slug: pair.base.slug, name: pair.base.name },
    system: { slug: pair.system.slug, name: pair.system.name },
  };
}

async function TranslatorSurface() {
  const rows = await prisma.candidateModel.findMany({
    where: { archived: false, language: "igala", provider: { not: "derived" } },
  });
  const working = await resolveWorkingPair(rankBaseAndSystemPairs(rows));
  if (!working) {
    return (
      <p className="rounded border border-border bg-surface-sunken p-4 text-sm text-text-secondary">
        No model is registered to translate with yet. Register a version of
        the system and its base model on Text model, Setup.
      </p>
    );
  }
  return (
    <WikipediaTranslator
      pair={describe(working.pair)}
      preferred={describe(working.preferred)}
    />
  );
}

export default async function TranslateWikipediaPage() {
  await requireResearcherPage();

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl text-text-primary">
          Translate Wikipedia into Igala
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-text-secondary">
          Paste a link to an English Wikipedia article, or paste the text
          itself. It is translated a sentence or two at a time, by the base
          model and by our system side by side, so you can see what our
          dictionary, grammar notes and community answers change. When it is
          done, copy the Igala text out for Igala Wikipedia.
        </p>
      </div>

      <Suspense
        fallback={<p className="text-sm text-text-tertiary">Loading…</p>}
      >
        <TranslatorSurface />
      </Suspense>

      <HelpButton
        title="Translate Wikipedia into Igala"
        description="The article is read from Wikipedia by your own browser, cut into passages of one or two sentences, and each passage is translated on its own. Short passages matter: before our system writes, it looks up the passage's words in our Igala dictionary, and a short passage gets a full lookup. The base model receives the same passage with no help. Nothing is saved: not the article, not the translation. This is a first draft by a machine. A fluent speaker should read and correct it before it is published, and Wikipedia asks that the source article is credited, which the page gives you a ready sentence for."
      />
    </div>
  );
}
