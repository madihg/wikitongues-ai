import { describe, it, expect } from "vitest";
import {
  APP_ORIGIN,
  OLD_HOSTS,
  OLD_HOST_SOURCE,
  oldHostRedirects,
} from "./old-hosts";

describe("the old addresses", () => {
  // "/:path(<pattern>)": the pattern is what the path after the first slash
  // must match (Next compiles it the same way; checked against a running
  // server with each host name on 2026-12-03).
  const pattern = /^\/:path\((.*)\)$/.exec(OLD_HOST_SOURCE)![1];
  const source = new RegExp(`^/(?:${pattern})$`);

  it("redirect every page", () => {
    for (const p of ["/", "/admin/speech", "/learner", "/apiary", "/login"]) {
      expect(source.test(p), p).toBe(true);
    }
  });

  it("leave /api where it is: the public site and the worker call it", () => {
    for (const p of ["/api", "/api/public/stats", "/api/speech/jobs/callback"]) {
      expect(source.test(p), p).toBe(false);
    }
  });

  it("one rule per old host, to the same path on the app's address, not cached for good", () => {
    const rules = oldHostRedirects();
    expect(rules.map((r) => r.has[0].value)).toEqual([...OLD_HOSTS]);
    for (const r of rules) {
      expect(r.has).toEqual([{ type: "host", value: r.has[0].value }]);
      expect(r.destination).toBe(`${APP_ORIGIN}/:path`);
      expect(r.permanent).toBe(false);
    }
    expect(OLD_HOSTS).not.toContain("app.wikitongues.org");
  });
});
