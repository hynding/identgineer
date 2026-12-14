import { createHash } from "node:crypto";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Stencil names each chunk of the client build (`p-<8 characters>.js`, or `.entry.js` for a lazily
 * loaded bundle) by its code before it is minified, so a name could be served with other bytes. A
 * browser keeps a chunk for a year (`immutable`), so each one is renamed here by a digest of the
 * bytes it is served with, after every chunk it names has been renamed: a name then stands for one
 * content alone, whatever made it.
 *
 * A chunk that names no chunk which names it back is named by the digest of its bytes. Chunks that
 * name each other (a cycle) cannot each hold the other's digest, so they are named together: each by
 * a digest of the group's bytes with their names of each other taken out, and its place in the
 * group. Each one's bytes are then its group's bytes and the names they give each other, which come
 * from those, so a name still stands for one content.
 */
export interface NamedBuild {
  /** Every file of the build under its final name, with its final content. */
  readonly files: ReadonlyMap<string, string>;
  /** Each chunk's old name and its new one. */
  readonly renames: ReadonlyMap<string, string>;
}

const CHUNK = /^(p-[A-Za-z0-9_-]{8})((?:\.entry)?\.js)$/;
/** A chunk's name where code names it, which is never part of a longer word. */
const REFERENCE = /(?<![A-Za-z0-9_-])p-[A-Za-z0-9_-]{8}(?![A-Za-z0-9_-])/g;

/** A file's content as text and the names of chunks in it, in order. */
type Piece = { readonly text: string } | { readonly chunk: string };

interface Chunk {
  readonly name: string;
  readonly stem: string;
  readonly suffix: string;
  readonly pieces: readonly Piece[];
  readonly names: ReadonlySet<string>;
}

/** Code units' order, which no locale changes. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function digest(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("base64url");
}

/** The content cut where it names a chunk of the build; any other look-alike stays text. */
function piecesOf(content: string, stems: ReadonlySet<string>): Piece[] {
  const pieces: Piece[] = [];
  let from = 0;
  for (const match of content.matchAll(REFERENCE)) {
    if (!stems.has(match[0])) continue;
    pieces.push({ text: content.slice(from, match.index) }, { chunk: match[0] });
    from = match.index + match[0].length;
  }
  pieces.push({ text: content.slice(from) });
  return pieces;
}

function joined(pieces: readonly Piece[], name: (stem: string) => string): string {
  return pieces.map((piece) => ("text" in piece ? piece.text : name(piece.chunk))).join("");
}

/** The chunks that name each other, each group after every group it names (Tarjan's order). */
function groups(chunks: ReadonlyMap<string, Chunk>): string[][] {
  const order: string[][] = [];
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const visit = (stem: string): void => {
    index.set(stem, index.size);
    low.set(stem, index.get(stem) ?? 0);
    stack.push(stem);
    onStack.add(stem);
    for (const next of [...(chunks.get(stem)?.names ?? [])].sort()) {
      if (!index.has(next)) {
        visit(next);
        low.set(stem, Math.min(low.get(stem) ?? 0, low.get(next) ?? 0));
      } else if (onStack.has(next)) {
        low.set(stem, Math.min(low.get(stem) ?? 0, index.get(next) ?? 0));
      }
    }
    if (low.get(stem) === index.get(stem)) {
      const group: string[] = [];
      for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
        onStack.delete(member);
        group.push(member);
        if (member === stem) break;
      }
      order.push(group);
    }
  };
  for (const stem of [...chunks.keys()].sort()) if (!index.has(stem)) visit(stem);
  return order;
}

function chunkOf(name: string, content: string, stems: ReadonlySet<string>): Chunk {
  const match = CHUNK.exec(name);
  if (match === null) {
    throw new Error(
      `build/${name} is not a chunk the build names (p-<8 characters>.js or .entry.js)`,
    );
  }
  const pieces = piecesOf(content, stems);
  const names = new Set(pieces.flatMap((piece) => ("chunk" in piece ? [piece.chunk] : [])));
  return { name, stem: match[1] ?? "", suffix: match[2] ?? "", pieces, names };
}

/** The new stems of one group, from the bytes of its chunks with their names of each other out. */
function groupStems(
  group: readonly Chunk[],
  renamed: ReadonlyMap<string, string>,
): Map<string, string> {
  const members = new Set(group.map((chunk) => chunk.stem));
  const only = group[0];
  if (group.length === 1 && only !== undefined && !only.names.has(only.stem)) {
    const bytes = joined(only.pieces, (stem) => renamed.get(stem) ?? stem);
    return new Map([[only.stem, `p-${digest(bytes).slice(0, 8)}`]]);
  }
  // A member's shape: its bytes with every name of the group as one mark. Ordered by shape, the
  // group is numbered the same however its chunks were named before.
  const shape = (chunk: Chunk): string =>
    JSON.stringify(
      chunk.pieces.map((piece) =>
        "text" in piece ? piece.text : members.has(piece.chunk) ? 0 : renamed.get(piece.chunk),
      ),
    );
  const ordered = [...group].sort((a, b) => compare(shape(a), shape(b)) || compare(a.stem, b.stem));
  const place = new Map(ordered.map((chunk, at) => [chunk.stem, at]));
  const groupDigest = digest(
    JSON.stringify(
      ordered.map((chunk) =>
        chunk.pieces.map((piece) =>
          "text" in piece
            ? piece.text
            : members.has(piece.chunk)
              ? place.get(piece.chunk)
              : renamed.get(piece.chunk),
        ),
      ),
    ),
  );
  return new Map(
    ordered.map((chunk, at) => [
      chunk.stem,
      `p-${digest(`${groupDigest}\n${String(at)}`).slice(0, 8)}`,
    ]),
  );
}

/** Refuses names that one file system could not keep apart: a host that ignores case. */
export function checkDistinctNames(names: readonly string[]): void {
  const seen = new Map<string, string>();
  for (const name of [...names].sort()) {
    const other = seen.get(name.toLowerCase());
    if (other !== undefined) {
      throw new Error(`${name} and ${other} would be one file on a host that ignores case`);
    }
    seen.set(name.toLowerCase(), name);
  }
}

/**
 * The build with each chunk named by its final bytes; the files in `fixed` (the entry, which the
 * pages load by name and which is never kept) keep their names, with the new names in them.
 */
export function namedByContent(
  build: ReadonlyMap<string, string>,
  fixed: ReadonlySet<string>,
): NamedBuild {
  const names = [...build.keys()].filter((name) => !fixed.has(name)).sort();
  const stemOf = new Map<string, string>();
  for (const name of names) {
    const stem = CHUNK.exec(name)?.[1];
    if (stem === undefined) continue;
    const other = stemOf.get(stem);
    if (other !== undefined) throw new Error(`${other} and ${name} have one name, ${stem}`);
    stemOf.set(stem, name);
  }
  const stems = new Set(stemOf.keys());
  const chunks = new Map(
    names.map((name) => {
      const chunk = chunkOf(name, build.get(name) ?? "", stems);
      return [chunk.stem, chunk];
    }),
  );
  const renamed = new Map<string, string>();
  for (const group of groups(chunks)) {
    const members = group.flatMap((stem) => {
      const chunk = chunks.get(stem);
      return chunk === undefined ? [] : [chunk];
    });
    for (const [stem, next] of groupStems(members, renamed)) renamed.set(stem, next);
  }
  const rename = (stem: string): string => renamed.get(stem) ?? stem;
  const files = new Map<string, string>();
  const renames = new Map<string, string>();
  for (const chunk of chunks.values()) {
    const name = `${rename(chunk.stem)}${chunk.suffix}`;
    renames.set(chunk.name, name);
    files.set(name, joined(chunk.pieces, rename));
  }
  for (const name of [...fixed].filter((file) => build.has(file)).sort()) {
    files.set(name, joined(piecesOf(build.get(name) ?? "", stems), rename));
  }
  checkDistinctNames([...files.keys()]);
  return { files, renames };
}

/** A file's bytes as text, refused when the text would not write them back. */
function textOf(folder: string, name: string): string {
  const bytes = readFileSync(join(folder, name));
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) {
    throw new Error(`build/${name} is not UTF-8 text, so it cannot be renamed in`);
  }
  return text;
}

/** Names the chunks of a built folder by their final bytes; `entry` keeps its name. */
export function nameBuildByContent(folder: string, entry: string): NamedBuild {
  const build = new Map(
    readdirSync(folder)
      .sort()
      .map((name) => [name, textOf(folder, name)]),
  );
  const named = namedByContent(build, new Set([entry]));
  for (const name of build.keys()) {
    if (!named.files.has(name)) rmSync(join(folder, name));
  }
  for (const [name, content] of named.files) writeFileSync(join(folder, name), content);
  return named;
}
