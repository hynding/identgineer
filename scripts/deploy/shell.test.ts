import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { commandLine, quoteArgument } from "./shell.ts";

const directory = mkdtempSync(join(tmpdir(), "deploy-shell-"));
afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

/** What a POSIX shell receives as its arguments when it reads the line. */
function argumentsAfterShell(line: string): string[] {
  const result = spawnSync("sh", ["-c", `printf '%s\\0' ${line}`], {
    cwd: directory,
    encoding: "utf8",
  });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.split("\0").slice(0, -1);
}

const HOSTILE = [
  "two words",
  "it's",
  'say "hi"',
  "a;touch pwned",
  "$(touch pwned)",
  "`touch pwned`",
  "${HOME}",
  "../../etc/passwd",
  "-rf",
  "--force",
  "*",
  "a|b",
  "a&b",
  "a>pwned",
  "line\nbreak",
  "tab\there",
  "~",
  "!x",
  "#comment",
  "",
  "'",
  "''",
  "\\",
];

describe("quoteArgument", () => {
  it.each(HOSTILE)("hands %j to a shell as one argument, unchanged, and runs nothing", (value) => {
    expect(argumentsAfterShell(quoteArgument(value))).toEqual([value]);
    expect(existsSync(join(directory, "pwned"))).toBe(false);
  });

  it("leaves a plain token as it is, so the gate on the server reads it", () => {
    for (const plain of ["status", "site", "20261216T101500Z-0123abc", "site/releases/x/", "a=b"]) {
      expect(quoteArgument(plain)).toBe(plain);
    }
  });

  it("refuses a NUL, which no shell argument can hold", () => {
    expect(() => quoteArgument("a\0b")).toThrow(/NUL/);
  });
});

describe("commandLine", () => {
  it("quotes every argument and joins them with single spaces", () => {
    const args = ["switch", "site", "x y", "$(id)"];
    expect(argumentsAfterShell(commandLine(args))).toEqual(args);
    expect(commandLine(["status", "site"])).toBe("status site");
  });

  it("refuses an empty command", () => {
    expect(() => commandLine([])).toThrow(/empty/);
  });
});
