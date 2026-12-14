// Packs every shipped package as a publish would, and holds each tarball to its committed
// allowlist and to the rules of gate.ts, then imports every entry from a clean project.
//   node scripts/tarball-gate/run.ts            check (CI runs this after the build)
//   node scripts/tarball-gate/run.ts --update   rewrite the allowlists to what the tarballs hold now
//   node scripts/tarball-gate/run.ts --record <file>
//                                               check, and once every tarball has passed, write the
//                                               SHA-256 of each to <file> (the release publishes those)
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  formatAllowlist,
  newAllowlist,
  parseAllowlist,
  updateAllowlist,
  type Allowlist,
} from "./allowlist.ts";
import { wrapperChecks as angularWrapperChecks } from "./angular-wrapper-checks.ts";
import { ANGULAR_UNIMPORTED_USAGE, ANGULAR_USAGE } from "./angular-usage.ts";
import { checkEntryPoints } from "./entry-points.ts";
import { checkTarball } from "./gate.ts";
import { packPackage, type PackedTarball } from "./pack.ts";
import {
  allowlistPath,
  packageDirectory,
  packageName,
  REPOSITORY_ROOT,
  SHIPPED_PACKAGE_DIRECTORIES,
  type ShippedPackageDirectory,
} from "./packages.ts";
import type { Problem } from "./problem.ts";
import { recordPath, writeGatedRecord } from "./record.ts";
import { readElements } from "../wrapper-generator/read-elements.ts";
import { typedSnippets } from "./readme-snippets.ts";
import { wrapperChecks } from "./react-wrapper-checks.ts";
import { wrapperChecks as vueWrapperChecks } from "./vue-wrapper-checks.ts";
import { VUE_COMPONENT_USAGE, VUE_USAGE } from "./vue-usage.ts";
import { MODELS } from "../wrapper-generator/models.ts";

// Stencil's custom elements need a DOM to be imported: their entries are resolved and typed here, and
// one element module is imported and defined in a DOM implementation (the browser suites do the rest).
const RESOLVE_ONLY = ["@identgineer/components"];
const DOM_MODULE = createRequire(join(REPOSITORY_ROOT, "packages/variations/package.json")).resolve(
  "happy-dom",
);
// What a project writes against the components' declarations: the text controls keep the string
// properties of the attributes, and the element is still an HTMLElement.
const COMPONENTS_USAGE = `
import type { JSX, Components } from "@identgineer/components";
const input = document.createElement("idg-input");
const area = document.createElement("idg-textarea");
const spellcheck: string | undefined = input.spellcheck;
const capitalize: string | undefined = area.autocapitalize;
input.spellcheck = "false";
area.spellcheck = "true";
input.autocapitalize = "none";
const fromQuery: HTMLIdgInputElement | null = document.querySelector("idg-input");
const props: Components.IdgInput = { spellcheck: "false", autocapitalize: "none" } as Components.IdgInput;
const jsx: JSX.IdgInput = { spellcheck: "false", autocapitalize: "none" };
void [spellcheck, capitalize, fromQuery, props, jsx];
export {};
`;
// What a React project writes against the wrappers: a ref typed with the element (which is not an
// HTMLElement for the compiler), an event handler typed by its detail, a string property and a
// boolean one, and what a wrapper must refuse. A line that stops being an error fails the gate too.
const REACT_USAGE = `
import { createElement, createRef, type Ref } from "react";
import { IdgButton, IdgInput, IdgDialog, type IdgInputProps } from "@identgineer/react";
const input = createRef<HTMLIdgInputElement>();
const callback: Ref<HTMLIdgInputElement> = (node) => {
  const spellcheck: string | undefined = node?.spellcheck;
  void spellcheck;
};
const onIdgInput: IdgInputProps["onIdgInput"] = (event) => {
  const text: string = event.detail.value;
  const target: HTMLIdgInputElement = event.target;
  void [text, target];
};
const field = createElement(IdgInput, {
  ref: input,
  spellcheck: "false",
  disabled: false,
  className: "wide",
  "aria-label": "Name",
  "data-test": "name",
  onIdgInput,
});
const other = createElement(IdgInput, { ref: callback }, "text");
const dialog = createElement(IdgDialog, { onIdgClose: (event) => void event.detail }, "body");
const button = createElement(IdgButton, { variant: "primary", onClick: () => undefined }, "Go");
// @ts-expect-error spellcheck is a string, as the attribute is
createElement(IdgInput, { spellcheck: false });
// the host's own spellCheck is left to the element where the element has a spellcheck of its own
const plain = createElement(IdgButton, { spellCheck: false, autoCapitalize: "none" });
// @ts-expect-error the input's spellcheck is not the host attribute spellCheck
createElement(IdgInput, { spellCheck: false });
// @ts-expect-error an element has no event it does not dispatch
createElement(IdgInput, { onIdgNothing: () => undefined });
// @ts-expect-error a ref is of the element the wrapper is for
createElement(IdgInput, { ref: createRef<HTMLIdgButtonElement>() });
// @ts-expect-error disabled is a boolean
createElement(IdgInput, { disabled: "false" });
void [field, other, dialog, button, plain];
`;
// A library in the Angular package format is compiled partially, and Node imports it only once
// Angular's compiler is loaded, as an Angular app's server does unless its build linked the library.
const PRELOAD = { "@identgineer/angular": "@angular/compiler" };
const UPDATE = process.argv.includes("--update");
const RECORD = recordPath(process.argv.slice(2));

/** README blocks of an Angular package are components, which only the compiler of Angular checks. */
function angularComponents(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map(([name, text]) => [name.replace(/\.ts$/, ".ng.ts"), text]),
  );
}

const NOTES: Partial<Record<ShippedPackageDirectory, readonly string[]>> = {
  components: [
    "# Lazy bundles and their shared chunks carry a content hash in their name, so a pattern holds",
    "# them. A shared chunk has a pattern of its own (its stem, then {hash}) that matches exactly one",
    "# file for esm and for cjs, so a chunk that is added, renamed or gone is a change to review here.",
    "# The p-{hash}.js and p-{hex}.entry.js files of dist/identgineer have only hashes for names, so",
    "# their counts are pinned exactly; the .entry.js count changes only with stencil-bundles.ts.",
  ],
};

function header(directory: ShippedPackageDirectory): string {
  return [
    `# ${packageName(directory)}: every file its tarball may hold, as "pnpm pack" lists them.`,
    "# A change here is a change to what users receive: review it as one. To change it on purpose,",
    "# run `pnpm tarball-gate --update` and read the diff (docs/PACKAGES.md).",
    ...(NOTES[directory] ?? []),
  ].join("\n");
}

function loadAllowlist(directory: ShippedPackageDirectory, packed: PackedTarball): Allowlist {
  const path = allowlistPath(directory);
  if (existsSync(path)) return parseAllowlist(readFileSync(path, "utf8"), path);
  return newAllowlist(packed.contents.packedBytes, packed.contents.files);
}

const workDirectory = mkdtempSync(join(tmpdir(), "identgineer-tarballs-"));
let problemCount = 0;
try {
  const names = SHIPPED_PACKAGE_DIRECTORIES.map(packageName);
  const packed = SHIPPED_PACKAGE_DIRECTORIES.map((directory) => ({
    directory,
    tarball: packPackage(packageDirectory(directory), packageName(directory), workDirectory),
  }));

  for (const { directory, tarball } of packed) {
    const { contents } = tarball;
    let allowlist = loadAllowlist(directory, tarball);
    if (UPDATE) {
      allowlist = updateAllowlist(allowlist, contents.files);
      writeFileSync(allowlistPath(directory), formatAllowlist(allowlist, header(directory)));
    }
    const problems = checkTarball(contents, allowlist, {
      buildRoots: [REPOSITORY_ROOT.replace(/\/$/, ""), homedir()],
      workspacePackages: names,
    });
    const unpacked = contents.files.reduce((sum, file) => sum + file.bytes, 0);
    console.log(
      `${contents.packageName}: ${String(contents.files.length)} files, ${String(contents.packedBytes)} bytes packed, ${String(unpacked)} unpacked`,
    );
    report(problems);
  }

  const consumer = join(workDirectory, "consumer");
  const compiler = createRequire(import.meta.url).resolve("typescript/bin/tsc");
  // vue-tsc is a development dependency of packages/vue, which is where its version is pinned.
  const vueCompiler = createRequire(join(REPOSITORY_ROOT, "packages/vue/package.json")).resolve(
    "vue-tsc/bin/vue-tsc.js",
  );
  // The compiler of Angular is a development dependency of packages/angular, which pins its version.
  const angularCompiler = createRequire(
    join(REPOSITORY_ROOT, "packages/angular/package.json"),
  ).resolve("@angular/compiler-cli");
  const declarations = readFileSync(
    join(REPOSITORY_ROOT, "packages/components/src/components.d.ts"),
    "utf8",
  );
  const entryProblems = checkEntryPoints(
    packed.map(({ tarball }) => tarball),
    consumer,
    compiler,
    {
      resolveOnly: RESOLVE_ONLY,
      workspacePackages: names,
      usage: COMPONENTS_USAGE,
      usageFiles: {
        ...typedSnippets(
          "react-readme",
          readFileSync(join(REPOSITORY_ROOT, "packages/react/README.md"), "utf8"),
        ),
        "react-usage.ts": REACT_USAGE,
        "react-wrapper-checks.ts": wrapperChecks(readElements(declarations)),
        ...typedSnippets(
          "vue-readme",
          readFileSync(join(REPOSITORY_ROOT, "packages/vue/README.md"), "utf8"),
        ),
        "vue-usage.ts": VUE_USAGE,
        "vue-usage.vue": VUE_COMPONENT_USAGE,
        "vue-wrapper-checks.ts": vueWrapperChecks(readElements(declarations), MODELS),
        ...angularComponents(
          typedSnippets(
            "angular-readme",
            readFileSync(join(REPOSITORY_ROOT, "packages/angular/README.md"), "utf8"),
          ),
        ),
        "angular-usage.ng.ts": ANGULAR_USAGE,
        "angular-unimported.ng.ts": ANGULAR_UNIMPORTED_USAGE,
        "angular-wrapper-checks.ng.ts": angularWrapperChecks(readElements(declarations), MODELS),
      },
      vueCompiler,
      angularCompiler,
      preload: PRELOAD,
      define: [
        {
          specifier: "@identgineer/components/custom-elements/idg-button",
          tag: "idg-button",
          domModule: DOM_MODULE,
        },
      ],
      installedDependency: (name, wantedBy) => {
        const path = join(
          REPOSITORY_ROOT,
          "packages",
          wantedBy.split("/")[1] ?? "",
          "node_modules",
          name,
        );
        return existsSync(path) ? path : undefined;
      },
    },
  );
  console.log(
    `entry points: ${entryProblems.length === 0 ? "every entry resolves, imports and has types" : "failed"}`,
  );
  report(entryProblems);
  const recorded = writeGatedRecord(
    RECORD,
    problemCount,
    packed.map(({ directory, tarball }) => ({
      name: packageName(directory),
      tarball: tarball.tarball,
    })),
  );
  if (recorded) console.log(`recorded the checked tarballs in ${String(RECORD)}`);
} finally {
  rmSync(workDirectory, { recursive: true, force: true });
}

function report(problems: readonly Problem[]): void {
  for (const problem of problems) {
    problemCount += 1;
    console.error(`  FAIL [${problem.rule}] ${problem.message}`);
  }
}

if (problemCount > 0) {
  console.error(
    "\nThe tarball gate failed. Nothing was published; fix the files above, or see docs/PACKAGES.md.",
  );
  process.exitCode = 1;
}
