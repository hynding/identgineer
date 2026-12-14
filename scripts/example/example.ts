// Installs an example the way a user would, and checks it:
//   node scripts/example/example.ts <react|vue|angular> install     pack the packages, install from the tarballs
//   node scripts/example/example.ts <react|vue|angular> audit       pnpm audit of what that installed
//   node scripts/example/example.ts <react|vue|angular> typecheck   the example's type check, declarations checked
//   node scripts/example/example.ts <react|vue|angular> build       the example's build (and the development build, if the example has one)
// The variable of the framework (REACT_MAJOR, 18 or 19; VUE_VERSION, 3.5.42 or 3.5.47; ANGULAR_VERSION,
// 22.1.1 or 22.3.3; see frameworks.ts) picks the version under test; REACT_EXAMPLE_WORK, VUE_EXAMPLE_WORK
// or ANGULAR_EXAMPLE_WORK the folder that holds the copy and the tarballs (default: a folder of the
// system's temporary one, beside none of this repository's node_modules, so nothing resolves to its
// workspace).
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FRAMEWORK_NAMES,
  FRAMEWORKS,
  frameworkName,
  variantOf,
  type FrameworkName,
} from "./frameworks.ts";
import { exampleManifest, installArguments, type ExampleManifest } from "./manifest.ts";
import { exampleWork } from "./paths.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FRAMEWORK_ARGUMENT = frameworkName(process.argv[2]);
if (FRAMEWORK_ARGUMENT === undefined) {
  console.error(`usage: example.ts <${FRAMEWORK_NAMES.join("|")}> <install|audit|typecheck|build>`);
  process.exit(2);
}
const NAME: FrameworkName = FRAMEWORK_ARGUMENT;
const EXAMPLE = FRAMEWORKS[NAME];
const VARIANT = variantOf(NAME, process.env);
const WORK = exampleWork(NAME, VARIANT, process.env);
const PROJECT = join(WORK, "project");
const TARBALLS = join(WORK, "tarballs");
function run(command: string, args: readonly string[], cwd: string): void {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed in ${cwd} (${String(result.status)})`);
  }
}

function output(command: string, args: readonly string[], cwd: string): string {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

/** Packs a package as a publish would, and returns the tarball and the @identgineer packages it needs. */
function pack(directory: string): { tarball: string; needs: string[] } {
  run("pnpm", ["pack", "--pack-destination", TARBALLS], join(ROOT, "packages", directory));
  const tarball = join(TARBALLS, `identgineer-${directory}-0.0.0.tgz`);
  const manifest = JSON.parse(output("tar", ["-xzOf", tarball, "package/package.json"], WORK)) as {
    dependencies?: Record<string, string>;
  };
  const needs = Object.keys(manifest.dependencies ?? {})
    .filter((name) => name.startsWith("@identgineer/"))
    .map((name) => name.slice("@identgineer/".length));
  return { tarball, needs };
}

function install(): void {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(TARBALLS, { recursive: true });
  cpSync(join(ROOT, EXAMPLE.example), PROJECT, {
    recursive: true,
    filter: (path) => !/\/(node_modules|dist)(\/|$)/.test(path),
  });
  const base = JSON.parse(readFileSync(join(PROJECT, "package.json"), "utf8")) as ExampleManifest;
  const queue = Object.keys(base.dependencies)
    .filter((name) => name.startsWith("@identgineer/"))
    .map((name) => name.slice("@identgineer/".length));
  const tarballs: Record<string, string> = {};
  for (const directory of queue) {
    if (`@identgineer/${directory}` in tarballs) continue;
    const packed = pack(directory);
    tarballs[`@identgineer/${directory}`] = packed.tarball;
    queue.push(...packed.needs);
  }
  const manifest = exampleManifest(base, NAME, VARIANT, tarballs);
  writeFileSync(join(PROJECT, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  // The copy is outside any workspace, and pnpm 10 skips dependency install scripts: nothing runs.
  run("pnpm", installArguments(), PROJECT);
  console.log(
    `${EXAMPLE.label} ${VARIANT} example installed in ${PROJECT} from ${Object.keys(tarballs).join(", ")}`,
  );
}

const STEPS: Record<string, () => void> = {
  install,
  audit: () => {
    run("pnpm", ["audit", "--audit-level=high"], PROJECT);
  },
  typecheck: () => {
    run("pnpm", ["run", "typecheck"], PROJECT);
  },
  build: () => {
    run("pnpm", ["run", "build"], PROJECT);
    // The development build only the test tooling needs (a page that checks what a production build
    // does not report): an example has one when its package.json has the script.
    const { scripts } = JSON.parse(readFileSync(join(PROJECT, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    if (scripts?.["build:development"] !== undefined)
      run("pnpm", ["run", "build:development"], PROJECT);
  },
};

const step = STEPS[process.argv[3] ?? ""];
if (step === undefined) {
  console.error(`usage: example.ts ${NAME} ${Object.keys(STEPS).join(" | ")}`);
  process.exit(2);
}
step();
