import type { WikipediaHost } from "./source";

/**
 * Reading one article from Wikipedia's public API, in the reader's browser.
 *
 * WHY THE BROWSER AND NOT OUR SERVER
 * ----------------------------------
 * The request is the same one a person makes by opening the article: an
 * anonymous read, allowed from any page by `origin=*`. Made from the browser
 * it needs no key, no proxy route of ours, and nothing about the reader ever
 * passes through our server. If Wikipedia cannot be reached, the page still
 * works: the text can be pasted instead.
 *
 * The functions that build an address and read an answer are pure, so the
 * shapes the API returns are pinned by test without a network. `lookupArticle`
 * is the only one that fetches, and its fetch is injected.
 */

export interface WikipediaArticle {
  host: WikipediaHost;
  /** The title the article is really filed under, after redirects. */
  title: string;
  /** The address of the article, for the credit line. */
  url: string;
  /** Wikipedia's one-line description of the subject, when it has one. */
  description: string | null;
  /** The article as plain text, headings written as == Heading ==. */
  extract: string;
  /** The same article on Igala Wikipedia, when it already exists there. */
  igala: { title: string; url: string } | null;
  /** A page that only lists other articles of the same name. */
  disambiguation: boolean;
}

export type ArticleAnswer =
  | { kind: "found"; article: WikipediaArticle }
  | { kind: "missing" }
  | { kind: "failed"; message: string };

export type ArticleLookup =
  | { kind: "found"; article: WikipediaArticle }
  /** No article of that title; these are the closest ones, best first. */
  | { kind: "missing"; suggestions: string[] }
  | { kind: "failed"; message: string };

/** Igala Wikipedia's language code. */
export const IGALA_WIKIPEDIA_CODE = "igl";

const apiBase = (host: WikipediaHost) => `https://${host}/w/api.php`;

/** The one request that returns an article's text, address and Igala twin. */
export function articleApiUrl(host: WikipediaHost, title: string): string {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    // Anonymous cross-site read: Wikipedia answers any page that asks this way.
    origin: "*",
    redirects: "1",
    prop: "extracts|info|langlinks|pageprops|description",
    explaintext: "1",
    exsectionformat: "wiki",
    exlimit: "1",
    inprop: "url",
    lllang: IGALA_WIKIPEDIA_CODE,
    llprop: "url",
    ppprop: "disambiguation",
    titles: title,
  });
  return `${apiBase(host)}?${params.toString()}`;
}

/** The closest article titles to what was typed. */
export function searchApiUrl(host: WikipediaHost, query: string): string {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    origin: "*",
    list: "search",
    srsearch: query,
    srnamespace: "0",
    srlimit: "5",
    srprop: "",
  });
  return `${apiBase(host)}?${params.toString()}`;
}

type Json = Record<string, unknown>;
const isObject = (x: unknown): x is Json =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown): string | null =>
  typeof x === "string" && x.length > 0 ? x : null;

/**
 * Read the answer to articleApiUrl. Tolerant on purpose: the newer answer
 * format lists pages in an array and marks a missing page with `true`, the
 * older one keys them by id and marks it with an empty string, and a page
 * can lack any optional part (description, Igala twin, page properties).
 */
export function readArticleResponse(
  host: WikipediaHost,
  json: unknown,
): ArticleAnswer {
  if (!isObject(json)) {
    return { kind: "failed", message: "Wikipedia sent an answer we could not read." };
  }
  if (isObject(json.error)) {
    return {
      kind: "failed",
      message: str(json.error.info) ?? "Wikipedia refused the request.",
    };
  }
  const query = isObject(json.query) ? json.query : null;
  const rawPages = query?.pages;
  const pages: unknown[] = Array.isArray(rawPages)
    ? rawPages
    : isObject(rawPages)
      ? Object.values(rawPages)
      : [];
  const page = pages.find(isObject);
  if (!page) return { kind: "missing" };
  if ("missing" in page || "invalid" in page) return { kind: "missing" };

  const title = str(page.title);
  const extract = str(page.extract);
  // A page with no text of its own (a redirect to a list of files, an empty
  // stub) has nothing to translate: the same answer as no page at all.
  if (!title || !extract || !extract.trim()) return { kind: "missing" };

  const url =
    str(page.canonicalurl) ??
    str(page.fullurl) ??
    `https://${host}/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;

  let igala: WikipediaArticle["igala"] = null;
  const links = Array.isArray(page.langlinks) ? page.langlinks : [];
  for (const link of links) {
    if (!isObject(link) || link.lang !== IGALA_WIKIPEDIA_CODE) continue;
    const linkTitle = str(link.title) ?? str(link["*"]);
    const linkUrl = str(link.url);
    if (linkTitle && linkUrl) igala = { title: linkTitle, url: linkUrl };
  }

  const props = isObject(page.pageprops) ? page.pageprops : null;
  return {
    kind: "found",
    article: {
      host,
      title,
      url,
      description: str(page.description),
      extract,
      igala,
      disambiguation: props !== null && "disambiguation" in props,
    },
  };
}

/** Read the answer to searchApiUrl: titles, best match first. */
export function readSearchResponse(json: unknown): string[] {
  if (!isObject(json) || !isObject(json.query)) return [];
  const hits = Array.isArray(json.query.search) ? json.query.search : [];
  const out: string[] = [];
  for (const hit of hits) {
    const title = isObject(hit) ? str(hit.title) : null;
    if (title && !out.includes(title)) out.push(title);
  }
  return out;
}

export type FetchJson = (url: string) => Promise<unknown>;

/** The browser's fetch, as lookupArticle wants it. */
export const fetchJson: FetchJson = async (url) => {
  // A plain GET with no headers of our own: nothing that would make the
  // browser ask Wikipedia for permission first.
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Wikipedia answered ${res.status}`);
  return res.json();
};

/**
 * Find the article. A title that does not exist is not a dead end: the
 * closest titles come back so the person can pick the one they meant.
 * A network failure is reported, never thrown, so the caller has one shape
 * to render.
 */
export async function lookupArticle(
  host: WikipediaHost,
  title: string,
  get: FetchJson = fetchJson,
): Promise<ArticleLookup> {
  let answer: ArticleAnswer;
  try {
    answer = readArticleResponse(host, await get(articleApiUrl(host, title)));
  } catch {
    return {
      kind: "failed",
      message:
        "Wikipedia could not be reached. Check the connection and try again, or choose Paste text.",
    };
  }
  if (answer.kind !== "missing") return answer;
  try {
    const suggestions = readSearchResponse(
      await get(searchApiUrl(host, title)),
    );
    return { kind: "missing", suggestions };
  } catch {
    return { kind: "missing", suggestions: [] };
  }
}
