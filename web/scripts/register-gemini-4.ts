/**
 * Register the Gemini 4 arms: for Argon and for Carbon, the plain model and
 * the plain model with version 4.5 of our system (src/lib/arena/
 * gemini-4-targets.ts says why these four and why this decoding).
 *
 * The system row copies what the Gemini 3.1 Pro v4.5 row serves (language,
 * endpoint, visibility) and takes that row as its parent, so the arena shows
 * "the same system on a newer model" as a descendant, not as a stranger.
 *
 * ASKS GOOGLE FIRST. Before a row is written, the model id is looked up on
 * the Gemini API with this environment's key. An id Google does not serve
 * stops the script: a row for a model that cannot answer is a dead entry in
 * every picker.
 *
 * NOT POOLED. inPairingPool is false on create and never touched on a rerun.
 * Pooling is a later step with its own script, after the exam.
 *
 * Idempotent (upsert by slug). Run from web/:
 *   npx tsx --env-file=.env.local scripts/register-gemini-4.ts            # both
 *   npx tsx --env-file=.env.local scripts/register-gemini-4.ts carbon     # one
 *   npx tsx --env-file=.env.local scripts/register-gemini-4.ts --check    # ask Google only
 */

import { prisma } from "@/lib/prisma";
import {
  GEMINI_4_SYSTEM_PARENT_SLUG,
  gemini4TargetsFor,
} from "@/lib/arena/gemini-4-targets";

const CHECK = process.argv.includes("--check");
const variants = process.argv.slice(2).filter((a) => !a.startsWith("--"));

/** Whether the Gemini API serves this model id to this key. */
async function googleServes(modelId: string): Promise<void> {
  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!key) throw new Error("GOOGLE_GENERATIVE_AI_API_KEY missing - STOP");
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${modelId}`,
    { headers: { "x-goog-api-key": key.trim().replace(/^["']|["']$/g, "") } },
  );
  if (!res.ok) {
    const said = (await res.text()).replace(/\s+/g, " ").slice(0, 300);
    throw new Error(
      `Google does not serve ${modelId} to this key (HTTP ${res.status}): ${said}`,
    );
  }
  const body = (await res.json()) as {
    displayName?: string;
    outputTokenLimit?: number;
    supportedGenerationMethods?: string[];
  };
  if (!body.supportedGenerationMethods?.includes("generateContent")) {
    throw new Error(
      `${modelId} exists but does not list generateContent, the call this app makes: ${JSON.stringify(body.supportedGenerationMethods)}`,
    );
  }
  console.log(
    `  google ok  ${modelId.padEnd(18)} ${body.displayName ?? "?"}  (output limit ${body.outputTokenLimit ?? "?"})`,
  );
}

async function main() {
  const targets = gemini4TargetsFor(variants);
  for (const id of new Set(targets.map((t) => t.baseModelId))) {
    await googleServes(id);
  }
  if (CHECK) {
    console.log("--check done: nothing written.");
    return;
  }

  const parent = await prisma.candidateModel.findUnique({
    where: { slug: GEMINI_4_SYSTEM_PARENT_SLUG },
  });
  if (!parent) {
    throw new Error(`${GEMINI_4_SYSTEM_PARENT_SLUG} is not registered`);
  }

  for (const t of targets) {
    const data = {
      name: t.name,
      family: t.family,
      provider: t.provider,
      baseModelId: t.baseModelId,
      kind: t.kind,
      ragEnabled: t.ragEnabled,
      versionLabel: t.versionLabel,
      decodingParams: t.decodingParams,
      color: t.color,
      apiEndpoint: parent.apiEndpoint,
      language: parent.language,
      parentCandidateId: t.parentSlug ? parent.id : null,
      archived: false,
    };
    const existing = await prisma.candidateModel.findUnique({
      where: { slug: t.slug },
      select: { id: true },
    });
    await prisma.candidateModel.upsert({
      where: { slug: t.slug },
      update: data,
      create: {
        ...data,
        slug: t.slug,
        isPublic: parent.isPublic,
        inPairingPool: false,
      },
    });
    console.log(
      `  ${existing ? "updated" : "CREATED"}  ${t.slug.padEnd(26)} ${t.name}`,
    );
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
