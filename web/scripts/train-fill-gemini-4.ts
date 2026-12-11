/**
 * TRAIN FILL for the Gemini 4 Carbon arm (gemini-4-carbon-rag-v4-5): one
 * answer on every TRAIN prompt where its partner in the blind test,
 * gemini-3-1-pro-rag-v4-5, already has one. The whitelisted pair
 * (src/lib/pairing.ts) is drawn only on prompts both arms answered, so the
 * partner's coverage is exactly the set worth paying for.
 *
 * Serving == measurement: the answer is assembled by
 * generateV4FamilyTrainAnswer (src/lib/arena/v4-family-train.ts), the same
 * builder scripts/train-queue-fill.ts and the chat route use, and stored
 * with the same fields and the same refusal rule (an empty answer or one
 * pinned at the cap is never stored).
 *
 * WHY NOT train-queue-fill.ts: its $15 rule prices every remaining call at
 * the full output cap. Gemini 4 needs a 32,768 cap for its thinking trace
 * (trainMaxTokensFor), which prices one answer at over a dollar and one
 * slice of 60 above the whole cap, so that script would refuse to start. A
 * measured answer costs about 5 cents (frozen exam, 2026-12-11). Here the
 * cap is enforced per call instead: the next call starts only while
 *   spend measured on this arm's train answers + worst case of the calls
 *   in flight <= the cap.
 *
 * Idempotent and resumable: prompts that already hold a non-demo answer for
 * this arm are skipped.
 *
 * Usage (from web/):
 *   npx tsx --env-file=.env.local scripts/train-fill-gemini-4.ts [--budget 14] [--limit N]
 */

import { prisma } from "@/lib/prisma";
import { generateForCandidate } from "@/lib/arena/providers";
import type { RetrievalV4Result } from "@/lib/arena/retrieval-v4";
import { isV4FamilyVersionLabel } from "@/lib/arena/frozen-exam";
import {
  generateV4FamilyTrainAnswer,
  trainMaxTokensFor,
  unstorableReason,
} from "@/lib/arena/v4-family-train";
import {
  estimateGenerationCostUsd,
  priceForModel,
  roundUsd,
} from "@/lib/arena/pricing";

const SLUG = "gemini-4-carbon-rag-v4-5";
const PARTNER_SLUG = "gemini-3-1-pro-rag-v4-5";
const CONCURRENCY = Number(process.env.TRAIN_CONCURRENCY ?? 4);
/** Input tokens assumed per pass for the worst case (train-queue-fill's). */
const WORST_CASE_IN_PER_PASS = 8192;
/** A v4-family answer may run the repair round: two passes. */
const PASSES = 2;

function numArg(flag: string, fallback: number): number {
  const at = process.argv.indexOf(flag);
  if (at < 0) return fallback;
  const v = Number(process.argv[at + 1]);
  if (!Number.isFinite(v) || v <= 0) throw new Error(`${flag} needs a positive number`);
  return v;
}

function isTransient(message: string): boolean {
  return /\b(429|500|502|503|504|529)\b|timeout|timed out|ECONNRESET|ETIMEDOUT|fetch failed|overloaded|temporarily|resource.*exhausted|unavailable/i.test(
    message,
  );
}

async function measuredSpendUsd(candidateId: string): Promise<number> {
  const outputs = await prisma.modelOutput.findMany({
    where: { candidateModelId: candidateId, isDemo: false, prompt: { isHoldout: false } },
    select: { modelId: true, tokenCountIn: true, tokenCountOut: true },
  });
  return outputs.reduce(
    (usd, o) =>
      usd +
      estimateGenerationCostUsd({
        modelId: o.modelId,
        tokensIn: o.tokenCountIn,
        tokensOut: o.tokenCountOut,
      }),
    0,
  );
}

async function main() {
  const budgetUsd = numArg("--budget", 14);
  const limit = numArg("--limit", Number.MAX_SAFE_INTEGER);

  const [candidate, partner] = await Promise.all([
    prisma.candidateModel.findUnique({ where: { slug: SLUG } }),
    prisma.candidateModel.findUnique({ where: { slug: PARTNER_SLUG } }),
  ]);
  if (!candidate) throw new Error(`${SLUG} not registered - run scripts/register-gemini-4.ts carbon`);
  if (!partner) throw new Error(`${PARTNER_SLUG} not registered`);
  if (candidate.archived) throw new Error(`${SLUG} is archived`);
  const label = candidate.versionLabel;
  if (!isV4FamilyVersionLabel(label)) {
    throw new Error(`${SLUG} versionLabel is ${String(label)}, not a v4-family label`);
  }
  if (label !== partner.versionLabel) {
    throw new Error(
      `${SLUG} serves ${label} but ${PARTNER_SLUG} serves ${String(partner.versionLabel)}: the pair must differ by base model only`,
    );
  }
  const decoding = (candidate.decodingParams ?? {}) as Record<string, unknown>;
  if (decoding.temperature !== 0 && decoding.temperature !== null) {
    throw new Error(`${SLUG} temperature is ${String(decoding.temperature)}, expected 0 or null`);
  }
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    throw new Error("GOOGLE_GENERATIVE_AI_API_KEY missing - STOP (no provider substitution)");
  }

  const maxTokens = trainMaxTokensFor(candidate.provider, candidate.baseModelId);
  const price = priceForModel(candidate.baseModelId);
  const worstCaseCallUsd =
    PASSES *
    ((WORST_CASE_IN_PER_PASS / 1_000_000) * price.input +
      (maxTokens / 1_000_000) * price.output);

  // One cheap probe before committing to hundreds of calls.
  try {
    await generateForCandidate(
      {
        provider: candidate.provider,
        baseModelId: candidate.baseModelId,
        apiEndpoint: candidate.apiEndpoint,
        decodingParams: { ...decoding, maxTokens: 32 },
      },
      { userMessage: "hi" },
    );
  } catch (e) {
    throw new Error(`provider probe failed - STOPPING: ${(e as Error).message.slice(0, 300)}`);
  }

  const partnerOutputs = await prisma.modelOutput.findMany({
    where: { candidateModelId: partner.id, isDemo: false, prompt: { isHoldout: false } },
    select: { prompt: { select: { id: true, promptId: true, text: true, bucket: true } } },
  });
  const byId = new Map(partnerOutputs.map((o) => [o.prompt.id, o.prompt]));
  const existing = await prisma.modelOutput.findMany({
    where: { candidateModelId: candidate.id, isDemo: false, prompt: { isHoldout: false } },
    select: { promptId: true },
  });
  const done = new Set(existing.map((e) => e.promptId));
  const todo = [...byId.values()]
    .filter((p) => !done.has(p.id))
    .sort((a, b) => (a.promptId < b.promptId ? -1 : 1))
    .slice(0, limit);

  let spentUsd = await measuredSpendUsd(candidate.id);
  console.log(
    `${SLUG}: ${byId.size} train prompt(s) carry ${PARTNER_SLUG}; ${done.size} already answered, ${todo.length} to generate\n` +
      `  maxTokens ${maxTokens}, worst case $${worstCaseCallUsd.toFixed(2)} per answer, cap $${budgetUsd.toFixed(2)}, measured so far $${spentUsd.toFixed(2)}, concurrency ${CONCURRENCY}`,
  );

  const cache = new Map<string, RetrievalV4Result>();
  let created = 0;
  let failed = 0;
  let repaired = 0;
  let stoppedForBudget = false;
  const latencies: number[] = [];

  const generateOne = async (prompt: (typeof todo)[number]) => {
    const run = () =>
      generateV4FamilyTrainAnswer(
        prisma,
        { ...candidate, decodingParams: decoding },
        label,
        prompt,
        maxTokens,
        cache,
      );
    let answer;
    try {
      answer = await run();
    } catch (e) {
      if (!isTransient((e as Error).message)) throw e;
      answer = await run();
    }
    const { gen } = answer;
    spentUsd += estimateGenerationCostUsd({
      modelId: gen.modelId,
      tokensIn: gen.tokensIn,
      tokensOut: gen.tokensOut,
    });
    const refusal = unstorableReason(
      gen.text,
      answer.servedPassTokensOut ?? gen.tokensOut,
      maxTokens,
    );
    if (refusal) throw new Error(refusal);
    await prisma.modelOutput.create({
      data: {
        promptId: prompt.id,
        model: candidate.family,
        modelId: gen.modelId,
        candidateModelId: candidate.id,
        bucket: prompt.bucket,
        outputText: gen.text,
        ragContextIds: answer.ragContextIds,
        tokenCountIn: gen.tokensIn ?? null,
        tokenCountOut: gen.tokensOut ?? null,
        latencyMs: gen.latencyMs,
        isDemo: false,
        repaired: gen.repaired,
        repairFirstPassText: gen.firstPassText,
        repairViolations: gen.repaired
          ? (gen.repairViolations as unknown as object)
          : undefined,
      },
    });
    created++;
    if (gen.repaired) repaired++;
    latencies.push(gen.latencyMs);
    // The prompt code and the running total only: never the answer text.
    console.log(`  ok  ${prompt.promptId.padEnd(24)} $${spentUsd.toFixed(2)}`);
  };

  for (let i = 0; i < todo.length; i += CONCURRENCY) {
    const chunk = todo.slice(i, i + CONCURRENCY);
    if (spentUsd + chunk.length * worstCaseCallUsd > budgetUsd) {
      stoppedForBudget = true;
      console.log(
        `STOPPED: $${spentUsd.toFixed(2)} measured + worst case of the next ${chunk.length} call(s) would pass the $${budgetUsd.toFixed(2)} cap`,
      );
      break;
    }
    await Promise.all(
      chunk.map(async (prompt) => {
        try {
          await generateOne(prompt);
        } catch (e) {
          failed++;
          console.log(`  ERR ${prompt.promptId}: ${(e as Error).message.slice(0, 200)}`);
        }
      }),
    );
    // Every call in the first chunk failing means a dead model or a hard
    // quota: stop rather than burn the bank on one error.
    if (i === 0 && created === 0 && failed === chunk.length) {
      throw new Error("every call in the first chunk failed - STOPPING");
    }
  }

  const sorted = [...latencies].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const total = await prisma.modelOutput.count({
    where: { candidateModelId: candidate.id, isDemo: false, prompt: { isHoldout: false } },
  });
  console.log(
    `\nSUMMARY ${SLUG}: created=${created} failed=${failed} repaired=${repaired} ` +
      `train answers now ${total}/${byId.size}  measured spend ~$${roundUsd(await measuredSpendUsd(candidate.id)).toFixed(2)}  ` +
      `median ${(median / 1000).toFixed(1)}s${stoppedForBudget ? "  (stopped at the cap, re-run to resume)" : ""}`,
  );
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
