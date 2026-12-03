import Link from "next/link";
import { requireResearcherPage } from "@/lib/admin/page-gate";
import { TOOLS } from "@/lib/admin/routes";
import { PUBLIC_HOW_IT_WORKS_URL } from "@/lib/personas";
import { ViewAsRows } from "@/components/admin/view-as-rows";

/**
 * More: everything a researcher can still reach that is not one of the five
 * views. Tools are used a few times a month. "View as" opens the platform
 * the way an annotator or a learner has it, for every researcher. The archive
 * of older pages is no longer listed here (see ARCHIVE in routes.ts); every
 * one of those addresses still opens.
 */
export const dynamic = "force-dynamic";

const row =
  "flex flex-col gap-0.5 px-5 py-3.5 transition-colors hover:bg-surface-sunken sm:flex-row sm:items-baseline sm:gap-4";

export default async function MorePage() {
  await requireResearcherPage();

  return (
    <div className="max-w-3xl">
      <div className="mb-8">
        <h1 className="text-2xl font-semibold text-text-primary">More</h1>
        <p className="mt-2 text-sm text-text-tertiary">
          Tools you need now and then, and the pages we keep but no longer use
          every week.
        </p>
      </div>

      <section aria-labelledby="more-tools">
        <h2
          id="more-tools"
          className="font-mono text-xs uppercase tracking-widest text-text-muted"
        >
          Tools
        </h2>
        <ul className="mt-3 divide-y divide-border rounded-lg border border-border bg-surface">
          {TOOLS.map((t) => (
            <li key={t.href}>
              <Link href={t.href} className={row}>
                <span className="w-44 shrink-0 text-sm font-medium text-accent-text">
                  {t.label}
                </span>
                <span className="text-sm text-text-secondary">
                  {t.sentence}
                </span>
              </Link>
            </li>
          ))}
          <li>
            <a
              href={PUBLIC_HOW_IT_WORKS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={row}
            >
              <span className="w-44 shrink-0 text-sm font-medium text-accent-text">
                Public site
                <span className="sr-only"> (opens in a new tab)</span>
              </span>
              <span className="text-sm text-text-secondary">
                The one page that explains the project to everyone else.
              </span>
            </a>
          </li>
        </ul>
      </section>

      <section aria-labelledby="more-view-as" className="mt-10">
        <h2
          id="more-view-as"
          className="font-mono text-xs uppercase tracking-widest text-text-muted"
        >
          View as
        </h2>
        <p className="mt-2 text-sm text-text-tertiary">
          See the platform the way the other accounts have it.
        </p>
        <ViewAsRows />
      </section>
    </div>
  );
}
