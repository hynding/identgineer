import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkDistinctNames, nameBuildByContent, namedByContent } from "./content-names";

const ENTRY = "site.esm.js";

/** The name a chunk that names no chunk of its own group takes: a digest of its bytes. */
function digestName(content: string, suffix: ".js" | ".entry.js" = ".js"): string {
  const digest = createHash("sha256").update(content, "utf8").digest("base64url");
  return `p-${digest.slice(0, 8)}${suffix}`;
}

function stem(name: string): string {
  return name.replace(/(?:\.entry)?\.js$/, "");
}

/**
 * A build shaped like Stencil's: an entry with a fixed name that names lazily loaded bundles by id
 * and imports a chunk, a chain of imports, two chunks that import each other, and one alone.
 */
const BUILD: ReadonlyMap<string, string> = new Map([
  [
    ENTRY,
    'import{a}from"./p-AAAAAAAA.js";a([["p-11111111",["x-c"]],["p-DDDDDDDD",["x-d"]]]);import(`./${l}.entry.js`);',
  ],
  ["p-AAAAAAAA.js", "export const a=()=>1;"],
  [
    "p-BBBBBBBB.js",
    'import{a}from"./p-AAAAAAAA.js";export const b=()=>a()+"tap-highlight p-12345678";',
  ],
  [
    "p-11111111.entry.js",
    'import{b}from"./p-BBBBBBBB.js";import{b as c}from"./p-BBBBBBBB.js";b(c);',
  ],
  ["p-DDDDDDDD.entry.js", "export const d=1;"],
  ["p-EEEEEEEE.js", 'import{a}from"./p-AAAAAAAA.js";export const e=()=>import("./p-FFFFFFFF.js");'],
  ["p-FFFFFFFF.js", 'import{e}from"./p-EEEEEEEE.js";export const f=e+"p-12345678";'],
]);

function withChange(name: string, content: string): Map<string, string> {
  return new Map([...BUILD, [name, content]]);
}

/** Where each of the build's chunks went: its old name to its new one. */
function renames(build: ReadonlyMap<string, string>): ReadonlyMap<string, string> {
  const named = namedByContent(build, new Set([ENTRY]));
  return named.renames;
}

describe("naming the client build's chunks by their final bytes", () => {
  it("names a chunk that names no other by a digest of its bytes, and keeps a lazily loaded bundle's ending", () => {
    const { renames: renamed, files } = namedByContent(BUILD, new Set([ENTRY]));
    const a = digestName("export const a=()=>1;");
    const d = digestName("export const d=1;", ".entry.js");
    expect(renamed.get("p-AAAAAAAA.js")).toBe(a);
    expect(renamed.get("p-DDDDDDDD.entry.js")).toBe(d);
    expect(files.get(a)).toBe("export const a=()=>1;");
    expect(files.get(d)).toBe("export const d=1;");
  });

  it("names a chunk that imports others by a digest of its bytes once every import is renamed, every occurrence of it", () => {
    const { renames: renamed, files } = namedByContent(BUILD, new Set([ENTRY]));
    const a = digestName("export const a=()=>1;");
    const bContent = `import{a}from"./${a}";export const b=()=>a()+"tap-highlight p-12345678";`;
    const b = digestName(bContent);
    const cContent = `import{b}from"./${b}";import{b as c}from"./${b}";b(c);`;
    const c = digestName(cContent, ".entry.js");
    expect(renamed.get("p-BBBBBBBB.js")).toBe(b);
    expect(renamed.get("p-11111111.entry.js")).toBe(c);
    expect(files.get(b)).toBe(bContent);
    expect(files.get(c)).toBe(cContent);
  });

  it("keeps the entry's name and names each chunk in it by its new name, as an import and as a bundle's id", () => {
    const { renames: renamed, files } = namedByContent(BUILD, new Set([ENTRY]));
    const a = renamed.get("p-AAAAAAAA.js") ?? "";
    const c = stem(renamed.get("p-11111111.entry.js") ?? "");
    const d = stem(renamed.get("p-DDDDDDDD.entry.js") ?? "");
    expect(files.get(ENTRY)).toBe(
      `import{a}from"./${a}";a([["${c}",["x-c"]],["${d}",["x-d"]]]);import(\`./\${l}.entry.js\`);`,
    );
    expect(renamed.has(ENTRY)).toBe(false);
  });

  it("names two chunks that import each other together, each naming the other by its new name", () => {
    const { renames: renamed, files } = namedByContent(BUILD, new Set([ENTRY]));
    const a = renamed.get("p-AAAAAAAA.js") ?? "";
    const e = renamed.get("p-EEEEEEEE.js") ?? "";
    const f = renamed.get("p-FFFFFFFF.js") ?? "";
    expect(e).toMatch(/^p-[A-Za-z0-9_-]{8}\.js$/);
    expect(f).toMatch(/^p-[A-Za-z0-9_-]{8}\.js$/);
    expect(e).not.toBe(f);
    expect(files.get(e)).toBe(`import{a}from"./${a}";export const e=()=>import("./${f}");`);
    expect(files.get(f)).toBe(`import{e}from"./${e}";export const f=e+"p-12345678";`);
  });

  it("writes every file once, under its new name, and names no old one anywhere", () => {
    const { renames: renamed, files } = namedByContent(BUILD, new Set([ENTRY]));
    expect([...files.keys()].sort()).toEqual([ENTRY, ...renamed.values()].sort());
    expect([...renamed.keys()].sort()).toEqual([...BUILD.keys()].filter((n) => n !== ENTRY).sort());
    for (const content of files.values()) {
      for (const old of renamed.keys()) expect(content).not.toContain(stem(old));
    }
  });

  it("names the same build the same, in whatever order its files are read", () => {
    const first = namedByContent(BUILD, new Set([ENTRY]));
    const reversed = namedByContent(new Map([...BUILD].reverse()), new Set([ENTRY]));
    expect([...reversed.files].sort()).toEqual([...first.files].sort());
    expect([...reversed.renames].sort()).toEqual([...first.renames].sort());
  });

  it("leaves a build already named by content as it is", () => {
    const { files } = namedByContent(BUILD, new Set([ENTRY]));
    const again = namedByContent(files, new Set([ENTRY]));
    expect([...again.files].sort()).toEqual([...files].sort());
    expect([...again.renames].every(([from, to]) => from === to)).toBe(true);
  });

  it.each([
    [
      "a chunk that others import",
      "p-AAAAAAAA.js",
      "export const a=()=>2;",
      ["p-AAAAAAAA.js", "p-BBBBBBBB.js", "p-11111111.entry.js", "p-EEEEEEEE.js", "p-FFFFFFFF.js"],
    ],
    [
      "a chunk in a chain",
      "p-BBBBBBBB.js",
      'import{a}from"./p-AAAAAAAA.js";export const b=()=>a()+"tap-highlight p-12345679";',
      ["p-BBBBBBBB.js", "p-11111111.entry.js"],
    ],
    [
      "one of two chunks that import each other",
      "p-FFFFFFFF.js",
      'import{e}from"./p-EEEEEEEE.js";export const f=e +"p-12345678";',
      ["p-EEEEEEEE.js", "p-FFFFFFFF.js"],
    ],
    [
      "a word in two chunks that import each other which only looks like a chunk's name",
      "p-FFFFFFFF.js",
      'import{e}from"./p-EEEEEEEE.js";export const f=e+"p-12345679";',
      ["p-EEEEEEEE.js", "p-FFFFFFFF.js"],
    ],
    [
      "a bundle no chunk imports",
      "p-DDDDDDDD.entry.js",
      "export const d=2;",
      ["p-DDDDDDDD.entry.js"],
    ],
  ])(
    "renames, when one byte of %s changes, exactly it and the chunks that import it",
    (_, name, content, changed) => {
      const before = renames(BUILD);
      const after = renames(withChange(name, content));
      const differ = [...before.keys()].filter((old) => before.get(old) !== after.get(old));
      expect(differ.sort()).toEqual([...changed].sort());
    },
  );

  it("gives one name to one content alone, across builds whose chunks name each other differently", () => {
    // Three chunks in a ring, then the same three bytes with the ring turned the other way: each
    // chunk's own text is the same in both, only which of the others it imports differs.
    const ring = (order: readonly string[]): Map<string, string> =>
      new Map(
        order.map((name, at) => [
          `p-${name.repeat(8)}.js`,
          `${name};import"./p-${(order[(at + 1) % order.length] ?? "").repeat(8)}.js";`,
        ]),
      );
    const builds = [
      BUILD,
      withChange("p-AAAAAAAA.js", "export const a=()=>2;"),
      withChange("p-FFFFFFFF.js", 'import{e}from"./p-EEEEEEEE.js";export const f=e+"p-12345679";'),
      ring(["G", "H", "I"]),
      ring(["G", "I", "H"]),
    ].map((build) => namedByContent(build, new Set([ENTRY])).files);
    const contentOf = new Map<string, string>();
    for (const files of builds) {
      for (const [name, content] of files) {
        if (name === ENTRY) continue;
        expect(contentOf.get(name) ?? content, name).toBe(content);
        contentOf.set(name, content);
      }
    }
    expect(contentOf.size).toBe(6 + 5 + 2 + 3 + 3);
  });

  it("renames, when one byte of one chunk of a ring of three changes, all three", () => {
    const ring = (first: string): Map<string, string> =>
      new Map([
        ["p-GGGGGGGG.js", `${first};import"./p-HHHHHHHH.js";`],
        ["p-HHHHHHHH.js", 'h;import"./p-IIIIIIII.js";'],
        ["p-IIIIIIII.js", 'i;import"./p-GGGGGGGG.js";'],
      ]);
    const before = namedByContent(ring("g"), new Set()).renames;
    const after = namedByContent(ring("G"), new Set()).renames;
    for (const [old, name] of before) expect(after.get(old), old).not.toBe(name);
  });

  it("names chunks that name each other the same however they were named before, when two have one shape", () => {
    // A and B have one text and each name one other member, so only whom they name tells them
    // apart: B names A, and A names C, the one of another text.
    const tie = (a: string, b: string, c: string): Map<string, string> =>
      new Map([
        [`${a}.js`, `x;import"./${c}.js"`],
        [`${b}.js`, `x;import"./${a}.js"`],
        [`${c}.js`, `y;import"./${b}.js"`],
      ]);
    const first = namedByContent(tie("p-aaaaaaaa", "p-bbbbbbbb", "p-cccccccc"), new Set());
    const swapped = namedByContent(tie("p-bbbbbbbb", "p-aaaaaaaa", "p-cccccccc"), new Set());
    expect([...swapped.files].sort()).toEqual([...first.files].sort());
    expect(swapped.renames.get("p-aaaaaaaa.js")).toBe(first.renames.get("p-bbbbbbbb.js"));
    expect(swapped.renames.get("p-bbbbbbbb.js")).toBe(first.renames.get("p-aaaaaaaa.js"));
    expect(swapped.renames.get("p-cccccccc.js")).toBe(first.renames.get("p-cccccccc.js"));
  });

  it("names chunks that name each other the same however they were named before, when all have one shape", () => {
    // Two rings of two in one group, each member of one text: only the rings tell them apart, and
    // either ring may be numbered first.
    const rings = (names: readonly string[]): Map<string, string> => {
      const [a = "", b = "", c = "", d = ""] = names;
      return new Map([
        [`${a}.js`, `x;import"./${b}.js";import"./${c}.js"`],
        [`${b}.js`, `x;import"./${a}.js";import"./${a}.js"`],
        [`${c}.js`, `x;import"./${d}.js";import"./${a}.js"`],
        [`${d}.js`, `x;import"./${c}.js";import"./${c}.js"`],
      ]);
    };
    const named = ["p-aaaaaaaa", "p-bbbbbbbb", "p-cccccccc", "p-dddddddd"];
    const first = namedByContent(rings(named), new Set()).files;
    for (const order of [
      ["p-cccccccc", "p-dddddddd", "p-aaaaaaaa", "p-bbbbbbbb"],
      ["p-dddddddd", "p-aaaaaaaa", "p-bbbbbbbb", "p-cccccccc"],
      ["p-bbbbbbbb", "p-cccccccc", "p-dddddddd", "p-aaaaaaaa"],
    ]) {
      expect([...namedByContent(rings(order), new Set()).files].sort(), order.join()).toEqual(
        [...first].sort(),
      );
    }
  });

  it("names chunks that name each other the same however they were named before, when ranks cannot tell them apart", () => {
    // Each names two of the group, so ranking by whom they name splits nothing, yet they differ:
    // only C names one member twice. Each is tried first, and the least text decides.
    const group = (a: string, b: string, c: string): Map<string, string> =>
      new Map([
        [`${a}.js`, `x;import"./${b}.js";import"./${c}.js"`],
        [`${b}.js`, `x;import"./${c}.js";import"./${a}.js"`],
        [`${c}.js`, `x;import"./${a}.js";import"./${a}.js"`],
      ]);
    const names = ["p-aaaaaaaa", "p-bbbbbbbb", "p-cccccccc"];
    const first = [
      ...namedByContent(group(names[0] ?? "", names[1] ?? "", names[2] ?? ""), new Set()).files,
    ].sort();
    for (const [a = "", b = "", c = ""] of [
      [names[0], names[2], names[1]],
      [names[1], names[0], names[2]],
      [names[1], names[2], names[0]],
      [names[2], names[0], names[1]],
      [names[2], names[1], names[0]],
    ]) {
      expect([...namedByContent(group(a, b, c), new Set()).files].sort(), [a, b, c].join()).toEqual(
        first,
      );
    }
  });

  // A group whose members each name all the others has many orders to compare, more and slower
  // with each member; past a bound, the build stops and names the chunks.
  it("stops, naming the chunks, rather than compare the orders of a group too even to rank", () => {
    const names = Array.from({ length: 11 }, (_, at) => `p-${String(at).padStart(8, "a")}`);
    const build = new Map(
      names.map((name) => [
        `${name}.js`,
        `x;${names
          .filter((other) => other !== name)
          .map((other) => `import"./${other}.js"`)
          .join(";")}`,
      ]),
    );
    const started = performance.now();
    expect(() => namedByContent(build, new Set())).toThrow(
      `Chunks ${[...names].sort().join(", ")} name each other too evenly to be put in one order: more than 20000 orders would have to be compared`,
    );
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 30_000);

  it("names a chunk that names itself by its new name, and leaves it so when named again", () => {
    const { files, renames: renamed } = namedByContent(
      new Map([["p-SSSSSSSS.js", 'export const s="./p-SSSSSSSS.js";']]),
      new Set(),
    );
    const name = renamed.get("p-SSSSSSSS.js") ?? "";
    expect([...files]).toEqual([[name, `export const s="./${name}";`]]);
    expect([...namedByContent(files, new Set()).files]).toEqual([...files]);
  });

  it("refuses two chunks of one name, which one bundle's id could not tell apart", () => {
    expect(() =>
      namedByContent(
        new Map([
          ["p-AAAAAAAA.js", "1"],
          ["p-AAAAAAAA.entry.js", "2"],
        ]),
        new Set(),
      ),
    ).toThrow("p-AAAAAAAA.entry.js and p-AAAAAAAA.js have one name, p-AAAAAAAA");
  });

  it("refuses two chunks of other bytes that the digest would give one name", () => {
    const build = new Map([
      ["p-AAAAAAAA.js", "1"],
      ["p-BBBBBBBB.entry.js", "2"],
      ["p-CCCCCCCC.js", "3"],
    ]);
    expect(() => namedByContent(build, new Set(), () => "sameSAME-and-more")).toThrow(
      "p-AAAAAAAA.js and p-BBBBBBBB.entry.js would both be named p-sameSAME, with other bytes",
    );
    build.delete("p-BBBBBBBB.entry.js");
    expect(() => namedByContent(build, new Set(), () => "sameSAME-and-more")).toThrow(
      "p-AAAAAAAA.js and p-CCCCCCCC.js would both be named p-sameSAME, with other bytes",
    );
  });

  it("gives chunks of the same bytes one name, and writes it once", () => {
    const { files, renames: renamed } = namedByContent(
      new Map([
        ["p-AAAAAAAA.js", "1"],
        ["p-BBBBBBBB.js", "1"],
      ]),
      new Set(),
    );
    const name = digestName("1");
    expect([...files]).toEqual([[name, "1"]]);
    expect([...renamed]).toEqual([
      ["p-AAAAAAAA.js", name],
      ["p-BBBBBBBB.js", name],
    ]);
  });

  it("refuses new names that a host which ignores case would take for one", () => {
    const build = new Map([
      ["p-AAAAAAAA.js", "1"],
      ["p-BBBBBBBB.js", "2"],
    ]);
    expect(() =>
      namedByContent(build, new Set(), (text) => (text === "1" ? "abcdefgh" : "ABCDEFGH")),
    ).toThrow("p-abcdefgh.js and p-ABCDEFGH.js would be one file on a host that ignores case");
  });

  it("refuses a file of the build it cannot name", () => {
    expect(() => namedByContent(new Map([["chunk.js", "1"]]), new Set())).toThrow(
      "build/chunk.js is not a chunk the build names (p-<8 characters>.js or .entry.js)",
    );
  });

  it("refuses two names that a host which ignores case would take for one", () => {
    expect(() => {
      checkDistinctNames(["p-abcdefgh.js", "p-12345678.js", "p-ABCDEFGH.js"]);
    }).toThrow("p-abcdefgh.js and p-ABCDEFGH.js would be one file on a host that ignores case");
    expect(() => {
      checkDistinctNames(["p-abcdefgh.js", "p-ABCDEFGi.js"]);
    }).not.toThrow();
  });
});

describe("naming a built folder's chunks by their final bytes", () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  it("writes each chunk under its new name, removes the old, and rewrites the entry in place", () => {
    const folder = mkdtempSync(join(tmpdir(), "idg-content-names-"));
    folders.push(folder);
    for (const [name, content] of BUILD) writeFileSync(join(folder, name), content);
    nameBuildByContent(folder, ENTRY);
    const { files } = namedByContent(BUILD, new Set([ENTRY]));
    expect(readdirSync(folder).sort()).toEqual([...files.keys()].sort());
    for (const [name, content] of files) {
      expect(readFileSync(join(folder, name), "utf8"), name).toBe(content);
    }
  });

  it("refuses a chunk whose bytes are not text it can rename in", () => {
    const folder = mkdtempSync(join(tmpdir(), "idg-content-names-"));
    folders.push(folder);
    writeFileSync(join(folder, ENTRY), "");
    writeFileSync(join(folder, "p-AAAAAAAA.js"), Buffer.from([0x61, 0xff, 0x62]));
    expect(() => nameBuildByContent(folder, ENTRY)).toThrow(
      "build/p-AAAAAAAA.js is not UTF-8 text, so it cannot be renamed in",
    );
    expect(readdirSync(folder).sort()).toEqual(["p-AAAAAAAA.js", ENTRY]);
  });
});
