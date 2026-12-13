// Installs examples/react the way a user would, and checks it:
//   node scripts/react-example/example.ts install     pack the packages, install from the tarballs
//   node scripts/react-example/example.ts audit       pnpm audit of what that installed
//   node scripts/react-example/example.ts typecheck   tsc over the example, declarations checked
//   node scripts/react-example/example.ts build       vite build
// REACT_MAJOR (18 or 19, default 19) picks the React under test; REACT_EXAMPLE_WORK the folder that
// holds the copy and the tarballs (default: a folder of the system's temporary one, beside none of
// this repository's node_modules, so nothing resolves to its workspace).
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { exampleManifest, type ExampleManifest } from "./manifest.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MAJOR = process.env.REACT_MAJOR ?? "19";
const WORK = process.env.REACT_EXAMPLE_WORK ?? join(tmpdir(), `identgineer-react-example-${MAJOR}`);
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
    .map((name) => name.replace("@identgineer/", ""));
  return { tarball, needs };
}

function install(): void {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(TARBALLS, { recursive: true });
  cpSync(join(ROOT, "examples/react"), PROJECT, {
    recursive: true,
    filter: (path) => !/\/(node_modules|dist)(\/|$)/.test(path),
  });
  const base = JSON.parse(readFileSync(join(PROJECT, "package.json"), "utf8")) as ExampleManifest;
  const queue = Object.keys(base.dependencies)
    .filter((name) => name.startsWith("@identgineer/"))
    .map((name) => name.replace("@identgineer/", ""));
  const tarballs: Record<string, string> = {};
  for (const directory of queue) {
    if (`@identgineer/${directory}` in tarballs) continue;
    const packed = pack(directory);
    tarballs[`@identgineer/${directory}`] = packed.tarball;
    queue.push(...packed.needs);
  }
  const manifest = exampleManifest(base, MAJOR, tarballs);
  writeFileSync(join(PROJECT, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  // The copy is outside any workspace, and pnpm 10 skips dependency install scripts: nothing runs.
  run("pnpm", ["install", "--ignore-workspace", "--no-frozen-lockfile"], PROJECT);
  console.log(
    `react ${MAJOR} example installed in ${PROJECT} from ${Object.keys(tarballs).join(", ")}`,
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
  },
};

const step = STEPS[process.argv[2] ?? ""];
if (step === undefined) {
  console.error(`usage: example.ts ${Object.keys(STEPS).join(" | ")}`);
  process.exit(2);
}
step();
