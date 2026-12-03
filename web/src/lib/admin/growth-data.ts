import { Prisma, type PrismaClient } from "@prisma/client";
import { NOTHING, type GrowthDay } from "./growth";

/**
 * What was added on each Lagos day, for "Text and speech added" on Today.
 * Three grouped queries, one per table, each returning one row per day: the
 * database counts the words, so no answer text ever leaves it. The page keeps
 * the result for a minute (the whole record is a few hundred rows).
 *
 * The same rows are counted as in "What we hold" (today-data.ts): every
 * answer and correction that is not a demo, and every clip of a person that
 * was uploaded and not rejected in Check. Added together, the days give
 * those totals.
 */

type Db = Pick<PrismaClient, "$queryRaw">;

/**
 * The schema the tables live in, read from DATABASE_URL (`?schema=...`).
 * Prisma names it itself in the queries it writes; a raw query has to name it
 * too. The app talks to the database through a transaction pooler, where the
 * connection's search path is not ours to rely on: an unqualified table name
 * is found on one request and "does not exist" on the next.
 */
export function schemaName(url = process.env.DATABASE_URL): string {
  let name = "public";
  try {
    name = new URL(url ?? "").searchParams.get("schema") || "public";
  } catch {
    // No usable URL: the default schema.
  }
  // It goes into the query as an identifier, so only a plain name is let in.
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : "public";
}

const table = (name: "ColdAuthorAnswer" | "OutputEdit" | "SpeechRecording") =>
  Prisma.raw(`"${schemaName()}"."${name}"`);

/** Lagos is UTC+1 all year; `createdAt` is stored in UTC. */
const lagosDay = Prisma.sql`to_char("createdAt" + interval '1 hour', 'YYYY-MM-DD')`;

/** Words in a text: runs of anything that is not white space. */
const words = (column: Prisma.Sql) => Prisma.sql`
  coalesce(sum(coalesce(array_length(
    regexp_split_to_array(
      nullif(regexp_replace(${column}, '^\\s+|\\s+$', '', 'g'), ''), '\\s+'), 1), 0)), 0)::int`;

interface TextRow {
  day: string;
  n: number;
  words: number;
}
interface SpeechRow {
  day: string;
  language: string;
  n: number;
  ms: number;
}

export async function loadGrowthDays(db: Db): Promise<GrowthDay[]> {
  const [answers, corrections, speech] = await Promise.all([
    db.$queryRaw<TextRow[]>`
      SELECT ${lagosDay} AS day, count(*)::int AS n,
             ${words(Prisma.sql`"answerText"`)} AS words
      FROM ${table("ColdAuthorAnswer")}
      WHERE "isDemo" = false
      GROUP BY 1`,
    db.$queryRaw<TextRow[]>`
      SELECT ${lagosDay} AS day, count(*)::int AS n,
             ${words(Prisma.sql`"correctedText"`)} AS words
      FROM ${table("OutputEdit")}
      WHERE "isDemo" = false
      GROUP BY 1`,
    db.$queryRaw<SpeechRow[]>`
      SELECT ${lagosDay} AS day, "language", count(*)::int AS n,
             coalesce(sum("durationMs"), 0)::int AS ms
      FROM ${table("SpeechRecording")}
      WHERE "isDemo" = false
        AND "uploadedAt" IS NOT NULL
        AND "sourceType"::text <> 'derived'
        AND ("reviewStatus" IS NULL OR "reviewStatus" = 'keep')
      GROUP BY 1, 2`,
  ]);
  return mergeGrowthRows(answers, corrections, speech);
}

/** One row per day that has anything, oldest first. Pure. */
export function mergeGrowthRows(
  answers: TextRow[],
  corrections: TextRow[],
  speech: SpeechRow[],
): GrowthDay[] {
  const days = new Map<string, GrowthDay>();
  const at = (day: string) => {
    let d = days.get(day);
    if (!d) days.set(day, (d = { day, ...NOTHING }));
    return d;
  };
  for (const r of answers) {
    const d = at(r.day);
    d.answers += Number(r.n);
    d.answerWords += Number(r.words);
  }
  for (const r of corrections) {
    const d = at(r.day);
    d.corrections += Number(r.n);
    d.correctionWords += Number(r.words);
  }
  for (const r of speech) {
    const d = at(r.day);
    // Clips are recorded in Igala or in English. Anything else would be a
    // new language of the project and is counted with the language we build.
    if (r.language === "english") {
      d.englishClips += Number(r.n);
      d.englishMs += Number(r.ms);
    } else {
      d.igalaClips += Number(r.n);
      d.igalaMs += Number(r.ms);
    }
  }
  return [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
}
