import { describe, expect, it } from "vitest";
import {
  DEMO_ACCOUNTS,
  DEMO_HOME,
  demoAccountFor,
  demoDecision,
  demoExpired,
  demoNotice,
  forcedDemoSession,
  isDemoAccount,
} from "./demo-account";
import { navForRole } from "./personas";
import { budgetFor } from "./chat-guard";

const demo = demoAccountFor("demo@wikitongues.org")!;
const during = new Date("2026-12-05T18:00:00Z");
const after = new Date("2026-12-11T08:00:01Z");

describe("which emails are demo accounts", () => {
  it("knows the Google demo login, whatever the case or spaces", () => {
    expect(isDemoAccount("demo@wikitongues.org")).toBe(true);
    expect(isDemoAccount("  Demo@Wikitongues.org ")).toBe(true);
  });

  it("knows nobody else", () => {
    for (const e of [
      null,
      undefined,
      "",
      "madihalim@gmail.com",
      "demo@wikitongues.org.evil.com",
    ]) {
      expect(isDemoAccount(e)).toBe(false);
      expect(forcedDemoSession(e)).toBeNull();
    }
  });

  it("forces its own demo session on every annotation row", () => {
    expect(forcedDemoSession("demo@wikitongues.org")).toBe(demo.demoSessionId);
    expect(demo.demoSessionId.length).toBeGreaterThan(0);
  });
});

describe("expiry: the end of Thursday Dec 10 in California", () => {
  it("works through Dec 10 PT and stops after", () => {
    expect(demoExpired(demo, new Date("2026-12-10T23:59:00-08:00"))).toBe(
      false,
    );
    expect(demoExpired(demo, new Date("2026-12-11T00:00:01-08:00"))).toBe(true);
  });

  it("says Dec 10 on the page", () => {
    expect(demoNotice(demo)).toContain("Dec 10");
  });
});

describe("what a demo account may open", () => {
  const allow = (method: string, path: string) =>
    demoDecision(demo, method, path, during).kind;

  it("opens the learner chat and Annotate", () => {
    for (const p of [
      "/learner",
      "/learner/chat",
      "/annotator/annotate",
      "/",
      "/login",
    ]) {
      expect(allow("GET", p)).toBe("allow");
    }
  });

  it("is sent home from every other page", () => {
    for (const p of [
      "/admin",
      "/admin/data/export",
      "/admin/data/prompts",
      "/admin/people",
      "/admin/arena/costs",
      "/annotator",
      "/annotator/prompts",
      "/annotator/history",
      "/speak",
      "/lab/speech",
      "/register",
    ]) {
      expect(demoDecision(demo, "GET", p, during)).toEqual({
        kind: "redirect",
        to: DEMO_HOME,
      });
    }
  });

  it("makes only the chat and the annotate calls, the rest are refused", () => {
    expect(allow("POST", "/api/learner/chat")).toBe("allow");
    expect(allow("POST", "/api/learner/english")).toBe("allow");
    expect(allow("GET", "/api/chat")).toBe("allow");
    expect(allow("GET", "/api/annotator/work")).toBe("allow");
    expect(allow("GET", "/api/annotations/next")).toBe("allow");
    expect(allow("POST", "/api/annotations/submit")).toBe("allow");
    expect(allow("GET", "/api/auth/session")).toBe("allow");
    expect(allow("POST", "/api/auth/signout")).toBe("allow");
    for (const [m, p] of [
      ["POST", "/api/chat"],
      ["GET", "/api/arena/export"],
      ["GET", "/api/prompts"],
      ["DELETE", "/api/prompts/abc"],
      ["POST", "/api/annotations/skip"],
      ["POST", "/api/annotations/flag"],
      ["GET", "/api/admin/lead"],
      ["POST", "/api/activity"],
      ["POST", "/api/speech/upload"],
      ["GET", "/api/annotations/next/extra"],
      ["DELETE", "/api/annotations/submit"],
    ]) {
      expect(demoDecision(demo, m, p, during)).toEqual({
        kind: "deny",
        status: 403,
      });
    }
  });

  it("after the last day: signed out, pages and calls alike, sign-out still works", () => {
    expect(demoDecision(demo, "GET", "/learner", after)).toEqual({
      kind: "expired",
      api: false,
    });
    expect(demoDecision(demo, "POST", "/api/learner/chat", after)).toEqual({
      kind: "expired",
      api: true,
    });
    expect(demoDecision(demo, "POST", "/api/auth/signout", after)).toEqual({
      kind: "allow",
    });
  });
});

describe("the demo account's menu and chat budget", () => {
  it("has two links and no researcher tools", () => {
    const links = navForRole("LEARNER", "demo@wikitongues.org");
    expect(links.map((l) => l.href)).toEqual([
      "/learner",
      "/annotator/annotate",
    ]);
    // Even if the row were ever given a researcher role.
    expect(navForRole("RESEARCHER", "demo@wikitongues.org")).toEqual(links);
  });

  it("stops the chat at its own smaller daily number", () => {
    const now = new Date("2026-12-05T18:00:00Z");
    const sent = Array.from(
      { length: demo.chatPerDay },
      (_, i) => new Date(now.getTime() - (i + 2) * 60_000),
    );
    expect(budgetFor(sent.slice(1), now, demo.chatPerDay).ok).toBe(true);
    const full = budgetFor(sent, now, demo.chatPerDay);
    expect(full.ok).toBe(false);
    // Everyone else keeps the usual day.
    expect(budgetFor(sent, now).ok).toBe(true);
  });

  it("lists one account today", () => {
    expect(DEMO_ACCOUNTS.map((a) => a.email)).toEqual(["demo@wikitongues.org"]);
  });
});

describe("the brake on loading questions", () => {
  it("stops at the hourly number and opens again an hour later", async () => {
    const { demoTaskAllowed, DEMO_TASKS_PER_HOUR } = await import(
      "./demo-account"
    );
    const log = new Map<string, number[]>();
    const t0 = 1_000_000;
    for (let i = 0; i < DEMO_TASKS_PER_HOUR; i++) {
      expect(demoTaskAllowed("demo@wikitongues.org", t0 + i, log)).toBe(true);
    }
    expect(demoTaskAllowed("demo@wikitongues.org", t0 + 500, log)).toBe(false);
    expect(
      demoTaskAllowed("demo@wikitongues.org", t0 + 60 * 60_000 + 500, log),
    ).toBe(true);
  });
});
