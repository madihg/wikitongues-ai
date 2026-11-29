import { describe, it, expect } from "vitest";
import { interwikiPrefix, parseWikipediaSource } from "./source";

const ok = (input: string) => {
  const s = parseWikipediaSource(input);
  if (!s.ok) throw new Error(`expected a source, got: ${s.message}`);
  return s;
};
const refused = (input: string) => {
  const s = parseWikipediaSource(input);
  if (s.ok) throw new Error(`expected a refusal, got: ${s.title}`);
  return s.message;
};

describe("parseWikipediaSource: every way a link arrives", () => {
  it("reads the address bar of an article", () => {
    expect(ok("https://en.wikipedia.org/wiki/Igala_people")).toEqual({
      ok: true,
      host: "en.wikipedia.org",
      title: "Igala people",
    });
  });

  it("reads the phone address, which is the same site", () => {
    expect(ok("https://en.m.wikipedia.org/wiki/Kogi_State").title).toBe(
      "Kogi State",
    );
    expect(ok("https://en.m.wikipedia.org/wiki/Kogi_State").host).toBe(
      "en.wikipedia.org",
    );
  });

  it("ignores a section anchor and the tracking a share button adds", () => {
    expect(ok("https://en.wikipedia.org/wiki/Lagos#History").title).toBe(
      "Lagos",
    );
    expect(
      ok("https://en.m.wikipedia.org/wiki/Lagos?wprov=sfla1").title,
    ).toBe("Lagos");
  });

  it("decodes a title with accents, brackets and a slash", () => {
    expect(
      ok("https://en.wikipedia.org/wiki/Benue_River_(Nigeria)").title,
    ).toBe("Benue River (Nigeria)");
    expect(ok("https://en.wikipedia.org/wiki/S%C3%A3o_Paulo").title).toBe(
      "São Paulo",
    );
    expect(ok("https://en.wikipedia.org/wiki/AC/DC").title).toBe("AC/DC");
  });

  it("reads the long form with ?title=", () => {
    expect(
      ok("https://en.wikipedia.org/w/index.php?title=Idah&oldid=12345").title,
    ).toBe("Idah");
  });

  it("accepts a link pasted without https, with www, or with a trailing note", () => {
    expect(ok("en.wikipedia.org/wiki/Idah").title).toBe("Idah");
    expect(ok("www.en.wikipedia.org/wiki/Idah").title).toBe("Idah");
    expect(ok("  https://en.wikipedia.org/wiki/Idah  ").title).toBe("Idah");
    expect(ok("https://en.wikipedia.org/wiki/Idah (this one)").title).toBe(
      "Idah",
    );
  });

  it("accepts Simple English Wikipedia as English", () => {
    const s = ok("https://simple.wikipedia.org/wiki/Nigeria");
    expect(s.host).toBe("simple.wikipedia.org");
    expect(interwikiPrefix(s.host)).toBe("simple");
    expect(interwikiPrefix("en.wikipedia.org")).toBe("en");
  });

  it("survives a stray percent sign instead of throwing", () => {
    expect(ok("https://en.wikipedia.org/wiki/100%_Design").title).toBe(
      "100% Design",
    );
  });
});

describe("parseWikipediaSource: a title typed by hand", () => {
  it("is looked up on English Wikipedia", () => {
    expect(ok("Igala people")).toEqual({
      ok: true,
      host: "en.wikipedia.org",
      title: "Igala people",
    });
  });

  it("is not mistaken for a link because it has a full stop in it", () => {
    expect(ok("St. Louis").title).toBe("St. Louis");
    expect(ok("U.S. Route 66").title).toBe("U.S. Route 66");
    expect(ok("Mr. Robot").title).toBe("Mr. Robot");
  });

  it("tidies underscores and doubled spaces", () => {
    expect(ok("Kogi_State").title).toBe("Kogi State");
    expect(ok("  Kogi    State ").title).toBe("Kogi State");
  });
});

describe("parseWikipediaSource: what it refuses, and what it says", () => {
  it("an empty box", () => {
    expect(refused("   ")).toMatch(/Paste a Wikipedia link/);
  });

  it("another language's Wikipedia, with the way out", () => {
    expect(refused("https://fr.wikipedia.org/wiki/Lagos")).toMatch(
      /English version/,
    );
    expect(refused("https://ha.m.wikipedia.org/wiki/Lagos")).toMatch(
      /English version/,
    );
    // Igala Wikipedia itself is the destination, not a source.
    expect(refused("https://igl.wikipedia.org/wiki/Idah")).toMatch(
      /English version/,
    );
  });

  it("a link that is not Wikipedia", () => {
    expect(refused("https://www.britannica.com/place/Lagos")).toMatch(
      /not a Wikipedia link/,
    );
    expect(refused("ftp://en.wikipedia.org/wiki/Lagos")).toMatch(
      /not a Wikipedia link/,
    );
    // A look-alike host is not Wikipedia either.
    expect(refused("https://en.wikipedia.org.example.com/wiki/Lagos")).toMatch(
      /not a Wikipedia link/,
    );
  });

  it("the front page, and a link with no article in it", () => {
    expect(refused("https://www.wikipedia.org/")).toMatch(/front page/);
    expect(refused("https://en.wikipedia.org/")).toMatch(
      /does not point at an article/,
    );
    expect(refused("https://en.wikipedia.org/wiki/")).toMatch(
      /does not point at an article/,
    );
  });

  it("pages that are not articles", () => {
    for (const link of [
      "https://en.wikipedia.org/wiki/Special:Random",
      "https://en.wikipedia.org/wiki/File:Flag_of_Nigeria.svg",
      "https://en.wikipedia.org/wiki/Category:Kogi_State",
      "https://en.wikipedia.org/wiki/Talk:Lagos",
      "https://en.wikipedia.org/wiki/Wikipedia:About",
    ]) {
      expect(refused(link), link).toMatch(/not an article/);
    }
    expect(refused("Category:Kogi State")).toMatch(/not an article/);
  });

  it("a whole passage pasted into the link box points at the other tab", () => {
    const passage =
      "Lagos is a large metropolitan city in southwestern Nigeria. ".repeat(5);
    expect(refused(passage)).toMatch(/Paste text/);
    expect(refused("First line\nSecond line")).toMatch(/Paste text/);
  });

  it("never says anything with a long dash in it", () => {
    for (const bad of [
      "",
      "https://fr.wikipedia.org/wiki/Lagos",
      "https://example.com",
      "https://www.wikipedia.org/",
      "https://en.wikipedia.org/wiki/Special:Random",
    ]) {
      const message = refused(bad);
      expect(message).not.toContain(String.fromCharCode(0x2014));
      expect(message).not.toContain(String.fromCharCode(0x2013));
    }
  });
});
