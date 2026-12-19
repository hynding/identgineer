import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Stencil's client build puts the app's global scripts in a chunk of their own, which its entry
 * imports and awaits before it defines a component. The site has no global script, so the chunk is
 * a function that does nothing (`const o=()=>{};export{o as g}`), yet every page fetched it, about
 * 560 bytes with the site's headers, and named it in its import map. The entry declares that
 * function itself instead and the chunk goes. Where any file names an empty chunk other than by the
 * entry's one import of it, the build is refused, so that a Stencil that loads it another way fails
 * here rather than ship an entry that imports a file that is gone.
 */

const IDENTIFIER = "[A-Za-z_$][\\w$]*";
const EMPTY = new RegExp(
  `^const (${IDENTIFIER})=\\(\\)=>\\{\\};export\\{\\1 as (${IDENTIFIER})\\};?\\n?$`,
);

/** Whether a chunk's whole content is one exported function that does nothing. */
export function isEmptyChunk(content: string): boolean {
  return EMPTY.test(content);
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Where code names the chunk `name` (`p-<8 characters>.js`), never part of a longer word. */
function referenceTo(name: string): RegExp {
  const stem = name.replace(/\.js$/, "");
  return new RegExp(`(?<![A-Za-z0-9_-])${escaped(stem)}(?![A-Za-z0-9_-])`);
}

/** A build's files without its empty chunks, the entry declaring each function it imported. */
export function withoutEmptyChunks(
  build: ReadonlyMap<string, string>,
  entry: string,
): Map<string, string> {
  const files = new Map(build);
  for (const [name, content] of build) {
    const exported = EMPTY.exec(content)?.[2];
    if (name === entry || exported === undefined) continue;
    files.delete(name);
    const entryContent = files.get(entry) ?? "";
    const importing = new RegExp(
      `import\\{${escaped(exported)}(?: as (${IDENTIFIER}))?\\}from"\\./${escaped(name)}";`,
    );
    const local = importing.exec(entryContent);
    if (local) {
      const declared = `const ${local[1] ?? exported}=()=>{};`;
      files.set(
        entry,
        entryContent.replace(importing, () => declared),
      );
    }
    const reference = referenceTo(name);
    for (const [file, text] of files) {
      if (reference.test(text)) throw new Error(`build/${file} names ${name}, which is empty`);
    }
  }
  return files;
}

/** Takes the empty chunks out of a built folder, whose entry is `entry`. */
export function removeEmptyChunks(folder: string, entry: string): void {
  const build = new Map(
    readdirSync(folder)
      .filter((name) => name.endsWith(".js"))
      .sort()
      .map((name) => [name, readFileSync(join(folder, name), "utf8")]),
  );
  const kept = withoutEmptyChunks(build, entry);
  for (const name of build.keys()) {
    if (!kept.has(name)) rmSync(join(folder, name));
  }
  for (const [name, content] of kept) {
    if (content !== build.get(name)) writeFileSync(join(folder, name), content);
  }
}
