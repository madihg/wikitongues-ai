"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { setViewAs } from "@/components/use-view-as";

/**
 * More, "View as": the two other kinds of account, one click away.
 *
 * Annotator turns on the annotator view (src/lib/view-as.ts) and opens the
 * annotator's dashboard. Learner opens the learner's chat, which has its own
 * link back. Both are for every researcher, not only the owner: a research
 * lead answering "what does Agnes see?" should not need a second account.
 */
const row =
  "flex w-full cursor-pointer flex-col gap-0.5 px-5 py-3.5 text-left transition-colors hover:bg-surface-sunken sm:flex-row sm:items-baseline sm:gap-4";
const name = "w-44 shrink-0 text-sm font-medium text-accent-text";
const sentence = "text-sm text-text-secondary";

export function ViewAsRows() {
  const router = useRouter();
  return (
    <ul className="mt-3 divide-y divide-border rounded-lg border border-border bg-surface">
      <li>
        <button
          type="button"
          className={row}
          onClick={() => {
            setViewAs("annotator");
            router.push("/annotator");
          }}
        >
          <span className={name}>Annotator</span>
          <span className={sentence}>
            The menu and pages a speaker works in. You stay signed in as
            yourself, so what you submit there is saved as your own work.
          </span>
        </button>
      </li>
      <li>
        <Link href="/learner" className={row}>
          <span className={name}>Learner</span>
          <span className={sentence}>
            The chat a learner has with the latest Igala model, with English
            on request.
          </span>
        </Link>
      </li>
    </ul>
  );
}
