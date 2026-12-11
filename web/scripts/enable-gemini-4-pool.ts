import { prisma } from "@/lib/prisma";
import { GEMINI_4_POOL_FLIP_AT } from "@/lib/arena/era";
import { QUEUE_OUTPUT_ORDER } from "@/lib/queue-input";
import {
  pairKey,
  servedSlugs,
  tallyDraws,
  whitelistProblemsFor,
} from "@/lib/pool-enable";

/**
 * Put version 4.5 on Gemini 4 Carbon into the pairing pool, against version
 * 4.5 on Gemini 3.1 Pro: same system, same questions, a newer base model.
 * Halim's call, 2026-12-11 ("Yes, blind test in Annotate"). Frozen exam,
 * n=43: chrF 56.8 against 53.2, a gap the exam cannot call, so speakers do.
 *
 * ORDER OF OPERATIONS (the flag is the LAST step, after the code deploys):
 *   1. src/lib/pairing.ts names [carbon v4.5, 3.1 Pro v4.5]; src/lib/arena/
 *      era.ts opens round-5 at GEMINI_4_POOL_FLIP_AT. Merged and deployed.
 *   2. Train answers exist: scripts/train-fill-gemini-4.ts.
 *   3. This script with --check, any time: every precondition and the dry
 *      run, read-only, no time guard, no flag.
 *   4. This script, at or after GEMINI_4_POOL_FLIP_AT (it refuses earlier,
 *      so no Carbon pair can be judged inside round-4): the same
 *      preconditions and dry run, THEN the flag.
 *   5. scripts/check-queue-servable.ts.
 *
 * The dry run mirrors /api/annotations/next, as in scripts/
 * enable-arm-pool.ts, which this is copied from. Idempotent.
 *
 * Run:  npx tsx --env-file=.env.local scripts/enable-gemini-4-pool.ts --check
 *       npx tsx --env-file=.env.local scripts/enable-gemini-4-pool.ts
 */

const NEW_SLUG = "gemini-4-carbon-rag-v4-5";
const PARTNER_SLUG = "gemini-3-1-pro-rag-v4-5";
/** Exactly this Carbon pair, no more, no fewer (sorted key). */
const EXPECTED_PAIRS = [pairKey(PARTNER_SLUG, NEW_SLUG)];

const CHECK = process.argv.includes("--check");

function pct(n: number, total: number): string {
  return total > 0 ? `${((100 * n) / total).toFixed(1)}%` : "-";
}

function printShares(
  title: string,
  { byPair, total }: { byPair: Map<string, number>; total: number },
) {
  console.log(`${title}: ${total} draw(s)`);
  for (const [k, n] of [...byPair.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${pct(n, total).padStart(6)}  ${String(n).padStart(5)}  ${k}`);
  }
}

async function main() {
  if (CHECK) {
    console.log(
      "--check: read-only. The time guard and the flag are skipped; every precondition and the dry run run.",
    );
  } else if (Date.now() < Date.parse(GEMINI_4_POOL_FLIP_AT)) {
    // ── precondition: never before the round boundary ─────────────────────
    throw new Error(
      `it is before GEMINI_4_POOL_FLIP_AT (${GEMINI_4_POOL_FLIP_AT}): a Carbon pair judged now would land in round-4. No flags were changed.`,
    );
  }

  const [arm, partner] = await Promise.all([
    prisma.candidateModel.findUnique({ where: { slug: NEW_SLUG } }),
    prisma.candidateModel.findUnique({ where: { slug: PARTNER_SLUG } }),
  ]);
  if (!arm) throw new Error(`${NEW_SLUG} not registered`);
  if (!partner) throw new Error(`${PARTNER_SLUG} not registered`);
  if (arm.archived) throw new Error(`${NEW_SLUG} is archived`);
  if (!partner.inPairingPool || partner.archived) {
    throw new Error(
      `${PARTNER_SLUG} must already be pooled and unarchived (the pair the Carbon arm joins is against it)`,
    );
  }

  // ── precondition: the whitelist names exactly the one Carbon pair ─────────
  const problems = whitelistProblemsFor(NEW_SLUG, EXPECTED_PAIRS);
  if (problems.length > 0) {
    throw new Error(
      `ALLOWED_PAIRINGS must name exactly ${EXPECTED_PAIRS.join(" and ")} for the Carbon arm: ${problems.join("; ")}. No flags were changed.`,
    );
  }
  console.log(`whitelist: exactly ${EXPECTED_PAIRS.join(", ")}`);

  // ── precondition: the arm's train outputs must already exist ────────────────
  const armTrainWhere = {
    candidateModelId: arm.id,
    isDemo: false,
    prompt: { isHoldout: false },
  };
  const armTrainCount = await prisma.modelOutput.count({ where: armTrainWhere });
  console.log(`${NEW_SLUG} train outputs: ${armTrainCount}`);
  if (armTrainCount === 0) {
    throw new Error(
      `${NEW_SLUG} has zero train outputs - run scripts/train-fill-gemini-4.ts first`,
    );
  }

  // ── precondition: at most one non-demo output per train prompt ──────
  // A second one doubles the arm in that prompt's slug list, so assignedPair
  // could draw it twice as often there.
  const perPrompt = await prisma.modelOutput.groupBy({
    by: ["promptId"],
    where: armTrainWhere,
    _count: { _all: true },
  });
  const doubled = perPrompt.filter((g) => g._count._all > 1);
  if (doubled.length > 0) {
    const codes = await prisma.prompt.findMany({
      where: { id: { in: doubled.slice(0, 10).map((g) => g.promptId) } },
      select: { promptId: true },
    });
    throw new Error(
      `${doubled.length} train prompt(s) hold more than one non-demo ${NEW_SLUG} output (e.g. ${codes.map((c) => c.promptId).join(", ")}). Remove the extras first. No flags were changed.`,
    );
  }
  console.log(
    `one non-demo ${NEW_SLUG} output per train prompt: OK (${perPrompt.length} prompt(s))`,
  );

  // ── dry run FIRST, flag flipped only if it passes ────────────────────────
  const pooledNow = await prisma.candidateModel.findMany({
    where: { inPairingPool: true, archived: false },
    select: { slug: true },
    orderBy: { slug: "asc" },
  });
  const afterPool = new Set([...pooledNow.map((r) => r.slug), NEW_SLUG]);
  console.log(`pool now: ${pooledNow.map((r) => r.slug).join(", ")}`);
  console.log(`pool after the flag: ${[...afterPool].sort().join(", ")}`);

  const prompts = await prisma.prompt.findMany({
    where: { isHoldout: false, modelOutputs: { some: {} } },
    select: {
      promptId: true,
      modelOutputs: {
        orderBy: QUEUE_OUTPUT_ORDER,
        select: { candidateModel: { select: { slug: true } } },
      },
    },
  });
  const slugLists = prompts.map((p) => ({
    code: p.promptId,
    slugs: servedSlugs(
      p.modelOutputs.map((o) => o.candidateModel?.slug ?? ""),
      afterPool,
    ),
  }));
  const withNew = slugLists.filter((p) => p.slugs.includes(NEW_SLUG));
  // Every account /next serves in practice: the annotator role, plus anyone
  // (a researcher, say) who has a non-demo judgment. Their real ids, since
  // the draw hashes the annotator id.
  const annotators = await prisma.user.findMany({
    where: {
      OR: [
        { role: "ANNOTATOR" },
        { pairwiseComparisons: { some: { isDemo: false } } },
      ],
    },
    select: { id: true },
  });
  const annotatorIds = annotators.map((a) => a.id);
  if (annotatorIds.length === 0) throw new Error("no annotating accounts found");
  console.log(
    `dry run over ${slugLists.length} train prompt(s) with outputs (${withNew.length} carry the Carbon arm) x ${annotatorIds.length} annotating account(s); read-only`,
  );

  const all = tallyDraws(slugLists, annotatorIds);
  const onNew = tallyDraws(withNew, annotatorIds);
  printShares("share of draws per pair, every train prompt", all);
  printShares("share of draws per pair, prompts carrying the Carbon arm", onNew);

  const missing = EXPECTED_PAIRS.filter((k) => !all.byPair.has(k));
  if (missing.length > 0) {
    throw new Error(
      `dry run did not draw the Carbon pairing against real DB coverage: missing ${missing.join(", ")}. No flags were changed.`,
    );
  }
  console.log(
    `OK: the pairing code draws the Carbon pairing against the DB (dry run, no rows written).`,
  );

  if (CHECK) {
    console.log(
      `--check done: ${NEW_SLUG} inPairingPool=${arm.inPairingPool}, nothing changed.`,
    );
    return;
  }

  // ── flip the flag ────────────────────────────────────────────────────────
  if (arm.inPairingPool) {
    console.log(`${NEW_SLUG} is already pooled (nothing to flip).`);
  } else {
    await prisma.candidateModel.update({
      where: { slug: NEW_SLUG },
      data: { inPairingPool: true },
    });
    console.log(`inPairingPool=true set on ${NEW_SLUG}`);
  }
  console.log(
    "Now run: npx tsx --env-file=.env.local scripts/check-queue-servable.ts",
  );

  const allActive = await prisma.candidateModel.findMany({
    where: { inPairingPool: true, archived: false },
    select: { slug: true, name: true },
    orderBy: { slug: "asc" },
  });
  console.log("\nEXACT POOL MEMBERSHIP after this change:");
  for (const r of allActive) console.log(`  ${r.slug.padEnd(28)} ${r.name}`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
