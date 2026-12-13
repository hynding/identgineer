/**
 * A value's pieces, each ending where a line may end: after `(`, `,` and `/`, and after a hyphen
 * that joins two words, so that a long value such as a gradient or a font stack breaks at its own
 * punctuation before it breaks inside a word. The pieces joined are the value. A minus sign stays
 * with its number.
 */
export function withBreaks(value: string): string[] {
  const pieces: string[] = [];
  let start = 0;
  for (let at = 0; at < value.length - 1; at += 1) {
    const here = value.charAt(at);
    const joinsWords = here === "-" && /[a-z0-9]/i.test(value.charAt(at - 1));
    if (here === "(" || here === "," || here === "/" || joinsWords) {
      pieces.push(value.slice(start, at + 1));
      start = at + 1;
    }
  }
  if (start < value.length) pieces.push(value.slice(start));
  return pieces;
}
