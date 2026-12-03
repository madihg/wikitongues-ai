/**
 * Demo accounts: a login handed to visitors (the Google teams, Dec 3 2026) so
 * they can try the platform for a week without touching the data.
 *
 * Halim's ask (2026-12-03): "a way to demo a few prompts and see the prompts
 * but not export", "no access to all the data or exports", "valid for a week
 * from today".
 *
 * What a demo account can do, and nothing else (enforced in src/proxy.ts on
 * every request, page and API alike, deny by default):
 *   - the learner chat with the latest Igala model, English on request
 *     (/learner), under a smaller daily budget than a learner's;
 *   - the Annotate page: real prompts with two model answers, write your own,
 *     pick, correct. Every row it saves is a demo row (isDemo, its own demo
 *     session), the flag every export, leaderboard and training source
 *     already leaves out. The server forces this; the browser cannot unset it.
 *
 * What it can never reach: any researcher page or API (data, exports, people,
 * costs, the prompt catalogue, the frozen benchmark), speech, the hours
 * ledger, skipping or flagging prompts (those rows are not demo-scoped).
 *
 * Expiry: past `until` the login is refused, and a session already open is
 * signed out on its next request.
 *
 * The account row itself (role LEARNER, a bcrypt hash) is created once in the
 * database; this file only decides what an email that is listed here may do.
 * To retire one early, set its `until` to a past date and KEEP the entry
 * (deleting the entry would lift these limits from a session still open),
 * and delete its row or change its password in the database.
 */

export interface DemoAccount {
  email: string;
  /** The last moment the login works. */
  until: Date;
  /** Every annotation row this account saves carries this demo session. */
  demoSessionId: string;
  /** Learner chat messages per rolling day, shared by everyone on the login. */
  chatPerDay: number;
  /** Annotate answers saved per rolling day (demo rows), same sharing. */
  submitsPerDay: number;
}

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  {
    email: "demo@wikitongues.org",
    // Thursday Dec 10 2026, end of the day in California (PST, UTC-8).
    until: new Date("2026-12-11T07:59:59Z"),
    demoSessionId: "demo-account-google-dec-2026",
    // Two model requests per message: 30 keeps the visitors well inside the
    // 250 Gemini requests a day the account shares with everything else.
    chatPerDay: 30,
    submitsPerDay: 60,
  },
];

export function demoAccountFor(email?: string | null): DemoAccount | null {
  if (!email) return null;
  const e = email.trim().toLowerCase();
  return DEMO_ACCOUNTS.find((a) => a.email === e) ?? null;
}

export function isDemoAccount(email?: string | null): boolean {
  return demoAccountFor(email) !== null;
}

export function demoExpired(
  account: DemoAccount,
  now: Date = new Date(),
): boolean {
  return now.getTime() > account.until.getTime();
}

/** The demo session a demo account's annotation rows are saved under, or null. */
export function forcedDemoSession(email?: string | null): string | null {
  return demoAccountFor(email)?.demoSessionId ?? null;
}

/** Where a demo account lands, and where a page it may not open sends it. */
export const DEMO_HOME = "/learner";

/** Pages a demo account may open (the path, or anything under it). */
const DEMO_PAGES = ["/learner", "/annotator/annotate"];
/** Pages that are the same for everyone, signed in or not. */
const OPEN_PAGES = ["/", "/login", "/how-it-works", "/forbidden"];

/** API calls a demo account may make: method, then the exact path. */
const DEMO_API: readonly (readonly [string, string])[] = [
  // The learner chat: a turn, the English of a message, reopening its own
  // conversation (the chat reloads through the old tutor route).
  ["POST", "/api/learner/chat"],
  ["POST", "/api/learner/english"],
  ["GET", "/api/chat"],
  // Annotate: the plan, the next task, the answer. Next and submit are forced
  // into demo on the server (forcedDemoSession).
  ["GET", "/api/annotator/work"],
  ["GET", "/api/annotations/next"],
  ["POST", "/api/annotations/submit"],
];

export type DemoDecision =
  | { kind: "allow" }
  /** Signed out: the session cookie is cleared, then this page opens. */
  | { kind: "expired"; api: boolean }
  | { kind: "redirect"; to: string }
  | { kind: "deny"; status: 403 };

function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Pure: what happens to one request from a demo account. Sign-in, sign-out
 * and the session read (/api/auth/*) always pass, so an expired visitor can
 * still be signed out cleanly.
 */
export function demoDecision(
  account: DemoAccount,
  method: string,
  pathname: string,
  now: Date = new Date(),
): DemoDecision {
  const api = under(pathname, "/api");
  if (under(pathname, "/api/auth")) return { kind: "allow" };
  if (demoExpired(account, now)) return { kind: "expired", api };
  if (api) {
    if (under(pathname, "/api/public")) return { kind: "allow" };
    const m = method.toUpperCase();
    const ok = DEMO_API.some(([am, ap]) => am === m && pathname === ap);
    return ok ? { kind: "allow" } : { kind: "deny", status: 403 };
  }
  // A file the pages load (an image, a font): nothing behind it to protect.
  if (/\/[^/]+\.[a-z0-9]+$/i.test(pathname)) return { kind: "allow" };
  if (OPEN_PAGES.includes(pathname)) return { kind: "allow" };
  if (DEMO_PAGES.some((p) => under(pathname, p))) return { kind: "allow" };
  return { kind: "redirect", to: DEMO_HOME };
}

/** The line every demo page shows. */
export function demoNotice(account: DemoAccount): string {
  const day = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "America/Los_Angeles",
  }).format(account.until);
  return `Demo account: try anything, nothing you do here goes into the data. It works until ${day}.`;
}

/** Annotate questions a demo login may load per hour, per server instance. */
export const DEMO_TASKS_PER_HOUR = 120;
const HOUR = 60 * 60_000;
const taskLoads = new Map<string, number[]>();

/**
 * True while the demo login is under its hourly number of question loads.
 * Kept in memory, so it is per server instance: a brake on walking the whole
 * queue through "New prompt", not an exact count.
 */
export function demoTaskAllowed(
  email: string,
  now: number = Date.now(),
  log: Map<string, number[]> = taskLoads,
): boolean {
  const recent = (log.get(email) ?? []).filter((t) => now - t < HOUR);
  if (recent.length >= DEMO_TASKS_PER_HOUR) {
    log.set(email, recent);
    return false;
  }
  recent.push(now);
  log.set(email, recent);
  return true;
}
