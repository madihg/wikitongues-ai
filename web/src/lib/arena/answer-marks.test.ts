import { describe, it, expect } from "vitest";
import {
  BULLET,
  parseAnswerMarks,
  plainText,
  type AnswerSegment,
} from "./answer-marks";

/**
 * THE MARKS A MODEL WRITES AROUND ITS WORDS.
 *
 * Two promises, and the second matters more than the first:
 *   1. `**bold**`, `*italic*`, a `## title` and a list star are drawn.
 *   2. Nothing else changes. Every letter, apostrophe, dash and line break of
 *      the answer reaches the reader, in order.
 */

const plain = (text: string): AnswerSegment => ({
  text,
  strong: false,
  em: false,
});
const strong = (text: string): AnswerSegment => ({
  text,
  strong: true,
  em: false,
});
const em = (text: string): AnswerSegment => ({ text, strong: false, em: true });
const both = (text: string): AnswerSegment => ({
  text,
  strong: true,
  em: true,
});

/** True when every character of `inner` appears in `outer`, in order. */
function isSubsequence(inner: string, outer: string): boolean {
  let at = 0;
  for (const ch of inner) {
    at = outer.indexOf(ch, at);
    if (at === -1) return false;
    at += ch.length;
  }
  return true;
}

/** The characters of `outer` that `inner` (a subsequence of it) skips. */
function removedCharacters(inner: string, outer: string): string {
  const kept = [...inner];
  let next = 0;
  let removed = "";
  for (const ch of outer) {
    if (next < kept.length && ch === kept[next]) next += 1;
    else removed += ch;
  }
  return removed;
}

describe("what is drawn", () => {
  it("two stars on each side are bold", () => {
    expect(parseAnswerMarks("Say **Good morning** first")).toEqual([
      plain("Say "),
      strong("Good morning"),
      plain(" first"),
    ]);
  });

  it("one star on each side is italic", () => {
    expect(parseAnswerMarks("The word *hello* opens the day")).toEqual([
      plain("The word "),
      em("hello"),
      plain(" opens the day"),
    ]);
  });

  it("three stars on each side are both", () => {
    expect(parseAnswerMarks("***Never*** skip it")).toEqual([
      both("Never"),
      plain(" skip it"),
    ]);
  });

  it("several marks on one line each find their own partner", () => {
    expect(parseAnswerMarks("**one** and **two**, then *three*")).toEqual([
      strong("one"),
      plain(" and "),
      strong("two"),
      plain(", then "),
      em("three"),
    ]);
  });

  it("italic inside bold is both, and the bold carries on around it", () => {
    expect(parseAnswerMarks("**Morning (*before noon*):** greet")).toEqual([
      strong("Morning ("),
      both("before noon"),
      strong("):"),
      plain(" greet"),
    ]);
  });

  it("bold may sit against a quote, a bracket or a colon", () => {
    expect(plainText('**"Good morning"** (**formal**): **yes**.')).toBe(
      '"Good morning" (formal): yes.',
    );
  });

  it("bold may mark part of a word, a single star may not", () => {
    // A teacher bolds the syllable that matters. A single star inside a
    // word is far more often a multiplication sign.
    expect(parseAnswerMarks("un**believ**able")).toEqual([
      plain("un"),
      strong("believ"),
      plain("able"),
    ]);
    expect(parseAnswerMarks("un*believ*able")).toEqual([
      plain("un*believ*able"),
    ]);
  });

  it("a title line is bold, without its hashes", () => {
    expect(parseAnswerMarks("## How to greet")).toEqual([
      strong("How to greet"),
    ]);
    expect(parseAnswerMarks("### 1. In the morning")).toEqual([
      strong("1. In the morning"),
    ]);
  });

  it("marks inside a title are taken out too", () => {
    expect(parseAnswerMarks("# **Morning** greetings")).toEqual([
      strong("Morning greetings"),
    ]);
  });

  it("a star that opens a list line is a bullet", () => {
    expect(plainText("* first\n* second")).toBe(
      `${BULLET} first\n${BULLET} second`,
    );
  });

  it("a nested list keeps its indent, and wide gaps after the star close up", () => {
    expect(plainText("*   outer\n    *   inner")).toBe(
      `${BULLET} outer\n    ${BULLET} inner`,
    );
  });

  it("a list line may hold marks of its own", () => {
    expect(parseAnswerMarks("*   **Morning:** say it softly")).toEqual([
      plain(`${BULLET} `),
      strong("Morning:"),
      plain(" say it softly"),
    ]);
  });

  it("a whole answer keeps its shape, line by line", () => {
    const answer = [
      "## Greeting an elder",
      "",
      "Use **Good morning** before anything else.",
      "",
      "* *Kneel* or bow slightly",
      "- Wait for the reply",
      "1. Then ask after the family",
    ].join("\n");
    expect(plainText(answer)).toBe(
      [
        "Greeting an elder",
        "",
        "Use Good morning before anything else.",
        "",
        `${BULLET} Kneel or bow slightly`,
        "- Wait for the reply",
        "1. Then ask after the family",
      ].join("\n"),
    );
  });
});

describe("what is left exactly as the model sent it", () => {
  const untouched = [
    "Good morning. Did you sleep well?",
    // Tone marks, dotted vowels and the apostrophe of a contraction.
    "Ẹ nwu ọkuku",
    "Ma k'ọla wa",
    "Mà k'ọ́lá wà",
    "- first\n- second\n  - inner",
    "1. first\n2. second",
    "a `word` in backticks",
    "snake_case and __init__ and _one_",
    "> a quoted line",
    "#1 choice, and see #3 below",
    "####### seven hashes are not a title",
    "#",
    "## ",
    "a line\n\n\nwith blank lines   and   wide gaps  ",
    "\ttabbed\tin",
    "---",
    "- - -",
    "___",
    "50% + 50% = 100% & more <b>not html</b>",
  ];

  it.each(untouched)("%j", (text) => {
    expect(parseAnswerMarks(text)).toEqual([plain(text)]);
  });

  const starsThatAreContent = [
    // The linguist's star: a form that is not said.
    "*form is not said, and neither is *other",
    "2 * 3 * 4",
    "5*3*2",
    "2**10 is 1024",
    "*.txt and *.md",
    "Price* (*before tax)",
    "*abc*def",
    "** not bold **",
    "a ** b ** c",
    "****",
    "a **** b",
    "*",
    "**",
    "***",
    "* * *",
    "word* and word**",
    // A list star with nothing after it yet.
    "* ",
  ];

  it.each(starsThatAreContent)("a star that is content: %j", (text) => {
    expect(parseAnswerMarks(text)).toEqual([plain(text)]);
  });

  it("a mark never spans a line", () => {
    const text = "**one\ntwo** and *three\nfour*";
    expect(parseAnswerMarks(text)).toEqual([plain(text)]);
  });

  it("an empty answer is no segments at all", () => {
    expect(parseAnswerMarks("")).toEqual([]);
  });
});

/**
 * Markdown gives a writer three ways to say "this star is a star": a
 * backtick span, a fenced block, a backslash. A model that uses one of them
 * means it, so all three are printed whole.
 */
describe("a star the model marked as content", () => {
  const untouched = [
    "`*.ts` and `**kwargs`",
    "`a *b* c` and `d **e** f`",
    "``a `tick` and *stars*``",
    "\\*not italic\\* and \\*\\*not bold\\*\\*",
    "a \\* b \\* c",
    "```\n**not bold** in code\n* not a bullet\n## not a title\n```",
    "```text\n*x*\n```",
    "~~~\n*x* and **y**\n~~~",
    "   ```\n*x*\n   ```",
    // A block of code that never closes runs to the end of the answer.
    "```\n**x**\n*y*",
    // Four backticks are closed by four, not by three.
    "````\n*x*\n```\n*y*\n````",
    // A tilde fence is not closed by a backtick one.
    "~~~\n*x*\n```\n*y*",
  ];

  it.each(untouched)("%j", (text) => {
    expect(parseAnswerMarks(text)).toEqual([plain(text)]);
  });

  it("a span of code sits beside real marks without hiding them", () => {
    expect(parseAnswerMarks("`*.ts` is a glob, **this** is bold")).toEqual([
      plain("`*.ts` is a glob, "),
      strong("this"),
      plain(" is bold"),
    ]);
  });

  it("stars inside a span of code never close the bold around it", () => {
    expect(parseAnswerMarks("**run `a**b` now**")).toEqual([
      strong("run `a**b` now"),
    ]);
    expect(parseAnswerMarks("*see `x*` here*")).toEqual([em("see `x*` here")]);
  });

  it("a backtick with no partner hides nothing", () => {
    expect(parseAnswerMarks("a ` and **bold**")).toEqual([
      plain("a ` and "),
      strong("bold"),
    ]);
  });

  it("a backslashed backtick opens no span", () => {
    expect(parseAnswerMarks("\\`*x*\\`")).toEqual([
      plain("\\`"),
      em("x"),
      plain("\\`"),
    ]);
  });

  it("a backslash in front of a letter is only a backslash", () => {
    expect(parseAnswerMarks("C:\\dir and *x*")).toEqual([
      plain("C:\\dir and "),
      em("x"),
    ]);
  });

  it("three backticks in the middle of a line are a span, not a block", () => {
    expect(parseAnswerMarks("```*x*``` and *y*\n*z*")).toEqual([
      plain("```*x*``` and "),
      em("y"),
      plain("\n"),
      em("z"),
    ]);
  });

  it("marks are drawn again once the block of code has closed", () => {
    expect(parseAnswerMarks("```\n*x*\n```\n**bold**")).toEqual([
      plain("```\n*x*\n```\n"),
      strong("bold"),
    ]);
  });

  it("a fence with words after it does not close the block", () => {
    const text = "```\n*x*\n``` not the end\n*y*";
    expect(parseAnswerMarks(text)).toEqual([plain(text)]);
  });
});

describe("an answer whose lines end in a carriage return", () => {
  it("is drawn the same, and keeps every carriage return", () => {
    const text = "## Title\r\n* **one:** *a*\r\n---\r\nlast";
    expect(plainText(text)).toBe(
      `Title\r\n${BULLET} one: a\r\n---\r\nlast`,
    );
  });

  it("still prints a block of code whole", () => {
    const text = "```\r\n**x**\r\n```\r\n";
    expect(parseAnswerMarks(text)).toEqual([plain(text)]);
    expect(plainText(`${text}**y**`)).toBe(`${text}y`);
  });
});

describe("an answer that is still arriving", () => {
  it("shows an unfinished mark as it is, and draws it once its partner arrives", () => {
    const whole = "Say **Good morning** first";
    const seen = new Set<string>();
    for (let end = 1; end <= whole.length; end += 1) {
      const part = whole.slice(0, end);
      const shown = plainText(part);
      seen.add(shown);
      // Never a letter the model has not sent, never one out of order.
      expect(isSubsequence(shown, part)).toBe(true);
    }
    expect(seen.has("Say **Good mor")).toBe(true);
    expect(seen.has("Say Good morning")).toBe(true);
    expect(plainText(whole)).toBe("Say Good morning first");
  });

  it("holds a list star back until the item has a first letter", () => {
    expect(plainText("* ")).toBe("* ");
    expect(plainText("* f")).toBe(`${BULLET} f`);
  });

  it("holds it back while the item is nothing but stars so far", () => {
    // "* **Morning:** softly", as it arrives.
    expect(plainText("* *")).toBe("* *");
    expect(plainText("* **")).toBe("* **");
    expect(plainText("* **M")).toBe(`${BULLET} **M`);
    expect(plainText("* **Morning:**")).toBe(`${BULLET} Morning:`);
  });

  it("never redraws a line that is finished", () => {
    // What a reader has already read does not move while the rest arrives:
    // a line is drawn from its own characters and from whether a block of
    // code is open above it, and neither changes once the line has ended.
    const whole = [
      "## Title",
      "* **one:** *a*",
      "```",
      "**code**",
      "```",
      "plain `*.ts` and **bold**",
      "\\*kept\\* and ***both***",
    ].join("\n");
    const finished = (text: string) => {
      const lines: AnswerSegment[][] = [[]];
      for (const segment of parseAnswerMarks(text)) {
        const parts = segment.text.split("\n");
        parts.forEach((part, at) => {
          if (at > 0) lines.push([]);
          if (part === "") return;
          lines[lines.length - 1].push({ ...segment, text: part });
        });
      }
      return lines.slice(0, -1);
    };
    const final = finished(`${whole}\n`);
    for (let end = 1; end <= whole.length; end += 1) {
      const sofar = finished(whole.slice(0, end));
      expect(sofar).toEqual(final.slice(0, sofar.length));
    }
  });
});

describe("nothing but marks is ever taken out", () => {
  const samples = [
    "**Ẹ nwu ọkuku** is how *Ma k'ọla wa* begins",
    "## Title\n\n* **one:** a\n* **two:** b\n\n***end***",
    "*a* **b** ***c*** *d **e** f*",
    "**a *b* c** and *d **e** f*",
    "**bold *it***",
    "*a *b*",
    "**unfinished and *finished*",
    "text with a tab\tand **bold**\tafter",
  ];

  it.each(samples)("%j", (text) => {
    // The bullet and its one space are all this file may ADD. With them set
    // aside, what is shown is the answer with characters removed, none moved.
    const shown = plainText(text).split(`${BULLET} `).join("");
    expect(isSubsequence(shown, text)).toBe(true);
    // And every character removed is a star, a hash, or the gap after one.
    expect(removedCharacters(shown, text).replace(/[*# \t]/g, "")).toBe("");
  });

  it("the segments, joined, are exactly what plainText says", () => {
    for (const text of samples) {
      expect(
        parseAnswerMarks(text)
          .map((segment) => segment.text)
          .join(""),
      ).toBe(plainText(text));
    }
  });

  it("neighbouring segments never share a style (they are merged)", () => {
    for (const text of samples) {
      const segments = parseAnswerMarks(text);
      for (let i = 1; i < segments.length; i += 1) {
        const a = segments[i - 1];
        const b = segments[i];
        expect(a.strong === b.strong && a.em === b.em).toBe(false);
      }
      for (const segment of segments) expect(segment.text).not.toBe("");
    }
  });
});

describe("no answer hangs or breaks the page", () => {
  it("stays quick on a few thousand unmatched marks", () => {
    const line = "*a ".repeat(4000);
    const started = Date.now();
    expect(plainText(line)).toBe(line);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("stays quick on a few thousand backticks with no partner", () => {
    let line = "";
    for (let n = 1; n <= 150; n += 1) line += `${"`".repeat(n)} *a `;
    const started = Date.now();
    expect(plainText(line)).toBe(line);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("does not fall over when marks nest absurdly deep", () => {
    // *w **w *w **w ... x ... w** w* w** w*, five thousand levels down. A
    // mark never holds another of its own kind, so only the two outer ones
    // are drawn and the rest is left as it came.
    const depth = 5000;
    let open = "";
    let close = "";
    for (let level = 0; level < depth; level += 1) {
      const stars = level % 2 === 0 ? "*" : "**";
      open += `${stars}w `;
      close = ` w${stars}${close}`;
    }
    const text = `${open}x${close}`;
    const started = Date.now();
    const shown = plainText(text);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(shown.startsWith("w w *w **w *w ")).toBe(true);
    expect(isSubsequence(shown, text)).toBe(true);
    expect(removedCharacters(shown, text)).toBe("******");
  });

  it("marks nest three deep at most: one star, two, three", () => {
    expect(parseAnswerMarks("*a **b ***c*** b** a*")).toEqual([
      em("a "),
      both("b c b"),
      em(" a"),
    ]);
    // A mark inside one of its own kind is left as it came.
    expect(parseAnswerMarks("**a **b** c**")).toEqual([
      strong("a **b"),
      plain(" c**"),
    ]);
  });
});
