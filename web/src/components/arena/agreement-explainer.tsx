import Link from "next/link";

/**
 * "How this score works", in plain words, beside the chart it explains. It
 * used to be a link to the public how-it-works page, which is about the
 * project as a whole and not about this number. Closed until asked for, so
 * the chart stays the first thing on the page.
 */
export function AgreementExplainer() {
  return (
    <details className="mb-4 max-w-3xl rounded-md border border-border bg-surface">
      <summary className="flex min-h-10 cursor-pointer items-center px-4 text-sm font-medium text-accent-text">
        How this score works
      </summary>
      <div className="space-y-3 border-t border-border px-4 py-3 text-sm leading-relaxed text-text-secondary">
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            <span className="font-medium text-text-primary">The test.</span> A
            fixed set of questions that native speakers have answered in
            writing, kept out of everything a model is shown. Only questions
            with answers from at least two speakers count.
          </li>
          <li>
            <span className="font-medium text-text-primary">The measure.</span>{" "}
            Each model answers the same questions. We measure how much of its
            answer overlaps, letter group by letter group, with what the
            speakers wrote (a standard measure called chrF).
          </li>
          <li>
            <span className="font-medium text-text-primary">
              The yardstick.
            </span>{" "}
            Two speakers never write the same sentence either. So we measure
            each speaker against the others the same way, and call that amount
            of overlap 100.
          </li>
        </ol>
        <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[9rem_1fr]">
          <dt className="font-medium text-text-primary">100</dt>
          <dd>
            The model writes as close to the community as one speaker writes to
            another. It is not a perfect score.
          </dd>
          <dt className="font-medium text-text-primary">Over 100</dt>
          <dd>
            Closer to the group&apos;s shared wording than a single speaker
            usually is. It does not mean better than a speaker.
          </dd>
          <dt className="font-medium text-text-primary">The thin line</dt>
          <dd>
            The range the score would likely fall in on a different set of
            questions (95%). The test is small, so the ranges are wide: two rows
            whose lines overlap are not reliably different.
          </dd>
          <dt className="font-medium text-text-primary">n</dt>
          <dd>How many of the test questions that model was scored on.</dd>
          <dt className="font-medium text-text-primary">Controls</dt>
          <dd>
            Existing answers with the tone marks deleted. They show how much of
            a score comes from tone marks alone. Nobody built them as a system.
          </dd>
        </dl>
        <p>
          What it cannot tell you: whether an answer is correct, natural or
          polite Igala. Overlap rewards writing like the speakers, and a fluent
          wrong answer can still overlap. That judgment is the speakers&apos;
          own, on the{" "}
          <Link href="/admin/arena/verdict" className="text-accent-text">
            Verdict tab
          </Link>
          .
        </p>
      </div>
    </details>
  );
}
