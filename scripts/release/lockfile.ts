// A reader for pnpm-lock.yaml (lockfile version 9.0), and only for the YAML pnpm writes there: block
// mappings indented by two spaces, block sequences of scalars, one-line flow mappings and sequences,
// plain or quoted scalars, and comment lines (pnpm-workspace.yaml, also read with it, has them).
// Anything else is refused with its line, never guessed at, so an SBOM is never written from a
// lockfile this does not understand. It needs no YAML library.

export type LockfileValue = string | LockfileValue[] | LockfileMap;
export interface LockfileMap {
  [key: string]: LockfileValue;
}
export type Lockfile = LockfileMap;

const SUPPORTED_VERSION = "9.0";

/** A line the reader refuses; parseLockfile names the file it was reading. */
class RefusedLine extends Error {
  readonly lineNumber: number;
  readonly reason: string;

  constructor(lineNumber: number, reason: string) {
    super(reason);
    this.lineNumber = lineNumber;
    this.reason = reason;
  }
}

function fail(lineNumber: number, message: string): never {
  throw new RefusedLine(lineNumber, message);
}

function scalar(text: string, lineNumber: number): string {
  if (text.startsWith("'")) {
    if (!text.endsWith("'") || text.length < 2) fail(lineNumber, "an unterminated quoted scalar");
    return text.slice(1, -1).split("''").join("'");
  }
  if (text.startsWith('"')) {
    try {
      return JSON.parse(text) as string;
    } catch {
      fail(lineNumber, "a double-quoted scalar it cannot read");
    }
  }
  if (/^[&*!|>%@`]/.test(text)) fail(lineNumber, `unsupported YAML: ${text.slice(0, 20)}`);
  // YAML ends a plain value at a # after a space; read into the value it would be misread.
  if (text.startsWith("#") || /\s#/.test(text)) fail(lineNumber, "a comment after a value");
  return text;
}

/** Splits a flow collection's inside at its top-level commas, respecting quotes. */
function flowItems(inside: string, lineNumber: number): string[] {
  const items: string[] = [];
  let quote: string | undefined;
  let current = "";
  for (const character of inside) {
    if (quote !== undefined) {
      if (character === quote) quote = undefined;
    } else if (character === "'" || character === '"') {
      quote = character;
    } else if (character === "{" || character === "[") {
      fail(lineNumber, "a nested flow collection");
    } else if (character === ",") {
      items.push(current.trim());
      current = "";
      continue;
    }
    current += character;
  }
  if (quote !== undefined) fail(lineNumber, "an unterminated quoted scalar");
  if (current.trim() !== "") items.push(current.trim());
  return items;
}

/** The colon that ends a key: outside quotes, followed by a space or the end of the line. */
function keyEnd(text: string): number {
  let quote: string | undefined;
  for (let index = 0; index < text.length; index += 1) {
    const character = text.charAt(index);
    if (quote !== undefined) {
      if (character === quote) quote = undefined;
    } else if (character === "'" || character === '"') {
      quote = character;
    } else if (character === ":" && (index + 1 === text.length || text.charAt(index + 1) === " ")) {
      return index;
    }
  }
  return -1;
}

function value(text: string, lineNumber: number): LockfileValue {
  if (text.startsWith("{")) {
    if (!text.endsWith("}")) fail(lineNumber, "a flow mapping that does not end on its line");
    const map: LockfileMap = {};
    for (const item of flowItems(text.slice(1, -1), lineNumber)) {
      const end = keyEnd(item);
      if (end <= 0) fail(lineNumber, `a flow mapping entry with no key: ${item}`);
      map[scalar(item.slice(0, end).trim(), lineNumber)] = scalar(
        item.slice(end + 1).trim(),
        lineNumber,
      );
    }
    return map;
  }
  if (text.startsWith("[")) {
    if (!text.endsWith("]")) fail(lineNumber, "a flow sequence that does not end on its line");
    return flowItems(text.slice(1, -1), lineNumber).map((item) => scalar(item, lineNumber));
  }
  return scalar(text, lineNumber);
}

interface Line {
  readonly number: number;
  readonly indent: number;
  readonly text: string;
}

function lines(text: string): Line[] {
  return text.split("\n").flatMap((raw, index) => {
    const number = index + 1;
    if (raw.trim() === "" || raw.trimStart().startsWith("#")) return [];
    if (raw.includes("\t")) fail(number, "a tab");
    const indent = raw.length - raw.trimStart().length;
    return [{ number, indent, text: raw.trim() }];
  });
}

/** Reads the block at `indent` starting at `start`; returns it and the index after it. */
function block(all: readonly Line[], start: number, indent: number): [LockfileValue, number] {
  const first = all[start];
  if (first?.text.startsWith("- ") === true) {
    const items: LockfileValue[] = [];
    let index = start;
    for (let line = all[index]; line?.indent === indent; line = all[index]) {
      if (!line.text.startsWith("- ")) fail(line.number, "a mapping key among sequence items");
      items.push(scalar(line.text.slice(2).trim(), line.number));
      index += 1;
    }
    return [items, index];
  }
  const map: LockfileMap = {};
  let index = start;
  for (let line = all[index]; line !== undefined && line.indent >= indent; line = all[index]) {
    if (line.indent > indent) fail(line.number, "an indentation it did not open");
    const end = keyEnd(line.text);
    if (end <= 0) fail(line.number, "a line that is not a key");
    const key = scalar(line.text.slice(0, end), line.number);
    if (Object.hasOwn(map, key)) fail(line.number, `the key ${key} repeated`);
    const rest = line.text.slice(end + 1).trim();
    index += 1;
    if (rest !== "") {
      map[key] = value(rest, line.number);
      continue;
    }
    const next = all[index];
    if (next === undefined || next.indent <= indent) {
      map[key] = {};
      continue;
    }
    const [child, after] = block(all, index, next.indent);
    map[key] = child;
    index = after;
  }
  return [map, index];
}

/** Reads pnpm-lock.yaml, or pnpm-workspace.yaml, which `file` then names in what it refuses. */
export function parseLockfile(text: string, file = "pnpm-lock.yaml"): Lockfile {
  try {
    return parseDocument(text, file);
  } catch (error) {
    if (!(error instanceof RefusedLine)) throw error;
    throw new Error(`${file} line ${String(error.lineNumber)}: ${error.reason}`, { cause: error });
  }
}

function parseDocument(text: string, file: string): Lockfile {
  const all = lines(text);
  if (all.length === 0) return {};
  const [document, end] = block(all, 0, 0);
  const stray = all[end];
  if (stray !== undefined) fail(stray.number, "an indentation it did not open");
  if (Array.isArray(document) || typeof document === "string") {
    fail(1, "a document that is not a mapping");
  }
  const version = document.lockfileVersion;
  if (version !== undefined && version !== SUPPORTED_VERSION) {
    throw new Error(
      `${file} has lockfile version ${JSON.stringify(version)}; this reader is for ${SUPPORTED_VERSION}`,
    );
  }
  return document;
}
