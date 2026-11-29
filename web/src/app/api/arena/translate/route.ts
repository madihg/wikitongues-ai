import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireResearcher } from "@/lib/api-auth";
import { generateForCandidate } from "@/lib/arena/providers";
import {
  describeViolations,
  generateWithRepairRound,
} from "@/lib/arena/repair-round";
import {
  buildV4FamilyTurn,
  isV4FamilyVersionLabel,
  servesGrammarBlock,
} from "@/lib/arena/frozen-exam";
import { buildGrammarBlock } from "@/lib/arena/grammar-block";
import { buildRetrievalV4 } from "@/lib/arena/retrieval-v4";
import { stripToneAccents } from "@/lib/arena/tone-request";
import { deadlineAlarm, turnDeadlineFrom } from "@/lib/arena/turn-budget";
import { rankBaseAndSystemPairs } from "@/lib/arena/base-and-system";
import {
  noteProviderDown,
  noteProviderUp,
  pairsInTryOrder,
  providerRefusal,
} from "@/lib/arena/provider-refusal";
import {
  MAX_PASSAGE_CHARS,
  TRANSLATE_BUCKET,
  buildTranslateQuestion,
  buildTranslateRetrievalText,
  grammarLookupText,
  looksCutShort,
  maxTokensOf,
  tidyTranslation,
  type PassageKind,
} from "@/lib/arena/translate-request";

/**
 * POST /api/arena/translate - one passage of English into Igala, by the base
 * model or by our system.
 *
 * The Translate Wikipedia tab cuts an article into passages of a sentence or
 * two and sends each one here twice: once for each column. One passage and
 * one model per request, on purpose:
 *
 *  - every passage gets its own dictionary lookup (see passages.ts);
 *  - a request is one generation (two if the repair round re-asks), far
 *    inside the platform time limit, where a whole article in one request
 *    would not be;
 *  - one slow or failed passage costs that cell only, and can be retried on
 *    its own.
 *
 * OUR SYSTEM HERE IS THE SYSTEM WE MEASURE. The request is assembled by the
 * same functions as the chat and the benchmark: retrieval v4 (dictionary,
 * parallel sentences, corrections, community examples), the grammar notes,
 * buildV4FamilyTurn, and the repair round with its name check. Three things
 * are specific to translation, all in translate-request.ts: the question's
 * wording, the lookup text (passage first), and no tone marks whatever the
 * passage talks about.
 *
 * THE SAME TWO GUARDS AS THE CHAT. The passage belongs to no prompt, so the
 * lookup runs as a held-out question: no answer from the frozen benchmark
 * can be served as an example, and only answers whose speakers allowed
 * training use are shown to the model.
 *
 * WHEN THE BEST MODEL'S ACCOUNT REFUSES. The system is registered on more
 * than one underlying model. The page names the pair it is using; if that
 * pair's provider refuses outright (no credit, no valid key), the same
 * passage is translated by the next pair, and the answer says which pair
 * wrote it so the page can say so too. A passing failure (a timeout, a 500)
 * never changes the model: the page retries it. See provider-refusal.ts.
 *
 * Nothing is stored: not the passage, not the translation.
 */

/** A literal, as Next requires of segment config (see the chat route). */
export const maxDuration = 120;

/** What a request that ran out of time is told. */
const TIMEOUT_NOTICE =
  "This passage took too long and was stopped. Try it again.";

interface TranslateResult {
  text: string;
  latencyMs: number;
  /** The first answer broke a writing rule and was written again. */
  repaired: boolean;
  /** Plain-language names of the rules the first answer broke. */
  repairReasons: string[];
  /** The check objected, but there was no time left to write it again. */
  repairSkippedForTime: boolean;
  /** The model used its whole output allowance: the text may stop early. */
  cutShort: boolean;
  /** Dictionary lines, parallel sentences and notes shown to the model. */
  references: number;
  /** Community answers shown to the model as examples. */
  examples: number;
  /** The pair that wrote this: not always the one the page asked for. */
  pair: {
    base: { slug: string; name: string };
    system: { slug: string; name: string };
  };
}

export async function POST(req: Request) {
  const startedAt = Date.now();
  const deadlineAt = turnDeadlineFrom(startedAt);

  const guard = await requireResearcher();
  if (guard.error) return guard.error;

  let body: {
    passage?: unknown;
    mode?: unknown;
    kind?: unknown;
    system?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const passage = typeof body.passage === "string" ? body.passage.trim() : "";
  if (!passage) {
    return NextResponse.json({ error: "No passage" }, { status: 400 });
  }
  if (passage.length > MAX_PASSAGE_CHARS) {
    return NextResponse.json(
      {
        error: `A passage is at most ${MAX_PASSAGE_CHARS} characters. Split it in two.`,
      },
      { status: 400 },
    );
  }
  if (body.mode !== "base" && body.mode !== "system") {
    return NextResponse.json(
      { error: 'mode must be "base" or "system"' },
      { status: 400 },
    );
  }
  const mode = body.mode;
  const kind: PassageKind = body.kind === "heading" ? "heading" : "text";

  const rows = await prisma.candidateModel.findMany({
    where: { archived: false, language: "igala", provider: { not: "derived" } },
  });
  const pairs = rankBaseAndSystemPairs(rows);
  if (pairs.length === 0) {
    return NextResponse.json(
      { error: "No model is registered to translate with." },
      { status: 503 },
    );
  }
  type Pair = (typeof pairs)[number];
  // The pair the page is showing goes first, so one run stays on one model.
  const tryOrder = pairsInTryOrder(
    pairs,
    typeof body.system === "string" ? body.system : null,
  );

  const question = buildTranslateQuestion(passage, kind);

  const translateWith = async (
    pair: Pair,
  ): Promise<Omit<TranslateResult, "pair">> => {
    if (mode === "base") {
      // The question and nothing else: no lookup of any kind.
      const g = await generateForCandidate(pair.base, {
        userMessage: question,
      });
      return {
        text: tidyTranslation(g.text, passage),
        latencyMs: g.latencyMs,
        repaired: false,
        repairReasons: [],
        repairSkippedForTime: false,
        cutShort: looksCutShort(
          g.tokensOut,
          maxTokensOf(pair.base.decodingParams),
        ),
        references: 0,
        examples: 0,
      };
    }

    const label = pair.system.versionLabel;
    // rankBaseAndSystemPairs only returns v4-family systems; this narrows
    // the type.
    if (!isV4FamilyVersionLabel(label)) {
      throw new Error("The registered system is not one this page can serve.");
    }
    const retrievalText = buildTranslateRetrievalText(passage);
    const query = {
      promptId: "__chat__",
      text: retrievalText,
      bucket: TRANSLATE_BUCKET,
      isHoldout: true,
    };
    const [retrieval, grammar] = await Promise.all([
      buildRetrievalV4(prisma, query),
      // Grammar notes are looked up only for the versions that are served
      // them (as in the chat route), so the count reported below is what the
      // model was shown, never what was merely found.
      servesGrammarBlock(label)
        ? buildGrammarBlock(
            prisma,
            { ...query, text: grammarLookupText(retrievalText) },
            label,
          )
        : Promise.resolve(null),
    ]);
    // No tone marks, whatever the passage says about tone and whichever
    // version of the system answers: Igala Wikipedia, like the community's
    // own writing, is written without them. The dictionary lines reach the
    // model with their tone accents removed, and the check below treats a
    // tone-saturated answer as a violation. For the newest version and a
    // passage that never mentions tone this is exactly what
    // buildV4FamilyTurn does anyway.
    const turn = buildV4FamilyTurn(
      label,
      { text: question, bucket: TRANSLATE_BUCKET },
      {
        ...retrieval,
        dictionaryBlock: stripToneAccents(retrieval.dictionaryBlock),
      },
      grammar ?? undefined,
    );
    const g = await generateWithRepairRound(
      pair.system,
      turn.args,
      (a) => generateForCandidate(pair.system, a),
      { ...turn.opts, allowTone: false },
      { deadlineMs: deadlineAt },
    );
    return {
      text: tidyTranslation(g.text, passage),
      latencyMs: g.latencyMs,
      repaired: g.repaired,
      repairReasons: g.repairViolations
        ? describeViolations(g.repairViolations)
        : [],
      repairSkippedForTime: g.repairSkippedForTime,
      cutShort: looksCutShort(
        g.tokensOut,
        maxTokensOf(pair.system.decodingParams),
      ),
      references:
        retrieval.contextIds.filter((id) => !id.startsWith("gold:")).length +
        (grammar?.grammarIds.length ?? 0),
      examples: retrieval.exampleTurns.length,
    };
  };

  const translate = async (): Promise<TranslateResult> => {
    let refused: unknown = null;
    for (const pair of tryOrder) {
      try {
        const result = await translateWith(pair);
        noteProviderUp(pair.base);
        return {
          ...result,
          pair: {
            base: { slug: pair.base.slug, name: pair.base.name },
            system: { slug: pair.system.slug, name: pair.system.name },
          },
        };
      } catch (e) {
        // Only an outright refusal (no credit, no valid key) moves on to the
        // next pair. Anything else is this pair's error to report.
        const refusal = providerRefusal(e);
        if (!refusal) throw e;
        noteProviderDown(pair.base, refusal);
        console.warn(
          `translate: ${pair.base.slug} cannot answer (${refusal.kind}): ${refusal.detail}`,
        );
        refused = e;
      }
    }
    throw refused ?? new Error("No model could answer.");
  };

  // The whole request races one clock, lookups included. Past it the
  // platform would kill the function and the page would get an error with no
  // body; this way it gets a sentence and offers the passage again.
  const alarm = deadlineAlarm(deadlineAt);
  try {
    const outcome = await Promise.race([translate(), alarm.reached]);
    if (outcome === "deadline") {
      return NextResponse.json({ error: TIMEOUT_NOTICE }, { status: 504 });
    }
    if (!outcome.text) {
      // A model that spent its allowance thinking returns no text at all.
      return NextResponse.json(
        { error: "The model returned nothing for this passage. Try it again." },
        { status: 502 },
      );
    }
    return NextResponse.json(outcome, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    console.warn(
      `translate: ${mode} failed: ${(e as Error).message?.slice(0, 300)}`,
    );
    return NextResponse.json(
      { error: (e as Error).message?.slice(0, 300) || "The model failed." },
      { status: 502 },
    );
  } finally {
    alarm.cancel();
  }
}
