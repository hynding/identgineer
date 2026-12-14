// Writes src/generated from the declarations Stencil wrote for the components, which are committed
// (packages/components/src/components.d.ts). Run by the package's build, so a change to a component
// shows up as a change to the files here, and `git diff --exit-code` after the build catches one
// that was not committed.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generateFiles } from "./generate-files.ts";

const declarations = readFileSync(
  new URL("../../components/src/components.d.ts", import.meta.url),
  "utf8",
);
const directory = fileURLToPath(new URL("../src/generated/", import.meta.url));

const files = await generateFiles(declarations);
mkdirSync(directory, { recursive: true });
// A wrapper of an element that no longer exists must not linger.
for (const name of readdirSync(directory)) {
  if (!files.has(name)) rmSync(`${directory}${name}`);
}
for (const [name, text] of files) writeFileSync(`${directory}${name}`, text);
console.log(`react: generated ${String(files.size - 1)} wrappers`);
