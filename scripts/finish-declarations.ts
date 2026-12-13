// Gives the relative imports of the declaration files under the folders named on the command line
// the extensions Node's module resolution needs. Run from the package whose build wrote them.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { addDeclarationExtensions } from "./add-declaration-extensions.ts";

function declarationFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return declarationFiles(path);
    return entry.name.endsWith(".d.ts") ? [path] : [];
  });
}

let rewritten = 0;
for (const folder of process.argv.slice(2)) {
  for (const file of declarationFiles(resolve(folder))) {
    const original = readFileSync(file, "utf8");
    const updated = addDeclarationExtensions(original, dirname(file), existsSync);
    if (updated !== original) {
      writeFileSync(file, updated);
      rewritten += 1;
    }
  }
}
console.log(`finish-declarations: ${String(rewritten)} declaration files given their extensions`);
