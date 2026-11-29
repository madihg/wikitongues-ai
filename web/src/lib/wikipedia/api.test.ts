import { describe, it, expect, vi } from "vitest";
import {
  articleApiUrl,
  lookupArticle,
  readArticleResponse,
  readSearchResponse,
  searchApiUrl,
} from "./api";

const HOST = "en.wikipedia.org" as const;

/** The answer shape the API gives with formatversion=2. */
const found = (over: Record<string, unknown> = {}) => ({
  batchcomplete: true,
  query: {
    normalized: [{ fromencoded: false, from: "idah", to: "Idah" }],
    pages: [
      {
        pageid: 1,
        ns: 0,
        title: "Idah",
        extract: "Idah is a town.\n\n\n== History ==\nIt is old.",
        fullurl: "https://en.wikipedia.org/wiki/Idah",
        canonicalurl: "https://en.wikipedia.org/wiki/Idah",
        description: "Town in Kogi State, Nigeria",
        ...over,
      },
    ],
  },
});

describe("articleApiUrl", () => {
  const url = new URL(articleApiUrl(HOST, "Niger River & co"));

  it("asks English Wikipedia's API, as an anonymous cross-site read", () => {
    expect(url.origin + url.pathname).toBe(
      "https://en.wikipedia.org/w/api.php",
    );
    expect(url.searchParams.get("origin")).toBe("*");
    expect(url.searchParams.get("format")).toBe("json");
  });

  it("asks for plain text with wiki-style headings, following redirects", () => {
    expect(url.searchParams.get("prop")).toBe(
      "extracts|info|langlinks|pageprops|description",
    );
    expect(url.searchParams.get("explaintext")).toBe("1");
    expect(url.searchParams.get("exsectionformat")).toBe("wiki");
    expect(url.searchParams.get("redirects")).toBe("1");
  });

  it("asks whether the article already exists on Igala Wikipedia", () => {
    expect(url.searchParams.get("lllang")).toBe("igl");
    expect(url.searchParams.get("llprop")).toBe("url");
  });

  it("carries the title intact, whatever characters it has", () => {
    expect(url.searchParams.get("titles")).toBe("Niger River & co");
  });

  it("uses the Simple English site when that is where the link pointed", () => {
    expect(articleApiUrl("simple.wikipedia.org", "Nigeria")).toMatch(
      /^https:\/\/simple\.wikipedia\.org\/w\/api\.php\?/,
    );
  });
});

describe("searchApiUrl", () => {
  it("searches articles only, five at most", () => {
    const url = new URL(searchApiUrl(HOST, "igala kingdom"));
    expect(url.searchParams.get("list")).toBe("search");
    expect(url.searchParams.get("srsearch")).toBe("igala kingdom");
    expect(url.searchParams.get("srnamespace")).toBe("0");
    expect(url.searchParams.get("srlimit")).toBe("5");
    expect(url.searchParams.get("origin")).toBe("*");
  });
});

describe("readArticleResponse", () => {
  it("reads title, text, address and description", () => {
    const a = readArticleResponse(HOST, found());
    expect(a).toEqual({
      kind: "found",
      article: {
        host: HOST,
        title: "Idah",
        url: "https://en.wikipedia.org/wiki/Idah",
        description: "Town in Kogi State, Nigeria",
        extract: "Idah is a town.\n\n\n== History ==\nIt is old.",
        igala: null,
        disambiguation: false,
      },
    });
  });

  it("reads the Igala twin when Wikipedia lists one", () => {
    const a = readArticleResponse(
      HOST,
      found({
        langlinks: [
          {
            lang: "igl",
            url: "https://igl.wikipedia.org/wiki/Idah",
            title: "Idah",
          },
        ],
      }),
    );
    expect(a.kind === "found" && a.article.igala).toEqual({
      title: "Idah",
      url: "https://igl.wikipedia.org/wiki/Idah",
    });
  });

  it("reads the older answer format too (pages keyed by id, title under *)", () => {
    const a = readArticleResponse(HOST, {
      query: {
        pages: {
          "1": {
            pageid: 1,
            title: "Idah",
            extract: "Idah is a town.",
            fullurl: "https://en.wikipedia.org/wiki/Idah",
            langlinks: [
              {
                lang: "igl",
                url: "https://igl.wikipedia.org/wiki/Idah",
                "*": "Idah",
              },
            ],
          },
        },
      },
    });
    expect(a.kind).toBe("found");
    expect(a.kind === "found" && a.article.igala?.title).toBe("Idah");
  });

  it("ignores a twin in some other language", () => {
    const a = readArticleResponse(
      HOST,
      found({
        langlinks: [
          { lang: "fr", url: "https://fr.wikipedia.org/wiki/Idah", title: "Idah" },
        ],
      }),
    );
    expect(a.kind === "found" && a.article.igala).toBeNull();
  });

  it("flags a page that only lists articles of the same name", () => {
    const a = readArticleResponse(
      HOST,
      found({ pageprops: { disambiguation: "" } }),
    );
    expect(a.kind === "found" && a.article.disambiguation).toBe(true);
  });

  it("builds the address itself when the answer has none", () => {
    const a = readArticleResponse(
      HOST,
      found({ title: "Kogi State", fullurl: undefined, canonicalurl: undefined }),
    );
    expect(a.kind === "found" && a.article.url).toBe(
      "https://en.wikipedia.org/wiki/Kogi_State",
    );
  });

  it("a page that does not exist is missing, in both answer formats", () => {
    expect(
      readArticleResponse(HOST, {
        query: { pages: [{ title: "Xyzzy", missing: true }] },
      }),
    ).toEqual({ kind: "missing" });
    expect(
      readArticleResponse(HOST, {
        query: { pages: { "-1": { title: "Xyzzy", missing: "" } } },
      }),
    ).toEqual({ kind: "missing" });
    expect(
      readArticleResponse(HOST, {
        query: { pages: [{ title: "<>", invalid: true }] },
      }),
    ).toEqual({ kind: "missing" });
  });

  it("a page with no text is missing: there is nothing to translate", () => {
    expect(readArticleResponse(HOST, found({ extract: "" }))).toEqual({
      kind: "missing",
    });
    expect(readArticleResponse(HOST, found({ extract: "  \n " }))).toEqual({
      kind: "missing",
    });
    expect(readArticleResponse(HOST, { query: {} })).toEqual({
      kind: "missing",
    });
  });

  it("an error from the API is reported with Wikipedia's own words", () => {
    expect(
      readArticleResponse(HOST, {
        error: { code: "ratelimited", info: "You've exceeded your rate limit." },
      }),
    ).toEqual({ kind: "failed", message: "You've exceeded your rate limit." });
  });

  it("never throws on a nonsense answer", () => {
    for (const junk of [null, undefined, 42, "text", [], { query: "no" }]) {
      expect(() => readArticleResponse(HOST, junk)).not.toThrow();
    }
    expect(readArticleResponse(HOST, null).kind).toBe("failed");
  });
});

describe("readSearchResponse", () => {
  it("lists the titles, best first, without repeats", () => {
    expect(
      readSearchResponse({
        query: {
          search: [
            { ns: 0, title: "Igala people" },
            { ns: 0, title: "Igala language" },
            { ns: 0, title: "Igala people" },
            { ns: 0 },
          ],
        },
      }),
    ).toEqual(["Igala people", "Igala language"]);
  });

  it("is empty for anything unreadable", () => {
    for (const junk of [null, {}, { query: {} }, { query: { search: "x" } }]) {
      expect(readSearchResponse(junk)).toEqual([]);
    }
  });
});

describe("lookupArticle", () => {
  it("returns the article in one request when the title exists", async () => {
    const get = vi.fn(async (url: string) => {
      void url;
      return found();
    });
    const result = await lookupArticle(HOST, "Idah", get);
    expect(result.kind).toBe("found");
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][0]).toBe(articleApiUrl(HOST, "Idah"));
  });

  it("offers the closest titles when the title does not exist", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({
        query: { pages: [{ title: "Igala kingdm", missing: true }] },
      })
      .mockResolvedValueOnce({
        query: { search: [{ title: "Igala Kingdom" }, { title: "Igala people" }] },
      });
    const result = await lookupArticle(HOST, "Igala kingdm", get);
    expect(result).toEqual({
      kind: "missing",
      suggestions: ["Igala Kingdom", "Igala people"],
    });
    expect(get.mock.calls[1][0]).toBe(searchApiUrl(HOST, "Igala kingdm"));
  });

  it("says Wikipedia could not be reached, and points at Paste text, when the network fails", async () => {
    const get = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const result = await lookupArticle(HOST, "Idah", get);
    expect(result.kind).toBe("failed");
    expect(result.kind === "failed" && result.message).toMatch(/Paste text/);
  });

  it("a failed search still answers missing, with nothing to suggest", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({ query: { pages: [{ missing: true }] } })
      .mockRejectedValueOnce(new Error("offline"));
    expect(await lookupArticle(HOST, "Nope", get)).toEqual({
      kind: "missing",
      suggestions: [],
    });
  });
});
