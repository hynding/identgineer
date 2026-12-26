import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../scripts/live-strapi.js", import.meta.url));
const NODE = process.execPath;

// A stand-in camis writes the package.json that `package.json` beside it holds; a stand-in npm
// records each install, with what an earlier one left, and leaves a node_modules with a `tsc`.
const CAMIS = `import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
const app = join(dirname(process.argv.at(-1)), "strapi");
mkdirSync(app, { recursive: true });
copyFileSync(join(import.meta.dirname, "package.json"), join(app, "package.json"));
`;
const NPM = `#!${NODE}
const { appendFileSync, existsSync, mkdirSync, writeFileSync } = require("node:fs");
appendFileSync(process.env.INSTALLS, (existsSync("package-lock.json") || existsSync("node_modules") ? "over another" : "from nothing") + "\\n");
if (existsSync(process.env.INSTALLS + ".fail")) process.exit(1);
mkdirSync("node_modules/.bin", { recursive: true });
writeFileSync("node_modules/.package-lock.json", "{}");
writeFileSync("package-lock.json", "{}");
writeFileSync("node_modules/.bin/tsc", "#!${NODE}\\n", { mode: 0o755 });
`;

describe("cms/scripts/live-strapi.js", () => {
  const roots: string[] = [];
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  const setUp = () => {
    const root = mkdtempSync(join(tmpdir(), "live-strapi-"));
    roots.push(root);
    const bin = join(root, "camis", "packages", "cli", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "camis.mjs"), CAMIS);
    writeFileSync(join(root, "npm"), NPM);
    chmodSync(join(root, "npm"), 0o755);
    const installs = join(root, "installs");
    return {
      failInstalls: (fail: boolean) => {
        if (fail) writeFileSync(`${installs}.fail`, "");
        else rmSync(`${installs}.fail`);
      },
      /** Runs the script on a project of this Strapi; its exit status. */
      run: (strapi: string) => {
        writeFileSync(
          join(bin, "package.json"),
          JSON.stringify({ dependencies: { "@strapi/strapi": strapi } }),
        );
        return spawnSync(NODE, [SCRIPT], {
          encoding: "utf8",
          env: {
            PATH: root,
            CAMIS_DIR: join(root, "camis"),
            IDENTITY_LIVE_STRAPI_DIR: join(root, "live"),
            INSTALLS: installs,
          },
        }).status;
      },
      installs: () =>
        existsSync(installs) ? readFileSync(installs, "utf8").trimEnd().split("\n") : [],
    };
  };

  it("installs once what the generated package.json names, and anew when it names other versions", () => {
    const { run, installs } = setUp();
    expect([run("5.48.0"), run("5.48.0")]).toEqual([0, 0]);
    expect(installs()).toEqual(["from nothing"]);
    expect([run("5.67.0"), run("5.67.0")]).toEqual([0, 0]);
    expect(installs()).toEqual(["from nothing", "from nothing"]);
  });

  it("installs again after an install that failed", () => {
    const { run, installs, failInstalls } = setUp();
    failInstalls(true);
    expect(run("5.67.0")).toBe(1);
    failInstalls(false);
    expect(run("5.67.0")).toBe(0);
    expect(installs()).toEqual(["from nothing", "from nothing"]);
  });
});
