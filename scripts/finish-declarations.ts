// Gives the relative imports of the declaration files under the folders named on the command line
// the extensions Node's module resolution needs. Run from the package whose build wrote them.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { addDeclarationExtensions } from "./add-declaration-extensions.ts";
import { separateElementInterfaces, type ElementInterface } from "./separate-element-interfaces.ts";

// The two text controls declare these as strings, as the attributes are; HTMLElement types them
// otherwise, and the element interface cannot have both.
const TEXT_CONTROL_PROPERTIES = ["spellcheck", "autocapitalize"];
const CONTROLS = [
  { name: "Input", file: "idg-input" },
  { name: "Textarea", file: "idg-textarea" },
];
// What Stencil writes where: the interfaces of all elements in one file, and one beside each element.
const ELEMENT_INTERFACES_BY_FILE = new Map(
  CONTROLS.flatMap(
    ({ name, file }) =>
      [
        [
          "types/components.d.ts",
          { element: `HTMLIdg${name}Element`, base: "HTMLStencilElement", component: `Idg${name}` },
        ],
        [
          `components/${file}.d.ts`,
          { element: `Idg${name}`, base: "HTMLElement", component: `Idg${name}` },
        ],
      ] as const,
  ).reduce(
    (byFile, [path, entry]) =>
      byFile.set(path, [
        ...(byFile.get(path) ?? []),
        { ...entry, properties: TEXT_CONTROL_PROPERTIES },
      ]),
    new Map<string, ElementInterface[]>(),
  ),
);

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
    const extended = addDeclarationExtensions(original, dirname(file), existsSync);
    const interfaces = [...ELEMENT_INTERFACES_BY_FILE].find(([path]) =>
      file.endsWith(`/${path}`),
    )?.[1];
    const updated =
      interfaces === undefined ? extended : separateElementInterfaces(extended, interfaces);
    if (updated !== original) {
      writeFileSync(file, updated);
      rewritten += 1;
    }
  }
}
console.log(`finish-declarations: ${String(rewritten)} declaration files given their extensions`);
