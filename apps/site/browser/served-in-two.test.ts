import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { sitePaths, upstreamPath } from "./served-in-two";

const PATHS: ReadonlyMap<string, string> = new Map([
  ["/sandbox/", "/sandbox/"],
  ["/sandbox/index.html", "/sandbox/index.html"],
  ["/build/p-1234.js", "/build/p-1234.js"],
]);

describe("the two-part server's upstream path", () => {
  it.each([
    ["/sandbox/", "/sandbox/"],
    ["/sandbox/?idg-design=flat&idg-ux=focus", "/sandbox/"],
    ["/build/p-1234.js", "/build/p-1234.js"],
    ["/sandbox/index.html", "/sandbox/index.html"],
  ])("asks the site for %s as %s, a file of the built site", (target, expected) => {
    expect(upstreamPath(target, PATHS)).toBe(expected);
  });

  it.each([
    "//evil.test/x",
    "//evil.test/sandbox/",
    "http://evil.test/",
    "http://evil.test/sandbox/",
    "https://127.0.0.1:1/sandbox/",
    "/\\evil.test",
    "/\\evil.test/sandbox/",
    "\\\\evil.test/sandbox/",
    "/..%2f..",
    "/sandbox/..%2f..%2fetc/passwd",
    "/sandbox/../sandbox/",
    "/sandbox/%2e%2e/",
    "@evil.test",
    "/@evil.test/sandbox/",
    "/sandbox/\r\nHost: evil.test",
    "/sandbox/\nX: y",
    "/sandbox/\0",
    "/sandbox/ ",
    "/sandbox/#x",
    "/sandbox",
    "/SANDBOX/",
    "/missing.js",
    "",
    "*",
  ])("refuses %j without naming any upstream", (target) => {
    expect(upstreamPath(target, PATHS)).toBeUndefined();
  });
});

describe("the built site's paths", () => {
  const root = mkdtempSync(join(tmpdir(), "served-in-two-"));
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("are each file, and each folder with an index by its path ending in a slash", () => {
    mkdirSync(join(root, "sandbox", "frame"), { recursive: true });
    mkdirSync(join(root, "build"));
    writeFileSync(join(root, "index.html"), "");
    writeFileSync(join(root, "sandbox", "index.html"), "");
    writeFileSync(join(root, "sandbox", "frame", "index.html"), "");
    writeFileSync(join(root, "build", "p-1.js"), "");
    expect([...sitePaths(root).entries()].sort()).toEqual(
      [
        "/",
        "/build/p-1.js",
        "/index.html",
        "/sandbox/",
        "/sandbox/frame/",
        "/sandbox/frame/index.html",
        "/sandbox/index.html",
      ].map((path) => [path, path]),
    );
  });
});
