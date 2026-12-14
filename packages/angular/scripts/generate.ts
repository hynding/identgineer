// Writes src/generated and src/forms/generated from the declarations Stencil wrote for the components,
// which are committed (packages/components/src/components.d.ts), and the entries of package.json. Run by
// the package's build, so a change to a component shows up as a change to the files here, and
// `git diff --exit-code` after the build catches one that was not committed.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readElements } from "../../../scripts/wrapper-generator/read-elements.ts";
import { generateFiles, packageExports } from "./generate-files.ts";

const declarations = readFileSync(
  new URL("../../components/src/components.d.ts", import.meta.url),
  "utf8",
);
const source = fileURLToPath(new URL("../src/", import.meta.url));

const files = await generateFiles(declarations);
for (const directory of ["generated", "forms/generated"]) {
  mkdirSync(`${source}${directory}`, { recursive: true });
  // A directive of an element that no longer exists must not linger.
  for (const name of readdirSync(`${source}${directory}`)) {
    if (!files.has(`${directory}/${name}`)) rmSync(`${source}${directory}/${name}`);
  }
}
for (const [name, text] of files) writeFileSync(`${source}${name}`, text);

// The manifest names an entry for each directive, in development and as published.
const manifestPath = new URL("../package.json", import.meta.url);
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
  exports: unknown;
  publishConfig: { exports: unknown };
};
const { exports, published } = packageExports(readElements(declarations).map(({ tag }) => tag));
manifest.exports = exports;
manifest.publishConfig.exports = published;
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`angular: generated ${String(files.size - 2)} directives`);
