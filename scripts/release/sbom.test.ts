import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseLockfile } from "./lockfile.ts";
import { packageSbom, sbomFileName, type CycloneDxBom, type SbomInput } from "./sbom.ts";

// What CycloneDX 1.6 requires of the parts this SBOM writes, taken from its JSON schema
// (github.com/CycloneDX/specification, schema/bom-1.6.schema.json): the required properties, the
// enumerations, the hash pattern, and `additionalProperties: false` on the BOM, its metadata, a
// component, a hash and a dependency (only the properties the schema defines may appear).
const SCHEMA = {
  bom: [
    "$schema",
    "bomFormat",
    "specVersion",
    "serialNumber",
    "version",
    "metadata",
    "components",
    "services",
    "externalReferences",
    "dependencies",
    "compositions",
    "vulnerabilities",
    "annotations",
    "formulation",
    "declarations",
    "definitions",
    "properties",
    "signature",
  ],
  metadata: [
    "timestamp",
    "lifecycles",
    "tools",
    "manufacturer",
    "authors",
    "component",
    "manufacture",
    "supplier",
    "licenses",
    "properties",
  ],
  component: [
    "type",
    "mime-type",
    "bom-ref",
    "supplier",
    "manufacturer",
    "authors",
    "author",
    "publisher",
    "group",
    "name",
    "version",
    "description",
    "scope",
    "hashes",
    "licenses",
    "copyright",
    "cpe",
    "purl",
    "omniborId",
    "swhid",
    "swid",
    "modified",
    "pedigree",
    "externalReferences",
    "components",
    "evidence",
    "releaseNotes",
    "modelCard",
    "data",
    "cryptoProperties",
    "properties",
    "tags",
    "signature",
  ],
  componentTypes: [
    "application",
    "framework",
    "library",
    "container",
    "platform",
    "operating-system",
    "device",
    "device-driver",
    "firmware",
    "file",
    "machine-learning-model",
    "data",
    "cryptographic-asset",
  ],
  scopes: ["required", "optional", "excluded"],
  hashAlgorithms: [
    "MD5",
    "SHA-1",
    "SHA-256",
    "SHA-384",
    "SHA-512",
    "SHA3-256",
    "SHA3-384",
    "SHA3-512",
    "BLAKE2b-256",
    "BLAKE2b-384",
    "BLAKE2b-512",
    "BLAKE3",
  ],
  hashContent:
    /^([a-fA-F0-9]{32}|[a-fA-F0-9]{40}|[a-fA-F0-9]{64}|[a-fA-F0-9]{96}|[a-fA-F0-9]{128})$/,
} as const;

type Json = Record<string, unknown>;

function violations(bom: CycloneDxBom): string[] {
  const found: string[] = [];
  const only = (value: Json, allowed: readonly string[], where: string) => {
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key))
        found.push(`${where} has ${key}, which the schema does not allow`);
    }
  };
  const document = bom as unknown as Json;
  only(document, SCHEMA.bom, "the BOM");
  if (document.bomFormat !== "CycloneDX") found.push("bomFormat is not CycloneDX");
  if (document.specVersion !== "1.6") found.push("specVersion is not 1.6");
  if (!Number.isInteger(document.version) || (document.version as number) < 1) {
    found.push("version is not an integer of 1 or more");
  }
  const metadata = document.metadata as Json;
  only(metadata, SCHEMA.metadata, "metadata");
  const components = [metadata.component as Json, ...(document.components as Json[])];
  const references = new Set<string>();
  for (const component of components) {
    const where = `component ${String(component.name)}`;
    only(component, SCHEMA.component, where);
    if (!SCHEMA.componentTypes.includes(component.type as never)) found.push(`${where} type`);
    if (typeof component.name !== "string" || component.name === "") found.push(`${where} name`);
    if (component.scope !== undefined && !SCHEMA.scopes.includes(component.scope as never)) {
      found.push(`${where} scope`);
    }
    for (const hash of (component.hashes as Json[] | undefined) ?? []) {
      only(hash, ["alg", "content"], `${where} hash`);
      if (!SCHEMA.hashAlgorithms.includes(hash.alg as never)) found.push(`${where} hash alg`);
      if (!SCHEMA.hashContent.test(String(hash.content))) found.push(`${where} hash content`);
    }
    const reference = component["bom-ref"];
    if (typeof reference !== "string" || reference === "") found.push(`${where} has no bom-ref`);
    else if (references.has(reference)) found.push(`${where} repeats bom-ref ${reference}`);
    else references.add(reference);
  }
  for (const dependency of document.dependencies as Json[]) {
    only(dependency, ["ref", "dependsOn", "provides"], "a dependency");
    if (!references.has(dependency.ref as string))
      found.push(`dependency ${String(dependency.ref)} names no component`);
    const dependsOn = (dependency.dependsOn as string[] | undefined) ?? [];
    if (new Set(dependsOn).size !== dependsOn.length)
      found.push(`${String(dependency.ref)} repeats a dependency`);
    for (const target of dependsOn) {
      if (!references.has(target))
        found.push(`${String(dependency.ref)} depends on ${target}, which is no component`);
    }
  }
  return found;
}

const hex = (byte: number): string => Buffer.alloc(64, byte).toString("hex");
const integrity = (byte: number): string => `sha512-${Buffer.alloc(64, byte).toString("base64")}`;

const LOCKFILE = parseLockfile(`lockfileVersion: '9.0'

importers:

  packages/a:
    dependencies:
      '@x/b':
        specifier: workspace:^
        version: link:../b
      '@x/ext':
        specifier: 1.0.0
        version: 1.0.0(peer@1.0.0)
    optionalDependencies:
      opt:
        specifier: 2.0.0
        version: 2.0.0
    devDependencies:
      dev:
        specifier: 9.9.9
        version: 9.9.9

  packages/b:
    dependencies:
      leaf:
        specifier: 3.0.0
        version: 3.0.0

packages:

  '@x/ext@1.0.0':
    resolution: {integrity: ${integrity(1)}}

  dev@9.9.9:
    resolution: {integrity: ${integrity(2)}}

  leaf@3.0.0:
    resolution: {integrity: ${integrity(3)}}

  native@1.0.0:
    resolution: {integrity: ${integrity(4)}}

  opt@2.0.0:
    resolution: {integrity: ${integrity(5)}}

snapshots:

  '@x/ext@1.0.0(peer@1.0.0)':
    dependencies:
      leaf: 3.0.0
    optionalDependencies:
      native: 1.0.0

  dev@9.9.9: {}

  leaf@3.0.0: {}

  native@1.0.0: {}

  opt@2.0.0:
    dependencies:
      leaf: 3.0.0
`);

const INPUT: SbomInput = {
  lockfile: LOCKFILE,
  importer: "packages/a",
  manifest: {
    name: "@x/a",
    version: "1.0.0",
    license: "MIT",
    dependencies: { "@x/b": "^0.1.0", "@x/ext": "1.0.0" },
    optionalDependencies: { opt: "2.0.0" },
  },
  tarballSha512: hex(9),
  workspace: new Map([
    ["packages/a", { name: "@x/a", version: "1.0.0" }],
    ["packages/b", { name: "@x/b", version: "0.1.0" }],
  ]),
};

describe("the SBOM of a package", () => {
  const bom = packageSbom(INPUT);

  it("is CycloneDX 1.6 JSON that keeps to the schema's rules for what it writes", () => {
    expect(violations(bom)).toEqual([]);
  });

  it("describes the package itself, with the SHA-512 of its tarball and its licence", () => {
    expect(bom.metadata.component).toEqual({
      type: "library",
      "bom-ref": "pkg:npm/%40x/a@1.0.0",
      group: "@x",
      name: "a",
      version: "1.0.0",
      purl: "pkg:npm/%40x/a@1.0.0",
      hashes: [{ alg: "SHA-512", content: hex(9) }],
      licenses: [{ expression: "MIT" }],
    });
  });

  it("lists everything an install brings, through workspace packages too, with the lockfile's hashes, and no development or peer dependency", () => {
    expect(bom.components.map((component) => [component.purl, component.scope])).toEqual([
      ["pkg:npm/%40x/b@0.1.0", "required"],
      ["pkg:npm/%40x/ext@1.0.0", "required"],
      ["pkg:npm/leaf@3.0.0", "required"],
      ["pkg:npm/native@1.0.0", "optional"],
      ["pkg:npm/opt@2.0.0", "optional"],
    ]);
    expect(bom.components.find((component) => component.name === "leaf")?.hashes).toEqual([
      { alg: "SHA-512", content: hex(3) },
    ]);
    expect(bom.components.find((component) => component.name === "b")?.hashes).toBeUndefined();
  });

  it("states the dependency graph, every component included", () => {
    expect(bom.dependencies).toEqual([
      {
        ref: "pkg:npm/%40x/a@1.0.0",
        dependsOn: ["pkg:npm/%40x/b@0.1.0", "pkg:npm/%40x/ext@1.0.0", "pkg:npm/opt@2.0.0"],
      },
      { ref: "pkg:npm/%40x/b@0.1.0", dependsOn: ["pkg:npm/leaf@3.0.0"] },
      { ref: "pkg:npm/%40x/ext@1.0.0", dependsOn: ["pkg:npm/leaf@3.0.0", "pkg:npm/native@1.0.0"] },
      { ref: "pkg:npm/leaf@3.0.0", dependsOn: [] },
      { ref: "pkg:npm/native@1.0.0", dependsOn: [] },
      { ref: "pkg:npm/opt@2.0.0", dependsOn: ["pkg:npm/leaf@3.0.0"] },
    ]);
  });

  it("is the same bytes each time, with no time or random serial in it", () => {
    expect(JSON.stringify(packageSbom(INPUT))).toBe(JSON.stringify(bom));
    expect(JSON.stringify(bom)).not.toMatch(/timestamp|serialNumber/);
  });

  it("refuses a dependency the packed manifest declares and the lockfile does not resolve", () => {
    expect(() =>
      packageSbom({
        ...INPUT,
        manifest: {
          ...INPUT.manifest,
          dependencies: { ...INPUT.manifest.dependencies, gone: "1.0.0" },
        },
      }),
    ).toThrow(/gone/);
  });

  it("refuses a package the lockfile has no integrity for", () => {
    expect(() =>
      packageSbom({
        ...INPUT,
        lockfile: {
          ...LOCKFILE,
          packages: {
            ...(LOCKFILE.packages as object),
            "leaf@3.0.0": { resolution: { tarball: "x" } },
          },
        },
      }),
    ).toThrow(/leaf@3\.0\.0/);
  });

  it.each(["leaf-fork@3.0.0", "@x/leaf-fork@3.0.0"])(
    "refuses an npm: alias (resolved as %s), naming it, rather than describe the wrong package",
    (resolved) => {
      expect(() =>
        packageSbom({
          ...INPUT,
          lockfile: {
            ...LOCKFILE,
            snapshots: {
              ...(LOCKFILE.snapshots as object),
              "opt@2.0.0": { dependencies: { leaf: resolved } },
            },
          },
        }),
      ).toThrow(
        `pnpm-lock.yaml: leaf is an npm: alias of ${resolved}, which the SBOM does not describe`,
      );
    },
  );

  it("of the components, from the repository's lockfile, names Stencil at the locked version with its hash", () => {
    const root = new URL("../../", import.meta.url);
    const workspace = new Map(
      ["tokens", "brand", "variations", "components"].map((directory) => {
        const manifest = JSON.parse(
          readFileSync(new URL(`packages/${directory}/package.json`, root), "utf8"),
        ) as { name: string; version: string };
        return [`packages/${directory}`, { name: manifest.name, version: manifest.version }];
      }),
    );
    const components = JSON.parse(
      readFileSync(new URL("packages/components/package.json", root), "utf8"),
    ) as { name: string; version: string; dependencies: Record<string, string> };
    const real = packageSbom({
      lockfile: parseLockfile(readFileSync(new URL("pnpm-lock.yaml", root), "utf8")),
      importer: "packages/components",
      manifest: {
        name: components.name,
        version: components.version,
        dependencies: components.dependencies,
      },
      tarballSha512: hex(7),
      workspace,
    });
    expect(violations(real)).toEqual([]);
    const stencil = real.components.find((component) =>
      component.purl.startsWith("pkg:npm/%40stencil/core@"),
    );
    expect(stencil?.version).toBe(components.dependencies["@stencil/core"]);
    expect(stencil?.scope).toBe("required");
    expect(stencil?.hashes?.[0]?.content).toMatch(/^[0-9a-f]{128}$/);
  });

  it("is named after the package and version", () => {
    expect(sbomFileName("@x/a", "1.0.0")).toBe("x-a-1.0.0.cdx.json");
  });
});
