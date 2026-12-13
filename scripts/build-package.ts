// Builds the package in the current directory: its `dist` is what `pnpm pack` ships, so it is
// emptied first (a removed source file must not linger in a tarball) and holds the declarations
// next to the JavaScript. Run from a package's `build` script, so the working directory is the package.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { rewriteDeclarationSpecifiers } from "./rewrite-declaration-specifiers.ts";

const DIST = "dist";
const DECLARATION_FILE = /\.d\.ts$/;

function declarationFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return declarationFiles(path);
    return entry.name.endsWith(".d.ts") ? [path] : [];
  });
}

rmSync(DIST, { recursive: true, force: true });

const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
const compiled = spawnSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], {
  stdio: "inherit",
});
if (compiled.status !== 0) {
  process.exit(compiled.status ?? 1);
}

for (const file of declarationFiles(DIST)) {
  const original = readFileSync(file, "utf8");
  const rewritten = rewriteDeclarationSpecifiers(original);
  if (rewritten !== original) writeFileSync(file, rewritten);
}
console.log(`${process.cwd().split("/").at(-1) ?? "package"}: built ${DIST}`);
