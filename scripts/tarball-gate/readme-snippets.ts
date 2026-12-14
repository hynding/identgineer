// The TypeScript blocks of a README, as files for the gate's consumer project to type-check against
// the tarballs, so that what a README shows a user to write cannot stop compiling unnoticed. A `vue`
// block is a single-file component, for the compiler of Vue to read.

const OPENING = /^```(tsx?|vue)\s*$/;

/** Maps a file name to the text of the ts, tsx or vue block it holds; other blocks are not code to compile. */
export function typedSnippets(prefix: string, markdown: string): Record<string, string> {
  const files: Record<string, string> = {};
  const lines = markdown.split("\n");
  let count = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const language = OPENING.exec(lines[index] ?? "")?.[1];
    if (language === undefined) continue;
    const end = lines.indexOf("```", index + 1);
    if (end === -1) {
      throw new Error(
        `${prefix}: the ${language} block at line ${String(index + 1)} is never closed`,
      );
    }
    count += 1;
    files[`${prefix}-snippet-${String(count)}.${language}`] =
      `${lines.slice(index + 1, end).join("\n")}\n`;
    index = end;
  }
  return files;
}
