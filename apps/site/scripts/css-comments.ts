/** Characters that end a token: with one beside a comment, taking the comment out joins nothing. */
const DELIMITER = /[\s{};:,()>+~[\]="']/;
const URL_OPENING = /^url\(/i;

function lineOf(css: string, index: number): number {
  return css.slice(0, index).split("\n").length;
}

function refuse(css: string, index: number, why: string): never {
  throw new Error(
    `The stylesheet cannot be shipped without its comments: ${why} (line ${String(lineOf(css, index))}).`,
  );
}

/** The end of the string that opens at `start`, or of the line when it is not closed there. */
function stringEnd(css: string, start: number): number {
  const quote = css[start];
  let index = start + 1;
  while (index < css.length && css[index] !== quote && css[index] !== "\n") {
    index += css[index] === "\\" ? 2 : 1;
  }
  return Math.min(index, css.length - 1);
}

/** The end of the comment that opens at `start`, or -1 when it is not closed. */
function commentEnd(css: string, start: number): number {
  const close = css.indexOf("*/", start + 2);
  return close === -1 ? -1 : close + 1;
}

/**
 * The stylesheet as the page ships it: comments are for whoever edits the source, and each one is
 * transferred, gzipped, to every visitor. It strips only what it can strip with certainty, and
 * throws, naming the line, for what it cannot: a `url(`, whose unquoted address is not a string; a
 * string or an escape beside a comment mark, which a browser may not read as one; a comment that
 * starts with `/*!`, which says it is to be kept; one that is not closed; and one between two
 * tokens, which taking it out would join. The lines left empty go with the comments.
 */
export function withoutComments(css: string): string {
  let kept = "";
  let index = 0;
  while (index < css.length) {
    const character = css[index] ?? "";
    if (character === '"' || character === "'") {
      const end = stringEnd(css, index);
      const text = css.slice(index, end + 1);
      if (text.includes("/*") || text.includes("*/"))
        refuse(css, index, "a string holds a comment mark");
      kept += text;
      index = end + 1;
    } else if (character === "\\" && css.startsWith("/*", index + 1)) {
      refuse(css, index, "an escape comes before a comment mark");
    } else if (URL_OPENING.test(css.slice(index, index + 4))) {
      refuse(css, index, "it holds a url(, whose address may hold what looks like a comment");
    } else if (css.startsWith("/*", index)) {
      if (css[index + 2] === "!")
        refuse(css, index, "a comment starting with an exclamation mark is to keep");
      const end = commentEnd(css, index);
      if (end === -1) refuse(css, index, "a comment is not closed");
      const before = kept.at(-1);
      const after = css[end + 1];
      const joined =
        before !== undefined &&
        after !== undefined &&
        !css.startsWith("/*", end + 1) &&
        !DELIMITER.test(before) &&
        !DELIMITER.test(after);
      if (joined) refuse(css, index, "taking a comment out between two tokens would join them");
      index = end + 1;
    } else {
      kept += character;
      index += 1;
    }
  }
  return kept.replace(/^[ \t]*\n/gm, "");
}

/**
 * What a scan of a stylesheet sees outside its strings, one character at a time, and each comment
 * it passes as one step with the character "/".
 */
function* scan(css: string): Generator<{ character: string; comment: boolean }> {
  let index = 0;
  while (index < css.length) {
    const character = css[index] ?? "";
    if (character === '"' || character === "'") {
      index = stringEnd(css, index) + 1;
    } else if (css.startsWith("/*", index)) {
      const end = commentEnd(css, index);
      index = end === -1 ? css.length : end + 1;
      yield { character: "/", comment: true };
    } else {
      yield { character, comment: false };
      index += 1;
    }
  }
}

/** The rules of a stylesheet, at any depth: each block that a selector or an at-rule opens. */
export function ruleCount(css: string): number {
  let count = 0;
  for (const { character, comment } of scan(css)) if (!comment && character === "{") count += 1;
  return count;
}

/** The comments a stylesheet has outside its strings. */
function commentsLeft(css: string): number {
  let count = 0;
  for (const { comment } of scan(css)) if (comment) count += 1;
  return count;
}

/** Throws if the stylesheet shipped holds a comment, or is not the source's rules, no more, no fewer. */
export function checkShipped(source: string, shipped: string): void {
  if (commentsLeft(shipped) > 0) throw new Error("The shipped stylesheet holds a comment.");
  const had = ruleCount(source);
  const has = ruleCount(shipped);
  if (has !== had) {
    throw new Error(
      `The shipped stylesheet has ${String(has)} rule${has === 1 ? "" : "s"}, the source ${String(had)}.`,
    );
  }
}
