/**
 * A stylesheet's rules without its comments and the blank lines they leave: the comments are for the
 * source, not for the visitor's bytes. A comment opener inside a string or an unquoted url() is
 * ambiguous to a stripper this small, so it fails the build instead of risking a damaged rule.
 */
export function withoutComments(css: string): string {
  let kept = "";
  let index = 0;
  while (index < css.length) {
    if (css.startsWith("/*", index)) {
      const end = css.indexOf("*/", index + 2);
      if (end === -1)
        throw new Error(`A comment starting on line ${lineOf(css, index)} never ends.`);
      index = end + 2;
      continue;
    }
    const end = literalEnd(css, index);
    kept += css.slice(index, end);
    index = end;
  }
  return kept.replace(/\n{2,}/g, "\n").trimStart();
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
