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
 * group. The places come from the bytes and from who names whom alone (`canonicalOrder`), so the
 * same group is named the same whatever it was named before. Each one's bytes are then its group's
 * bytes and the names they give each other, which come from those, so a name still stands for one
 * content; two chunks of other bytes given one name, or names one host could not keep apart, are
 * refused.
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

/** A digest of text, in the characters a chunk's name is made of (base64url). */
export type Digest = (text: string) => string;

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("base64url");
}

/** Code units' order of texts, or the order of lists of numbers by their first difference. */
function compareKeys(a: string | readonly number[], b: string | readonly number[]): number {
  if (typeof a === "string" || typeof b === "string") return compare(String(a), String(b));
  for (let at = 0; at < Math.min(a.length, b.length); at += 1) {
    const difference = (a[at] ?? 0) - (b[at] ?? 0);
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

/** Each member's rank: the place of its key among the distinct keys. */
function ranked(
  group: readonly Chunk[],
  key: (chunk: Chunk) => string | readonly number[],
): Map<Chunk, number> {
  const keys = new Map(group.map((chunk) => [chunk, key(chunk)]));
  const distinct = [...keys.values()]
    .sort(compareKeys)
    .filter((value, at, sorted) => at === 0 || compareKeys(value, sorted[at - 1] ?? value) !== 0);
  return new Map(
    [...keys].map(([chunk, value]) => [
      chunk,
      distinct.findIndex((other) => compareKeys(other, value) === 0),
    ]),
  );
}

/**
 * The most orders of one group compared: a little over the 16,796 of ten chunks that each name all
 * the others, which take under a second; the count grows about fourfold with each chunk more, and
 * the time faster. Stencil makes no such group; for one larger, the build stops with the chunks'
 * names rather than take minutes or name them some other way.
 */
const MOST_ORDERS = 20_000;

/**
 * A group's members in an order that depends on their bytes and on whom they name alone, never on
 * how they were named before. Members are ranked by their bytes with every name of the group as one
 * mark, then again and again by their rank and the ranks of the members they name, in the order they
 * name them, until no rank splits. Where members are still tied, each of them is put first in turn
 * and the rest ranked again, and the order kept is the one whose group text is least. Two orders
 * with one text give each place the same bytes, so the names and bytes are the same either way.
 */
function canonicalOrder(
  group: readonly Chunk[],
  text: (order: readonly Chunk[]) => string,
): Chunk[] {
  const byStem = new Map(group.map((chunk) => [chunk.stem, chunk]));
  const named = (chunk: Chunk): Chunk[] =>
    chunk.pieces.flatMap((piece) => {
      const member = "chunk" in piece ? byStem.get(piece.chunk) : undefined;
      return member === undefined ? [] : [member];
    });
  const refined = (start: ReadonlyMap<Chunk, number>): Map<Chunk, number> => {
    let ranks = new Map(start);
    for (;;) {
      const current = ranks;
      const next = ranked(group, (chunk) =>
        [chunk, ...named(chunk)].map((member) => current.get(member) ?? 0),
      );
      if (new Set(next.values()).size === new Set(current.values()).size) return next;
      ranks = next;
    }
  };
  function* orders(start: ReadonlyMap<Chunk, number>): Generator<Chunk[]> {
    const ranks = refined(start);
    const rankOf = (chunk: Chunk): number => ranks.get(chunk) ?? 0;
    const tied = [...new Set(ranks.values())]
      .sort((a, b) => a - b)
      .map((rank) => group.filter((chunk) => rankOf(chunk) === rank))
      .find((members) => members.length > 1);
    if (tied === undefined) {
      yield [...group].sort((a, b) => rankOf(a) - rankOf(b));
      return;
    }
    for (const first of tied) {
      yield* orders(
        new Map(
          group.map((chunk) => [
            chunk,
            rankOf(chunk) * 2 + (tied.includes(chunk) && chunk !== first ? 1 : 0),
          ]),
        ),
      );
    }
  }
  const shape = (chunk: Chunk): string =>
    JSON.stringify(
      chunk.pieces.map((piece) =>
        "text" in piece ? piece.text : byStem.has(piece.chunk) ? 0 : piece.chunk,
      ),
    );
  let least: { readonly order: Chunk[]; readonly text: string } | undefined;
  let tried = 0;
  for (const order of orders(ranked(group, shape))) {
    tried += 1;
    if (tried > MOST_ORDERS) {
      throw new Error(
        `Chunks ${group
          .map((chunk) => chunk.stem)
          .sort()
          .join(
            ", ",
          )} name each other too evenly to be put in one order: more than ${String(MOST_ORDERS)} orders would have to be compared`,
      );
    }
    const candidate = text(order);
    if (least === undefined || compare(candidate, least.text) < 0) {
      least = { order, text: candidate };
    }
  }
  return least?.order ?? [];
}

/** The new stems of one group, from the bytes of its chunks with their names of each other out. */
function groupStems(
  group: readonly Chunk[],
  renamed: ReadonlyMap<string, string>,
  digest: Digest,
): Map<string, string> {
  const members = new Set(group.map((chunk) => chunk.stem));
  // Each member with the names of chunks outside the group already new, as the text they are.
  const local = group.map((chunk) => ({
    ...chunk,
    pieces: chunk.pieces.map((piece) =>
      "chunk" in piece && !members.has(piece.chunk)
        ? { text: renamed.get(piece.chunk) ?? piece.chunk }
        : piece,
    ),
  }));
  const only = local[0];
  if (local.length === 1 && only !== undefined && !only.names.has(only.stem)) {
    return new Map([[only.stem, `p-${digest(joined(only.pieces, (stem) => stem)).slice(0, 8)}`]]);
  }
  // The group's bytes with each name of the group as the place of the member it names.
  const text = (order: readonly Chunk[]): string => {
    const place = new Map(order.map((chunk, at) => [chunk.stem, at]));
    return JSON.stringify(
      order.map((chunk) =>
        chunk.pieces.map((piece) => ("text" in piece ? piece.text : place.get(piece.chunk))),
      ),
    );
  };
  const ordered = canonicalOrder(local, text);
  const groupDigest = digest(text(ordered));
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
  digest: Digest = sha256,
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
    for (const [stem, next] of groupStems(members, renamed, digest)) renamed.set(stem, next);
  }
  const rename = (stem: string): string => renamed.get(stem) ?? stem;
  const files = new Map<string, string>();
  const renames = new Map<string, string>();
  // A new stem is one file's: a chunk and a bundle of one stem could not be told apart by an id.
  const stemFrom = new Map<string, string>();
  for (const chunk of chunks.values()) {
    const name = `${rename(chunk.stem)}${chunk.suffix}`;
    const content = joined(chunk.pieces, rename);
    const other = stemFrom.get(rename(chunk.stem));
    if (other !== undefined && (renames.get(other) !== name || files.get(name) !== content)) {
      throw new Error(
        `${other} and ${chunk.name} would both be named ${rename(chunk.stem)}, with other bytes`,
      );
    }
    stemFrom.set(rename(chunk.stem), chunk.name);
    renames.set(chunk.name, name);
    files.set(name, content);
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
