import { describe, it, expect } from "vitest";
import { notListedNote } from "./cost-ledger";

/**
 * The cost page lists every receipt and only the newest of the other rows.
 * When it leaves rows out it has to say so, and say that the totals are whole:
 * a reader who adds up the list must not conclude the totals are wrong.
 */
describe("notListedNote", () => {
  it("says nothing when every row is listed", () => {
    expect(notListedNote(0)).toBeNull();
    // An older server that does not send the count at all.
    expect(notListedNote(undefined)).toBeNull();
    expect(notListedNote(Number.NaN)).toBeNull();
    expect(notListedNote(-3)).toBeNull();
  });

  it("counts the rows left out and says the totals still hold them", () => {
    const note = notListedNote(134);
    expect(note).toContain("134 older rows are not listed");
    expect(note).toContain("every receipt");
    expect(note).toContain("still counted in every total");
  });

  it("gets one row right", () => {
    expect(notListedNote(1)).toContain("1 older row is not listed");
  });
});
