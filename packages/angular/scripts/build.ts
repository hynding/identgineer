// Builds the package in the Angular package format, partially compiled, with Angular's own library
// builder, then keeps only what the package's manifest names: the bundles and their declarations.
// The builder also writes a manifest of its own for publishing `dist` itself, but this package is
// packed from its directory like the others, so that manifest, its copy of the licence and the
// source maps (which the other packages do not ship either) are removed.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const DIST = "dist";
const KEPT = new Set(["fesm2022", "types"]);
const SOURCE_MAP_COMMENT = "//# sourceMappingURL=";

const ng = createRequire(import.meta.url).resolve("@angular/cli/bin/ng.js");
const built = spawnSync(process.execPath, [ng, "build"], { stdio: "inherit" });
if (built.status !== 0) {
  process.exit(built.status ?? 1);
}

for (const entry of readdirSync(DIST)) {
  if (!KEPT.has(entry)) rmSync(join(DIST, entry), { recursive: true });
}

const bundles = join(DIST, "fesm2022");
for (const name of readdirSync(bundles)) {
  const path = join(bundles, name);
  if (name.endsWith(".map")) {
    rmSync(path);
    continue;
  }
  const lines = readFileSync(path, "utf8").split("\n");
  writeFileSync(path, lines.filter((line) => !line.startsWith(SOURCE_MAP_COMMENT)).join("\n"));
}
console.log("angular: built dist");
