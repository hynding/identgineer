import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  compareManifests,
  localManifest,
  manifestDigest,
  parseRemoteManifest,
} from "./manifest.ts";
import { releaseId } from "./release-id.ts";

const root = mkdtempSync(join(tmpdir(), "deploy-manifest-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

let trees = 0;
function tree(files: Record<string, string>): string {
  const directory = join(root, String((trees += 1)));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(directory, path, ".."), { recursive: true });
    writeFileSync(join(directory, path), content);
  }
  mkdirSync(directory, { recursive: true });
  return directory;
}

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

describe("releaseId", () => {
  it("is the given UTC time to the second, then seven hex digits of the commit", () => {
    const commit = "0123abcdef0123abcdef0123abcdef0123abcdef";
    expect(releaseId(commit, new Date("2026-12-16T10:15:00.987Z"))).toBe(
      "20261216T101500Z-0123abc",
    );
  });

  it("sorts by time as text, so the newest release is the last", () => {
    const commit = "f".repeat(40);
    const earlier = releaseId(commit, new Date("2026-09-30T23:59:59Z"));
    const later = releaseId("0".repeat(40), new Date("2026-10-01T00:00:00Z"));
    expect([later, earlier].sort()).toEqual([earlier, later]);
  });

  it("refuses a commit that is not a full one", () => {
    for (const commit of ["0123abc", "G".repeat(40), "$(id)", ""]) {
      expect(() => releaseId(commit, new Date())).toThrow(/commit/);
    }
  });

  it("refuses an invalid date", () => {
    expect(() => releaseId("a".repeat(40), new Date(Number.NaN))).toThrow(/time/);
  });
});

describe("localManifest", () => {
  it("lists every file, hidden ones included, by its path and SHA-256", () => {
    const directory = tree({
      "index.html": "<p>home</p>",
      ".htaccess": "rules",
      ".well-known/security.txt": "contact",
      "build/p-1.js": "code",
    });
    expect([...localManifest(directory)]).toEqual([
      [".htaccess", sha("rules")],
      [".well-known/security.txt", sha("contact")],
      ["build/p-1.js", sha("code")],
      ["index.html", sha("<p>home</p>")],
    ]);
  });

  it("takes any printable name, and refuses one sha256sum would print escaped", () => {
    expect([
      ...localManifest(tree({ "a b.html": "x", "$(id).html": "x", "-rf": "x" })).keys(),
    ]).toEqual(["$(id).html", "-rf", "a b.html"]);
    expect(() => localManifest(tree({ "a\\b.html": "x" }))).toThrow(/file name/);
    expect(() => localManifest(tree({ "a\nb.html": "x" }))).toThrow(/file name/);
  });

  it("refuses a name that is not UTF-8, naming the folder it is in", () => {
    const directory = tree({ "docs/index.html": "x" });
    writeFileSync(
      Buffer.concat([Buffer.from(join(directory, "docs/a")), Buffer.from([0xff])]),
      "x",
    );
    expect(() => localManifest(directory)).toThrow(
      'a name in "docs" is not UTF-8 (61ff): rename it before releasing',
    );
  });

  it("refuses a link: a release is uploaded as files, byte for byte", () => {
    const directory = tree({ "index.html": "x" });
    symlinkSync("index.html", join(directory, "link.html"));
    expect(() => localManifest(directory)).toThrow(/link\.html.*link/);
  });

  it("refuses an empty tree", () => {
    expect(() => localManifest(tree({}))).toThrow(/no file/);
  });
});

describe("parseRemoteManifest and compareManifests", () => {
  const local = new Map([
    ["a.html", sha("a")],
    ["build/b.js", sha("b")],
  ]);

  it("reads what sha256sum prints, and finds a tree that matches", () => {
    const remote = parseRemoteManifest(`${sha("b")}  ./build/b.js\n${sha("a")}  ./a.html\n`);
    expect(compareManifests(local, remote)).toEqual([]);
  });

  it("reads a name with spaces in it whole", () => {
    const remote = parseRemoteManifest(`${sha("r")}  ./docs/Casing rules.md\nlink ./a b\n`);
    expect([...remote.files.keys()]).toEqual(["docs/Casing rules.md"]);
    expect(remote.links).toEqual(["a b"]);
  });

  it("names each file missing, extra, changed, or a link, on the server", () => {
    const remote = parseRemoteManifest(
      [`${sha("A")}  ./a.html`, `${sha("c")}  ./c.html`, "link ./d.html", ""].join("\n"),
    );
    expect(compareManifests(local, remote)).toEqual([
      "a.html differs on the server",
      "build/b.js is missing on the server",
      "c.html is on the server but not in the release",
      "d.html is a link on the server",
    ]);
  });

  it("refuses a line it cannot read, such as a name sha256sum had to escape", () => {
    expect(() => parseRemoteManifest(`\\${sha("a")}  ./a\\nb\n`)).toThrow(/cannot read/);
    expect(() => parseRemoteManifest("garbage\n")).toThrow(/cannot read/);
  });

  it("refuses a path the server lists twice, as a file or a link", () => {
    expect(() => parseRemoteManifest(`${sha("a")}  ./a.html\n${sha("b")}  ./a.html\n`)).toThrow(
      'the server listed "a.html" twice',
    );
    expect(() => parseRemoteManifest(`${sha("a")}  ./a.html\nlink ./a.html\n`)).toThrow(
      'the server listed "a.html" twice',
    );
  });

  it("gives one digest of a whole tree, which changes with any byte or name", () => {
    const digest = manifestDigest(local);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(manifestDigest(new Map([...local]))).toBe(digest);
    expect(manifestDigest(new Map([["a.html", sha("a")]]))).not.toBe(digest);
    expect(
      manifestDigest(
        new Map([
          ["a.html", sha("a")],
          ["build/b.js", sha("c")],
        ]),
      ),
    ).not.toBe(digest);
  });
});
