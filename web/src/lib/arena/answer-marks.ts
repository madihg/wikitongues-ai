/**
 * The few marks a model writes AROUND its words, so the chat can draw them
 * instead of printing them.
 *
 * WHY
 * ---
 * A model that answers in Markdown sends `**Good morning**` and means bold.
 * The chat column prints the answer as plain text, so a reader saw the two
 * asterisks on each side of the words. On the Chat tab that reader may be
 * seeing the model for the first time, and stray asterisks beside an Igala
 * sentence read as part of the Igala.
 *
 * WHAT IS DRAWN, AND NOTHING ELSE
 * -------------------------------
 *   **words**     bold
 *   *words*       italic
 *   ***words***   both
 *   ## A title    bold, without the hashes
 *   * an item     "• an item" (the star that opens a list line)
 *
 * Every other character is passed through exactly as the model sent it:
 * dashes, numbers, backticks, quotes, apostrophes, blank lines. A lone
 * asterisk is passed through too: linguists put one in front of a form that
 * is not said ("*goed"), and that star is content.
 *
 * So is a star the model itself marked as content, in any of the three ways
 * Markdown has for it: inside a `backtick span`, inside a block fenced by
 * three backticks, or behind a backslash. Those are printed whole, backticks
 * and backslash included.
 *
 * WHY NOT A MARKDOWN LIBRARY
 * --------------------------
 * A full renderer turns "1." into a list, a leading ">" into a quote, an
 * underscore pair into italics and a backtick into code. In an answer that is
 * mostly Igala, each of those is a way to change what the model wrote. This
 * file can only ever REMOVE an asterisk or a leading hash that had a partner,
 * or swap a list star for a bullet. `plainText` below is what is left, and
 * the tests hold it to the input.
 *
 * A mark never spans a line, and an unfinished one ("**Good mor", while the
 * answer is still arriving) is shown as it is until its partner arrives.
 */

export interface AnswerSegment {
  text: string;
  strong: boolean;
  em: boolean;
}

/** What a list star is drawn as. */
export const BULLET = "•";

/** A letter, a digit or a combining mark: what counts as inside a word. */
function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}\p{M}]/u.test(ch);
}

function isSpace(ch: string | undefined): boolean {
  return ch === undefined || /\s/.test(ch);
}

/** What a backslash can stand in front of: ASCII punctuation. */
function isEscapable(ch: string | undefined): boolean {
  return ch !== undefined && /[!-/:-@[-`{-~]/.test(ch);
}

function push(
  out: AnswerSegment[],
  text: string,
  strong: boolean,
  em: boolean,
): void {
  if (text === "") return;
  const last = out[out.length - 1];
  if (last && last.strong === strong && last.em === em) {
    last.text += text;
    return;
  }
  out.push({ text, strong, em });
}

/**
 * One piece of a line: words to pass through (`stars` is 0), or a run of
 * stars that may be half of a mark.
 *
 * THE RULES, which are the strict half of Markdown's: the opening run of
 * stars touches the word after it, the closing run touches the word before
 * it, and the two runs are the same length. A single star must also stand
 * OUTSIDE a word on both sides, so "5*3*2" and a starred form in the middle
 * of a sentence are left alone.
 */
interface Piece {
  text: string;
  stars: number;
  opens: boolean;
  closes: boolean;
}

/**
 * Where the next run of exactly `n` backticks starts, at or after `from`.
 * -1 when the line has none.
 */
function closingTicks(line: string, from: number, n: number): number {
  let k = from;
  while (k < line.length) {
    if (line[k] !== "`") {
      k += 1;
      continue;
    }
    let run = 1;
    while (line[k + run] === "`") run += 1;
    if (run === n) return k;
    k += run;
  }
  return -1;
}

/**
 * The line cut into words and runs of stars. A backtick span and a
 * backslashed character go into the words whole, so a star inside either is
 * never offered as a mark.
 */
function piecesOf(line: string): Piece[] {
  const out: Piece[] = [];
  let words = "";
  // Backtick runs of a length already known to have no partner further on:
  // not searched for again, so a line of lone backticks is read once.
  const unpaired = new Set<number>();
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "\\" && isEscapable(line[i + 1])) {
      words += line.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === "`") {
      let n = 1;
      while (line[i + n] === "`") n += 1;
      const end = unpaired.has(n) ? -1 : closingTicks(line, i + n, n);
      if (end === -1) {
        unpaired.add(n);
        words += line.slice(i, i + n);
        i += n;
      } else {
        words += line.slice(i, end + n);
        i = end + n;
      }
      continue;
    }
    if (ch !== "*") {
      words += ch;
      i += 1;
      continue;
    }
    let n = 1;
    while (line[i + n] === "*") n += 1;
    const before = line[i - 1];
    const after = line[i + n];
    if (words !== "") {
      out.push({ text: words, stars: 0, opens: false, closes: false });
      words = "";
    }
    out.push({
      text: line.slice(i, i + n),
      stars: n,
      opens: n <= 3 && !isSpace(after) && (n !== 1 || !isWordChar(before)),
      closes: n <= 3 && !isSpace(before) && (n !== 1 || !isWordChar(after)),
    });
    i += n;
  }
  if (words !== "") {
    out.push({ text: words, stars: 0, opens: false, closes: false });
  }
  return out;
}

/**
 * Draws the pieces from `from` up to `to`. An opening run of stars is paired
 * with the FIRST closing run of its length after it, and what lies between
 * the two is drawn in turn.
 *
 * That "first" is also what bounds the work. Between a run and its partner
 * there is, by definition, no closing run of that length, so a mark never
 * holds another of its own kind: marks nest three deep at most (one star,
 * two, three), however many stars an answer strings together.
 */
function draw(
  pieces: Piece[],
  from: number,
  to: number,
  strong: boolean,
  em: boolean,
  out: AnswerSegment[],
): void {
  // Once this stretch is known to hold no closing run of a length, it is not
  // searched again: a line of a thousand lone stars is read once.
  const none = [false, false, false];
  let i = from;
  while (i < to) {
    const piece = pieces[i];
    let close = -1;
    if (piece.opens && !none[piece.stars - 1]) {
      for (let k = i + 1; k < to; k += 1) {
        if (pieces[k].closes && pieces[k].stars === piece.stars) {
          close = k;
          break;
        }
      }
      if (close === -1) none[piece.stars - 1] = true;
    }
    if (close === -1) {
      push(out, piece.text, strong, em);
      i += 1;
      continue;
    }
    // One star is italic, two are bold, three are both.
    draw(
      pieces,
      i + 1,
      close,
      strong || piece.stars >= 2,
      em || piece.stars !== 2,
      out,
    );
    i = close + 1;
  }
}

function inline(
  line: string,
  strong: boolean,
  em: boolean,
  out: AnswerSegment[],
): void {
  const pieces = piecesOf(line);
  draw(pieces, 0, pieces.length, strong, em, out);
}

/** "---", "***" or "* * *": a rule between two parts. Left as it is. */
function isRule(line: string): boolean {
  const marks = line.replace(/\s+/g, "");
  if (marks.length < 3) return false;
  const mark = marks[0];
  if (mark !== "*" && mark !== "-" && mark !== "_") return false;
  for (const ch of marks) if (ch !== mark) return false;
  return true;
}

/** The words of a "## Title" line, or null when the line is not one. */
function headingWords(line: string): string | null {
  const hashes = /^ {0,3}#{1,6}[ \t]+(?=\S)/.exec(line);
  return hashes ? line.slice(hashes[0].length) : null;
}

/**
 * The three or more backticks (or tildes) of a line that opens or closes a
 * block of code, with whatever follows them on the line. Null on any other
 * line.
 */
function fenceOf(line: string): { mark: string; rest: string } | null {
  const fence = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
  if (!fence) return null;
  // "```text" opens a block. "```a``` and more" is a span on one line.
  if (fence[1][0] === "`" && fence[2].includes("`")) return null;
  return { mark: fence[1], rest: fence[2] };
}

/** The answer as runs of plain, bold and italic text, in order. */
export function parseAnswerMarks(text: string): AnswerSegment[] {
  const out: AnswerSegment[] = [];
  const lines = text.split("\n");
  // The fence that opened the block of code the lines are in, when they are
  // in one. Everything up to its closing fence is the model's, untouched.
  let block: string | null = null;
  lines.forEach((line, index) => {
    if (index > 0) push(out, "\n", false, false);
    const fence = fenceOf(line);
    if (block !== null) {
      push(out, line, false, false);
      const closes =
        fence !== null &&
        fence.mark[0] === block[0] &&
        fence.mark.length >= block.length &&
        fence.rest.trim() === "";
      if (closes) block = null;
      return;
    }
    if (fence !== null) {
      block = fence.mark;
      push(out, line, false, false);
      return;
    }
    if (isRule(line)) {
      push(out, line, false, false);
      return;
    }
    const title = headingWords(line);
    if (title !== null) {
      inline(title, true, false, out);
      return;
    }
    // A list line that opens with a star: the star is the bullet, and what
    // follows may hold marks of its own ("* **Morning:** ..."). The star
    // waits for the item's first character that is not itself a star, so
    // "* **" (an item still arriving) is not redrawn twice.
    const item = /^([ \t]*)\*[ \t]+(?=\S)/.exec(line);
    if (item && /[^\s*]/.test(line.slice(item[0].length))) {
      push(out, `${item[1]}${BULLET} `, false, false);
      inline(line.slice(item[0].length), false, false, out);
      return;
    }
    inline(line, false, false, out);
  });
  return out;
}

/** The answer with its marks taken out: what the reader's eye receives. */
export function plainText(text: string): string {
  return parseAnswerMarks(text)
    .map((segment) => segment.text)
    .join("");
}
