// The backend release, from the app camis built (cms/scripts/live-backend.js builds and tests it):
// the app's own files, with the production packages alone installed from its lock file. What each
// server keeps for itself is left out (its .env, storage/ and public/uploads, linked into every
// release from backend/shared), and so is everything only development and tests use.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { localManifest } from "./manifest.ts";

/** Paths of the app (from its root) that never go into a release. */
const LEFT_OUT = new Set([
  ".git",
  ".github",
  ".phpunit.cache",
  ".phpunit.result.cache",
  "node_modules",
  "phpunit.xml",
  "public/storage",
  "public/uploads",
  "storage",
  "tests",
  "vendor",
]);

function leftOut(path: string): boolean {
  if (LEFT_OUT.has(path)) return true;
  // Every .env file: the server's own is linked in, and an example is no use there.
  if (/^\.env(?:\.|$)/.test(path)) return true;
  // A local database, and the package lists of the development install (Composer writes new ones).
  return /^database\/[^/]+\.sqlite$/.test(path) || /^bootstrap\/cache\/[^/]+\.php$/.test(path);
}

/**
 * Removes every link under the folder, naming each, in a stable order: a release holds only files
 * and folders (the gate refuses to seal anything else), and the links a release needs are made on
 * the server (the shared paths, public/storage).
 */
function leaveOutLinks(root: string, log: (line: string) => void, relativePath = ""): void {
  for (const name of readdirSync(join(root, relativePath)).sort()) {
    const path = relativePath === "" ? name : `${relativePath}/${name}`;
    const stats = lstatSync(join(root, path));
    if (stats.isSymbolicLink()) {
      rmSync(join(root, path));
      log(`Left out the link ${path}: a release holds only files and folders.`);
    } else if (stats.isDirectory()) leaveOutLinks(root, log, path);
  }
}

/** The folders Laravel writes to while Composer runs its scripts; the release links the shared ones. */
const SCRATCH_STORAGE = ["framework/cache/data", "framework/sessions", "framework/views", "logs"];

export function packageBackend(
  app: string,
  out: string,
  log: (line: string) => void,
  composer = process.env.DEPLOY_COMPOSER ?? "composer",
): void {
  if (existsSync(out)) throw new Error(`${out} is already there: package into a new folder`);
  if (!existsSync(join(app, "composer.lock"))) {
    throw new Error(
      `${app} has no composer.lock: the release installs exactly the packages tested`,
    );
  }
  cpSync(app, out, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => !leftOut(relative(app, source)),
  });
  for (const folder of SCRATCH_STORAGE)
    mkdirSync(join(out, "storage", folder), { recursive: true });
  log(`Installing the production packages into ${out}.`);
  const install = spawnSync(
    composer,
    [
      "install",
      "--no-dev",
      "--no-interaction",
      "--no-progress",
      "--prefer-dist",
      "--classmap-authoritative",
      `--working-dir=${out}`,
    ],
    { stdio: "inherit" },
  );
  if (install.status !== 0) throw new Error(`Composer failed (exit ${String(install.status)})`);
  rmSync(join(out, "storage"), { recursive: true, force: true });
  leaveOutLinks(out, log);
  const files = localManifest(out);
  log(`${out}: ${String(files.size)} files.`);
}
