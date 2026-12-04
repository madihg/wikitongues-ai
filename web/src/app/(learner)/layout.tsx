"use client";

import { useSession, signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { isResearcher } from "@/lib/personas";
import { demoAccountFor } from "@/lib/demo-account";
import { Sidebar } from "@/components/sidebar";

export default function LearnerLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { data: session, status } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (status === "loading") return;
    if (!session) {
      router.push("/");
    }
  }, [session, status, router]);

  if (status === "loading" || !session) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-text-tertiary">Loading...</div>
      </div>
    );
  }

  // Anyone but a learner keeps their left sidebar here (Halim, 2026-12-03:
  // "let's keep the left hand side bar when testing learner"): a researcher
  // or an annotator looking at the learner's page from More, "View as", and
  // a demo account, whose sidebar holds its two pages. The sidebar carries
  // the way back, the account and Sign out, so there is no header.
  const { role, email } = session.user;
  const demo = demoAccountFor(email);
  if (demo || isResearcher(role, email) || role === "ANNOTATOR") {
    return (
      <div className="flex h-dvh flex-col min-[900px]:flex-row">
        <Sidebar />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
          {!demo && (
            <p
              data-testid="learner-view-note"
              className="border-b border-border bg-surface px-4 py-2 text-xs text-text-tertiary sm:px-6"
            >
              Learner view: this is the page a learner has.
            </p>
          )}
          <main className="min-h-0 flex-1 overflow-hidden">{children}</main>
        </div>
      </div>
    );
  }

  // A learner: the chat and nothing else.
  return (
    <div className="flex h-dvh flex-col bg-background">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border bg-surface px-4 py-2.5 sm:px-6">
        <div className="flex items-baseline gap-3">
          <span className="text-base font-semibold text-text-primary sm:text-lg">
            Wikitongues AI
          </span>
          <span className="text-sm text-text-tertiary">Learner</span>
        </div>
        <div className="flex items-center gap-4">
          <span className="hidden text-sm text-text-secondary sm:inline">
            {session.user.name || session.user.email}
          </span>
          <button
            onClick={() => signOut({ callbackUrl: "/" })}
            className="min-h-11 cursor-pointer text-sm text-text-tertiary hover:text-text-secondary sm:min-h-0"
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-hidden">{children}</main>
    </div>
  );
}
