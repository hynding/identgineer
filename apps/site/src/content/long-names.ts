// Where long names in prose may wrap, shared by the pages that draw such text.

/**
 * A name shorter than this fits a line of the narrowest column whole (sixteen characters of code
 * in a note at 320px), so it is never broken; a longer one may need to be.
 */
export const LONG_NAME = 17;

/**
 * Where a long name may wrap: after a `_`, `/`, `.`, `=` or `-` that follows a letter or a digit,
 * or after `://`, and comes before another part (so not after a leading `?`, `/` or `--`), and
 * inside camelCase. A type may wrap too, after a `<`, a `,`, a `|` or a `=>`, and before the first
 * of the `>` that close a generic, never inside an identifier or between the two marks of an arrow.
 */
const NAME_PARTS = new RegExp(
  [
    String.raw`(?<=[\p{L}\p{N}][_/.=-]|:\/\/)(?=[\p{L}\p{N}@])`,
    String.raw`(?<=\p{Ll})(?=\p{Lu})`,
    String.raw`(?<=[<,|]|=>)(?=[^\s>=])`,
    String.raw`(?<=[^\s>=-])(?=>)`,
  ].join("|"),
  "u",
);

/**
 * The text cut where a long name in it may wrap (between its parts, such as an environment
 * variable's words, a file's path or a function's), so a page puts a chance to wrap between each
 * piece and the name breaks there on a narrow screen, never inside a word. A short name is left
 * whole: it wraps as a word does. Joined, the pieces are the text.
 */
export function wrapParts(text: string): string[] {
  const parts: string[] = [];
  let current = "";
  for (const word of text.split(/(\s+)/)) {
    const [first = "", ...rest] = word.length < LONG_NAME ? [word] : word.split(NAME_PARTS);
    current += first;
    for (const piece of rest) {
      parts.push(current);
      current = piece;
    }
  }
  return [...parts, current];
}
