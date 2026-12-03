"use client";

import Link from "next/link";
import { useSession, signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { isResearcher } from "@/lib/personas";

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

  // A researcher or an annotator looking at the learner's page (from More,
  // "View as"): one link back to their own pages. A learner has none.
  const { role, email } = session.user;
  const back = isResearcher(role, email)
    ? { href: "/admin/more", label: "Back to the researcher pages" }
    : role === "ANNOTATOR"
      ? { href: "/annotator", label: "Back to my work" }
      : null;

  return (
    <div className="flex h-dvh flex-col bg-background">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border bg-surface px-4 py-2.5 sm:px-6">
        <div className="flex items-baseline gap-3">
          <span className="text-base font-semibold text-text-primary sm:text-lg">
            Wikitongues AI
          </span>
          <span className="text-sm text-text-tertiary">
            {back ? "Learner view" : "Learner"}
          </span>
        </div>
        <div className="flex items-center gap-4">
          {back ? (
            <Link
              href={back.href}
              className="flex min-h-11 items-center text-sm font-medium text-accent-text underline-offset-2 hover:underline sm:min-h-0"
            >
              {back.label}
            </Link>
          ) : (
            <span className="hidden text-sm text-text-secondary sm:inline">
              {session.user.name || session.user.email}
            </span>
          )}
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
