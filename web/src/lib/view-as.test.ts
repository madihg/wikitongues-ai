import { describe, it, expect } from "vitest";
import { navForRole, OWNER_EMAILS } from "@/lib/personas";
import { readViewAs, sidebarIdentity, writeViewAs, VIEW_AS_KEY } from "./view-as";

function fakeStore() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

describe("view as", () => {
  it("remembers the annotator view and forgets it", () => {
    const store = fakeStore();
    expect(readViewAs(store)).toBeNull();
    writeViewAs(store, "annotator");
    expect(readViewAs(store)).toBe("annotator");
    writeViewAs(store, null);
    expect(readViewAs(store)).toBeNull();
  });

  it("reads nothing from a value it does not know, or with no storage", () => {
    const store = fakeStore();
    store.setItem(VIEW_AS_KEY, "owner");
    expect(readViewAs(store)).toBeNull();
    expect(readViewAs(null)).toBeNull();
    expect(() => writeViewAs(null, "annotator")).not.toThrow();
  });

  it("gives a researcher in annotator view exactly an annotator's links", () => {
    const annotator = navForRole("ANNOTATOR", "a@example.com");
    for (const [role, email] of [
      ["RESEARCHER", "r@example.com"],
      // The owner passes by email: the view must still leave research out.
      ["ANNOTATOR", OWNER_EMAILS[0]],
    ]) {
      const shown = sidebarIdentity(role, email, "annotator");
      expect(shown.viewing).toBe("annotator");
      expect(navForRole(shown.role, shown.email)).toEqual(annotator);
    }
  });

  it("changes nothing for a researcher who is not in a view", () => {
    const shown = sidebarIdentity("RESEARCHER", "r@example.com", null);
    expect(shown).toEqual({
      role: "RESEARCHER",
      email: "r@example.com",
      viewing: null,
    });
  });

  it("ignores the stored view for an annotator and a learner", () => {
    for (const role of ["ANNOTATOR", "LEARNER"]) {
      const shown = sidebarIdentity(role, "x@example.com", "annotator");
      expect(shown).toEqual({ role, email: "x@example.com", viewing: null });
    }
  });
});
