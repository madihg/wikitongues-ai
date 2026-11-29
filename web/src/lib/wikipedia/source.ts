/**
 * What a person put in the Wikipedia box: a link to an article, or just its
 * title. Pure: no network, so every shape a link can take is a one-line test.
 *
 * Only English Wikipedia (and Simple English) is read. The dictionary our
 * system looks words up in is keyed by English, so an article in another
 * language would be translated with no help from it, which is not the tool
 * this page promises.
 */

export type WikipediaHost = "en.wikipedia.org" | "simple.wikipedia.org";

export type WikipediaSource =
  | { ok: true; host: WikipediaHost; title: string }
  | { ok: false; message: string };

/** A MediaWiki title is at most 255 bytes; this is the same rule in characters. */
const MAX_TITLE_CHARS = 255;

/** Past this, what was typed in the link box is a passage, not a title. */
const LOOKS_LIKE_TEXT_CHARS = 200;

/** Pages that are not articles: nothing in them is prose to translate. */
const NON_ARTICLE =
  /^(special|file|image|media|category|talk|user|user talk|template|help|portal|draft|wikipedia|wp|module|mediawiki|book|timedtext)\s*:/i;

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const BARE_WIKIPEDIA_HOST = /^(www\.)?([a-z0-9-]+\.)*wikipedia\.org\b/i;

function cleanTitle(raw: string): string {
  return raw.replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    // A stray % that is not an escape: the text as typed is the best reading.
    return value;
  }
}

function fromUrl(raw: string): WikipediaSource {
  let url: URL;
  try {
    url = new URL(SCHEME.test(raw) ? raw : `https://${raw}`);
  } catch {
    return {
      ok: false,
      message:
        "That link could not be read. Copy it again from the address bar of the article.",
    };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, message: "That is not a Wikipedia link." };
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "wikipedia.org") {
    return {
      ok: false,
      message:
        "That is the front page of Wikipedia. Open an article and paste its link.",
    };
  }
  // en.wikipedia.org and the phone address en.m.wikipedia.org are the same site.
  const m = /^([a-z0-9-]+)(?:\.m)?\.wikipedia\.org$/.exec(host);
  if (!m) {
    return {
      ok: false,
      message:
        "That is not a Wikipedia link. Paste a link that starts with en.wikipedia.org, or type the title of the article.",
    };
  }
  const lang = m[1];
  if (lang !== "en" && lang !== "simple") {
    return {
      ok: false,
      message:
        "This page reads English Wikipedia. Open the English version of the article and paste that link.",
    };
  }

  let title = "";
  if (url.pathname.startsWith("/wiki/")) {
    title = safeDecode(url.pathname.slice("/wiki/".length));
  } else if (url.searchParams.get("title")) {
    // The long form: /w/index.php?title=Lagos&oldid=...
    title = url.searchParams.get("title") ?? "";
  }
  title = cleanTitle(title);
  if (!title) {
    return {
      ok: false,
      message:
        "That link does not point at an article. Open the article and paste its link.",
    };
  }
  if (NON_ARTICLE.test(title)) {
    return {
      ok: false,
      message:
        "That page is not an article. Open an article and paste its link.",
    };
  }
  return {
    ok: true,
    host: lang === "simple" ? "simple.wikipedia.org" : "en.wikipedia.org",
    title: title.slice(0, MAX_TITLE_CHARS),
  };
}

/**
 * Read the box. A link gives the site and the title; anything else is taken
 * as a title on English Wikipedia (the lookup follows redirects, and offers
 * the closest articles when the title does not exist).
 */
export function parseWikipediaSource(input: string): WikipediaSource {
  const raw = input.trim();
  if (!raw) {
    return {
      ok: false,
      message: "Paste a Wikipedia link, or type the title of an article.",
    };
  }
  if (SCHEME.test(raw) || BARE_WIKIPEDIA_HOST.test(raw)) {
    // A link never has a space in it; what follows one was pasted with it.
    return fromUrl(raw.split(/\s+/)[0]);
  }
  if (raw.length > LOOKS_LIKE_TEXT_CHARS || /\n/.test(raw)) {
    return {
      ok: false,
      message:
        "That looks like the text of an article, not a link. Choose Paste text and put it there.",
    };
  }
  const title = cleanTitle(raw);
  if (NON_ARTICLE.test(title)) {
    return {
      ok: false,
      message: "That page is not an article. Type the title of an article.",
    };
  }
  return { ok: true, host: "en.wikipedia.org", title };
}

/** The interwiki prefix of a site, as Wikipedia writes links between its languages. */
export function interwikiPrefix(host: WikipediaHost): string {
  return host === "simple.wikipedia.org" ? "simple" : "en";
}
