const COMMENT_OR_STRING = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\*[\s\S]*?\*\//g;

/**
 * The stylesheet as the page ships it: comments are for whoever edits the source, and each one is
 * transferred, gzipped, to every visitor. A string is kept whole so that a comment mark inside it
 * stays, and the lines left empty go with the comments.
 */
export function withoutComments(css: string): string {
  return css
    .replace(COMMENT_OR_STRING, (match) => (match.startsWith("/*") ? "" : match))
    .replace(/^[ \t]*\n/gm, "");
}
