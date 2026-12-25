// Generates the Strapi backend from this directory with a local camis checkout (CAMIS_DIR, as in
// camis.js), installs it with npm and compiles it as `strapi build` would, without the admin panel,
// then runs a command with IDENTITY_LIVE_STRAPI naming its folder: the live tests boot it in their
// own process (cms/tests/live/strapi-accounts.live.test.ts). Everything it writes lives in
// cms/generated/live-strapi (git-ignored). npm resolves what the generated package.json names, with
// no lock file; installed once, it is kept for the next run.
//
//   node cms/scripts/live-strapi.js -- <command> [args…]
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const CMS_DIR = fileURLToPath(new URL("..", import.meta.url));
const LIVE_DIR = join(CMS_DIR, "generated", "live-strapi");
const APP_DIR = join(LIVE_DIR, "strapi");

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error !== undefined) {
    process.stderr.write(`live-strapi: could not run ${command}: ${result.error.message}\n`);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
};

mkdirSync(LIVE_DIR, { recursive: true });
const from = (file) => relative(LIVE_DIR, join(CMS_DIR, file));
const config = {
  ir: from("camis.json"),
  roles: from("roles.json"),
  protected: from("protected"),
  targets: [{ target: "strapi", out: "./strapi", projectName: "identgineer-cms" }],
};
const configPath = join(LIVE_DIR, "camis.config.json");
writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
// Neither is camis' to clear: a file the project no longer has would be compiled and loaded.
for (const folder of ["src", "dist"])
  rmSync(join(APP_DIR, folder), { recursive: true, force: true });
run(process.execPath, [join(CMS_DIR, "scripts", "camis.js"), "build", "--config", configPath]);

// npm.cmd and tsc.cmd on Windows, which only a shell runs.
const shell = process.platform === "win32";
if (!existsSync(join(APP_DIR, "node_modules", ".package-lock.json"))) {
  run("npm", ["install", "--no-audit", "--no-fund"], { cwd: APP_DIR, shell });
}
run(join(APP_DIR, "node_modules", ".bin", "tsc"), ["-p", "tsconfig.json"], { cwd: APP_DIR, shell });

const separator = process.argv.indexOf("--");
const [command, ...args] = separator === -1 ? [] : process.argv.slice(separator + 1);
if (command !== undefined) {
  run(command, args, { env: { ...process.env, IDENTITY_LIVE_STRAPI: APP_DIR }, shell });
}
