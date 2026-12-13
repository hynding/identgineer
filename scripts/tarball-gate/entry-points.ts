import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { listEntries, type Entry } from "./entry-list.ts";
import type { PackedTarball } from "./pack.ts";
import { typeCheckProblems } from "./tsc-diagnostics.ts";
import type { Problem } from "./problem.ts";

export interface EntryPointOptions {
  /** Packages whose entries are only resolved, never run: they need a browser to be imported. */
  readonly resolveOnly: readonly string[];
  /** Where a dependency of a tarball can be found in this workspace, by package name. */
  readonly installedDependency: (name: string, from: string) => string | undefined;
  readonly workspacePackages: readonly string[];
  /**
   * Element modules to import in a DOM and define: a custom element's module only works with a
   * DOM, so the import is run against `domModule` (a DOM implementation this workspace installs).
   */
  readonly define?: readonly ElementDefinition[];
}

export interface ElementDefinition {
  /** The entry to import, as a user writes it. */
  readonly specifier: string;
  /** The tag its `defineCustomElement()` must register. */
  readonly tag: string;
  /** Absolute path of the DOM implementation's module, which exports `Window`. */
  readonly domModule: string;
}

// A file of a tarball may only resolve to files of the consumer or of a package linked into it. A
// node_modules above the consumer (a temporary folder can sit below one) must not satisfy an import
// that no package declares, so such a resolution fails the import instead of passing it.
const GUARD_SCRIPT = `
import { readdirSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
const consumer = realpathSync(process.cwd());
const modules = consumer + "/node_modules";
const allowed = [consumer];
const tarballs = [];
for (const entry of readdirSync(modules)) {
  const names = entry.startsWith("@") ? readdirSync(modules + "/" + entry).map((name) => entry + "/" + name) : [entry];
  for (const name of names) {
    const real = realpathSync(modules + "/" + name);
    allowed.push(real);
    if (real.startsWith(modules + "/")) tarballs.push(real);
  }
}
registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context);
    if (!context.parentURL?.startsWith("file:") || !result.url.startsWith("file:")) return result;
    const parent = fileURLToPath(context.parentURL);
    const target = fileURLToPath(result.url);
    if (tarballs.some((root) => parent.startsWith(root + "/")) && !allowed.some((root) => target.startsWith(root + "/"))) {
      throw new Error(parent.slice(modules.length + 1) + " imports " + specifier + ", which resolved to " + target + ", outside the consumer");
    }
    return result;
  },
});
`;

const DEFINE_SCRIPT = `
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const definitions = JSON.parse(readFileSync(new URL("./define.json", import.meta.url), "utf8"));
const problems = [];
for (const { specifier, tag, domModule } of definitions) {
  const { Window } = await import(pathToFileURL(domModule).href);
  const window = new Window();
  for (const name of ["window", "document", "HTMLElement", "customElements", "CustomEvent", "Event", "Node", "Element", "ShadowRoot", "CSSStyleSheet", "MutationObserver"]) {
    Object.defineProperty(globalThis, name, { value: name === "window" ? window : window[name], configurable: true, writable: true });
  }
  try {
    const module = await import(specifier);
    module.defineCustomElement();
    if (!window.customElements.get(tag)) problems.push(specifier + ": defineCustomElement() did not register <" + tag + ">");
  } catch (error) {
    problems.push(specifier + ": could not be imported and defined: " + String(error.message).split("\\n")[0]);
  }
  await window.happyDOM.close();
}
console.log(JSON.stringify(problems));
`;

const RESOLVE_SCRIPT = `
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
const entries = JSON.parse(readFileSync(new URL("./entries.json", import.meta.url), "utf8"));
const problems = [];
for (const { specifier, file, packageName, run, json } of entries) {
  let resolved;
  try {
    resolved = fileURLToPath(import.meta.resolve(specifier));
  } catch (error) {
    problems.push(specifier + " does not resolve under Node's ESM rules: " + error.message.split("\\n")[0]);
    continue;
  }
  const expected = new URL("./node_modules/" + packageName + "/" + file, import.meta.url);
  if (!existsSync(resolved) || realpathSync(resolved) !== realpathSync(fileURLToPath(expected))) {
    problems.push(specifier + " resolves to " + resolved + ", not to " + file + " of the package");
    continue;
  }
  if (!run) continue;
  try {
    await (json ? import(specifier, { with: { type: "json" } }) : import(specifier));
  } catch (error) {
    problems.push(specifier + " resolves but does not import under Node: " + String(error.message).split("\\n")[0]);
  }
}
console.log(JSON.stringify(problems));
`;

function isRunnable(entry: Entry): boolean {
  return entry.typed || entry.file.endsWith(".json");
}

function run(command: string, args: readonly string[], cwd: string) {
  return spawnSync(command, args, { cwd, encoding: "utf8" });
}

function thirdPartyDependencies(packed: readonly PackedTarball[], workspace: readonly string[]) {
  const wanted = new Map<string, string>();
  for (const { contents } of packed) {
    const { dependencies, peerDependencies } = contents.manifest;
    for (const name of [
      ...Object.keys(dependencies ?? {}),
      ...Object.keys(peerDependencies ?? {}),
    ]) {
      if (!workspace.includes(name)) wanted.set(name, contents.packageName);
    }
  }
  return wanted;
}

function entriesOf(packed: readonly PackedTarball[], options: EntryPointOptions) {
  return packed.flatMap(({ contents }) =>
    listEntries(
      contents.packageName,
      contents.manifest.exports ?? {},
      contents.files.map((file) => file.path),
    ).map((entry) => ({
      ...entry,
      packageName: contents.packageName,
      run: isRunnable(entry) && !options.resolveOnly.includes(contents.packageName),
      json: entry.file.endsWith(".json"),
    })),
  );
}

/**
 * Imports every entry of every tarball from a clean project that holds only the unpacked tarballs
 * and, linked from this workspace's installation, the third-party packages the tarballs declare.
 * Nothing is linked that no tarball declares, so an import of an undeclared package fails here
 * rather than resolving to a copy a workspace link happens to provide. No network is needed.
 */
export function checkEntryPoints(
  packed: readonly PackedTarball[],
  consumerDirectory: string,
  typescriptCompiler: string,
  options: EntryPointOptions,
): Problem[] {
  const problems: Problem[] = [];
  const modules = join(consumerDirectory, "node_modules");
  mkdirSync(modules, { recursive: true });
  writeFileSync(
    join(consumerDirectory, "package.json"),
    JSON.stringify({ name: "entry-point-check", private: true, type: "module" }),
  );
  for (const { contents, unpackedDirectory } of packed) {
    const target = join(modules, contents.packageName);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(unpackedDirectory, target, { recursive: true });
  }
  for (const [name, wantedBy] of thirdPartyDependencies(packed, options.workspacePackages)) {
    const installed = options.installedDependency(name, wantedBy);
    if (installed === undefined) {
      problems.push({
        rule: "entry-points",
        message: `${wantedBy} declares ${name}, which is not installed in this workspace to check against`,
      });
      continue;
    }
    const link = join(modules, name);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(realpathSync(installed), link, "dir");
  }

  let entries: ReturnType<typeof entriesOf>;
  try {
    entries = entriesOf(packed, options);
  } catch (error) {
    return [...problems, { rule: "entry-points", message: (error as Error).message }];
  }
  writeFileSync(join(consumerDirectory, "entries.json"), JSON.stringify(entries));
  writeFileSync(join(consumerDirectory, "guard.mjs"), GUARD_SCRIPT);
  writeFileSync(join(consumerDirectory, "resolve.mjs"), RESOLVE_SCRIPT);
  const resolved = run(
    process.execPath,
    ["--import", "./guard.mjs", "resolve.mjs"],
    consumerDirectory,
  );
  if (resolved.status !== 0) {
    problems.push({
      rule: "entry-points",
      message: `the resolution script failed: ${resolved.stderr}`,
    });
  } else {
    for (const message of JSON.parse(resolved.stdout) as string[]) {
      problems.push({ rule: "entry-points", message });
    }
  }
  if (options.define !== undefined && options.define.length > 0) {
    problems.push(...checkDefinitions(options.define, consumerDirectory));
  }
  problems.push(...checkTypes(entries, consumerDirectory, typescriptCompiler));
  return problems;
}

function checkDefinitions(
  definitions: readonly ElementDefinition[],
  consumerDirectory: string,
): Problem[] {
  writeFileSync(join(consumerDirectory, "define.json"), JSON.stringify(definitions));
  writeFileSync(join(consumerDirectory, "define.mjs"), DEFINE_SCRIPT);
  const result = run(
    process.execPath,
    ["--import", "./guard.mjs", "define.mjs"],
    consumerDirectory,
  );
  if (result.status !== 0) {
    return [{ rule: "entry-points", message: `the element script failed: ${result.stderr}` }];
  }
  return (JSON.parse(result.stdout) as string[]).map((message) => ({
    rule: "entry-points",
    message,
  }));
}

/** A compiler reads the types of every typed entry, with Node's own ESM resolution, and declaration files are checked. */
function checkTypes(
  entries: readonly Entry[],
  consumerDirectory: string,
  compiler: string,
): Problem[] {
  const typed = entries.filter((entry) => entry.typed);
  const lines = typed.map(
    (entry, index) => `import * as entry${String(index)} from ${JSON.stringify(entry.specifier)};`,
  );
  const uses = typed.map((_entry, index) => `void entry${String(index)};`);
  writeFileSync(
    join(consumerDirectory, "types.ts"),
    [...lines, ...uses, "export {};", ""].join("\n"),
  );
  writeFileSync(
    join(consumerDirectory, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        module: "nodenext",
        moduleResolution: "nodenext",
        target: "es2022",
        lib: ["es2022", "dom", "dom.iterable"],
        strict: true,
        skipLibCheck: false,
        noEmit: true,
        types: [],
      },
      files: ["types.ts"],
    }),
  );
  const result = run(process.execPath, [compiler, "-p", "tsconfig.json"], consumerDirectory);
  return typeCheckProblems(result);
}
