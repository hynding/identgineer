import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startApache } from "./apache-server";

describe("starting Apache", () => {
  const saved = process.env.TMPDIR;
  let temporary = "";

  beforeEach(() => {
    temporary = mkdtempSync(join(tmpdir(), "apache-server-test-"));
    process.env.TMPDIR = temporary;
  });

  afterEach(() => {
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
    rmSync(temporary, { recursive: true, force: true });
  });

  it("fails at once, naming the binary, when there is none, and leaves no folder behind", async () => {
    const binary = join(temporary, "no-apache-here");
    const root = join(temporary, "site");
    mkdirSync(root);
    const started = Date.now();
    await expect(
      startApache({
        install: { binary, modules: temporary, libraries: undefined },
        root,
        port: 6476,
      }),
    ).rejects.toThrow(`Apache could not be started from ${binary}: spawn ${binary} ENOENT`);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(readdirSync(temporary)).toEqual(["site"]);
  }, 20_000);
});
