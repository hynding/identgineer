/**
 * A stylesheet's rules without its comments and the blank lines they leave: the comments are for the
 * source, not for the visitor's bytes. A comment opener inside a string or an unquoted url() is
 * ambiguous to a stripper this small, so it fails the build instead of risking a damaged rule.
 */
export function withoutComments(css: string): string {
  refuseCarriageReturn(css);
  let kept = "";
  let index = 0;
  while (index < css.length) {
    if (css.startsWith("/*", index)) {
      const end = commentEnd(css, index);
      refuseJoin(css, index, end, kept);
      index = end;
      continue;
    }
    if (css.charAt(index) === "\\") {
      throw new Error(
        `On line ${lineOf(css, index)}, a backslash outside a string may escape what follows; write it another way.`,
      );
    }
    const end = literalEnd(css, index);
    kept += css.slice(index, end);
    index = end;
  }
  return tidy(kept);
}

/** The index after the comment at `start`, and after any comment that follows it at once. */
function commentEnd(css: string, start: number): number {
  let end = start;
  while (css.startsWith("/*", end)) {
    const close = css.indexOf("*/", end + 2);
    if (close === -1) throw new Error(`A comment starting on line ${lineOf(css, end)} never ends.`);
    end = close + 2;
  }
  return end;
}

/** CSS's whitespace: JavaScript's `\s` also takes no-break and ideographic spaces, which CSS reads as name characters. */
const CSS_SPACE = "[ \\t\\n\\r\\f]";

/**
 * The text with the lines a comment left holding only spaces emptied, its runs of blank lines made
 * one line break and the whitespace of CSS cut from its start.
 */
function tidy(text: string): string {
  return text
    .replace(/\n[ \t\f]+(?=\n)/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .replace(new RegExp(`^${CSS_SPACE}+`), "");
}

const BOUNDARY_BEFORE = new RegExp(`^(?:${CSS_SPACE}|[{};])$`);
const BOUNDARY_AFTER = new RegExp(`^(?:${CSS_SPACE}|[}])$`);

/** Removing a comment between two tokens would join them (`1px/**\/2px`), so only one at a boundary goes. */
function refuseJoin(css: string, start: number, end: number, kept: string): void {
  const before = kept.at(-1);
  const after = css.charAt(end);
  const safe =
    before === undefined ||
    BOUNDARY_BEFORE.test(before) ||
    after === "" ||
    BOUNDARY_AFTER.test(after);
  if (!safe) {
    throw new Error(
      `On line ${lineOf(css, start)}, a comment stands between two tokens that would join once it is removed; put a space beside it.`,
    );
  }
}

/** The index after the string or url() starting at `start`, or after its one character when it starts neither. */
function literalEnd(css: string, start: number): number {
  const first = css.charAt(start);
  if (first === '"' || first === "'") return endOfString(css, start, first);
  if (/^url\(\s*[^\s"')]/i.test(css.slice(start, start + 64))) return endOfUrl(css, start);
  return start + 1;
}

function endOfString(css: string, start: number, quote: string): number {
  for (let index = start + 1; index < css.length; index += 1) {
    if (css.charAt(index) === "\\") index += 1;
    else if (css.charAt(index) === quote) return rejectOpener(css, start, index + 1, "string");
  }
  throw new Error(`A string starting on line ${lineOf(css, start)} never ends.`);
}

function endOfUrl(css: string, start: number): number {
  const close = css.indexOf(")", start);
  if (close === -1) throw new Error(`A url() starting on line ${lineOf(css, start)} never ends.`);
  return rejectOpener(css, start, close + 1, "url()");
}

function rejectOpener(css: string, start: number, end: number, what: string): number {
  const opener = css.slice(start, end).indexOf("/*");
  if (opener !== -1) {
    throw new Error(
      `On line ${lineOf(css, start + opener)}, a comment opener inside a ${what} cannot be told from a comment; write it another way.`,
    );
  }
  return end;
}

function lineOf(css: string, index: number): string {
  return String(css.slice(0, index).split("\n").length);
}

/** A bare carriage return would stay behind where a line ends in a comment, so a Windows source fails the build. */
function refuseCarriageReturn(css: string): void {
  const index = css.indexOf("\r");
  if (index !== -1) {
    throw new Error(
      `On line ${lineOf(css, index)}, a carriage return: save the stylesheet with line feeds only.`,
    );
  }
}

/** What a scan of a stylesheet sees outside its strings: each comment as one step, every other character as itself. */
function* scan(css: string): Generator<{ character: string; comment: boolean }> {
  let index = 0;
  while (index < css.length) {
    const character = css.charAt(index);
    if (character === '"' || character === "'") {
      let end = index + 1;
      while (end < css.length && css.charAt(end) !== character)
        end += css.charAt(end) === "\\" ? 2 : 1;
      yield { character: css.slice(index, end + 1), comment: false };
      index = end + 1;
    } else if (css.startsWith("/*", index)) {
      const close = css.indexOf("*/", index + 2);
      index = close === -1 ? css.length : close + 2;
      yield { character: "", comment: true };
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

function commentsLeft(css: string): number {
  let count = 0;
  for (const { comment } of scan(css)) if (comment) count += 1;
  return count;
}

/** The source with each comment cut out and nothing else changed but the blank lines they leave. */
function plainRemoval(source: string): string {
  let text = "";
  for (const { character } of scan(source)) text += character;
  return tidy(text);
}

/** Throws if the stylesheet shipped holds a comment, or is not the source's text with the comments cut out. */
export function checkShipped(source: string, shipped: string): void {
  if (commentsLeft(shipped) > 0) throw new Error("The shipped stylesheet holds a comment.");
  const had = ruleCount(source);
  const has = ruleCount(shipped);
  if (has !== had) {
    throw new Error(
      `The shipped stylesheet has ${String(has)} rule${has === 1 ? "" : "s"}, the source ${String(had)}.`,
    );
  }
  if (shipped !== plainRemoval(source)) {
    throw new Error("The shipped stylesheet differs from the source as the stripper leaves it.");
  }
}
