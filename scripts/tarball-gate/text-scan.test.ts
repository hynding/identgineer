import { describe, expect, it } from "vitest";
import { scanText } from "./text-scan.ts";

const scan = (path: string, content: string, buildRoots: string[] = []) =>
  scanText(path, content, buildRoots).map((problem) => problem.message);

describe("scanText: absolute paths of the build machine", () => {
  it("finds a source map that names a source by its absolute path", () => {
    const map = JSON.stringify({ version: 3, sources: ["/home/runner/work/identgineer/src/a.ts"] });
    expect(scan("dist/a.js.map", map)).toEqual([
      expect.stringContaining(
        "dist/a.js.map:1: an absolute path of the build machine: /home/runner/",
      ),
    ]);
  });

  it.each([
    "/Users/steve/code/x.ts",
    "/tmp/build-1234/x.ts",
    "C:\\Users\\steve\\x.ts",
    "/root/x.ts",
  ])("finds %s, with its line", (path) => {
    expect(scan("dist/a.js", `ok\n// from ${path}\n`)).toEqual([
      expect.stringContaining("dist/a.js:2: an absolute path of the build machine"),
    ]);
  });

  it("finds the root of the working copy, wherever it is", () => {
    expect(scan("dist/a.js", 'x("/srv/checkout/pkg/src/a.ts")', ["/srv/checkout"])).toEqual([
      expect.stringContaining("dist/a.js:1: an absolute path of the build machine: /srv/checkout"),
    ]);
  });

  it("finds a build root only as a whole path, not inside another name", () => {
    const content = 'export * from "./root.ts"; // a /rooted idea, and /root-cause';
    expect(scan("dist/a.js", content, ["/root"])).toEqual([]);
    expect(scan("dist/a.js", 'path = "/root/x.ts"', ["/root"])).not.toEqual([]);
  });

  it("leaves urls, site-relative paths and relative paths alone", () => {
    const content = [
      'import "./a.js";',
      'fetch("/build/p-1.js");',
      "see https://example.com/home/guide and https://example.com/tmp/x",
      'const base = "/api/users";',
    ].join("\n");
    expect(scan("dist/a.js", content)).toEqual([]);
  });
});

describe("scanText: secrets", () => {
  const fake = {
    privateKey: "-----BEGIN " + "RSA PRIVATE KEY-----\nabc",
    aws: "AKIA" + "IOSFODNN7EXAMPLE",
    github: "ghp_" + "a".repeat(36),
    npm: "npm_" + "b".repeat(36),
    slack: "xoxb-" + "1234567890-abcdefghij",
    assignment: 'const apiKey = "' + "q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6" + '";',
  };

  it.each(Object.entries(fake))("finds a %s", (_name, secret) => {
    expect(scan("dist/a.js", `line one\n${secret}\n`)).toEqual([
      expect.stringContaining("dist/a.js:"),
    ]);
    expect(scan("dist/a.js", secret)[0]).toContain("looks like a secret");
  });

  // The gate and the repository's scan share one rule set (scripts/secret-scan/rules.ts).
  it("finds a credential written without quotes, as in a packed .env or YAML file", () => {
    const line = "SERVICE_" + "TOKEN=" + "Zq3vK8pT1mX6rB0nW4yH9cL2dF7gJ5sA";
    expect(scan("dist/.env", line)).toEqual([
      expect.stringContaining("dist/.env:1: looks like a secret"),
    ]);
  });

  it("does not report the word token, short values or identifiers", () => {
    const content = [
      'const token = "abc";',
      "export const REFRESH_TOKEN_KEY = 'identgineer.refresh';",
      "// the access token is kept in memory only",
      'const password = "";',
    ].join("\n");
    expect(scan("dist/a.js", content)).toEqual([]);
  });
});
