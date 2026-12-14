import { posix } from "node:path";
import type { Lockfile, LockfileValue } from "./lockfile.ts";
import type { PackedManifest } from "./tarball.ts";

// A CycloneDX 1.6 SBOM of one package, written from pnpm-lock.yaml: the package, everything installing
// it brings (its dependencies and optional dependencies, through the workspace packages it depends
// on), the lockfile's SHA-512 of each, and the dependency graph. Peer and development dependencies are
// not installed with it, so they are not listed. No time and no random serial number are written, so
// the same lockfile and tarball give the same bytes.

export interface SbomHash {
  readonly alg: "SHA-512";
  readonly content: string;
}

export interface SbomComponent {
  readonly type: "library";
  readonly "bom-ref": string;
  readonly group?: string;
  readonly name: string;
  readonly version: string;
  readonly scope?: "required" | "optional";
  readonly purl: string;
  readonly hashes?: readonly SbomHash[];
  readonly licenses?: readonly { readonly expression: string }[];
}

export interface CycloneDxBom {
  readonly bomFormat: "CycloneDX";
  readonly specVersion: "1.6";
  readonly version: 1;
  readonly metadata: {
    readonly tools: { readonly components: readonly { type: "application"; name: string }[] };
    readonly component: SbomComponent;
  };
  readonly components: readonly SbomComponent[];
  readonly dependencies: readonly { readonly ref: string; readonly dependsOn: readonly string[] }[];
}

export interface WorkspacePackage {
  readonly name: string;
  readonly version: string;
}

export interface SbomInput {
  readonly lockfile: Lockfile;
  /** The package's importer in the lockfile, such as `packages/components`. */
  readonly importer: string;
  /** The package.json in the tarball. */
  readonly manifest: Pick<
    PackedManifest,
    "name" | "version" | "dependencies" | "optionalDependencies"
  > & { readonly license?: string };
  /** The SHA-512 of the tarball, in hexadecimal. */
  readonly tarballSha512: string;
  /** The workspace's packages by importer path. */
  readonly workspace: ReadonlyMap<string, WorkspacePackage>;
}

const TOOL = "scripts/release/sbom.ts";

type Edges = Record<string, string>;

function mapAt(value: LockfileValue | undefined, where: string): Record<string, LockfileValue> {
  if (value === undefined) return {};
  if (typeof value === "string" || Array.isArray(value)) {
    throw new Error(`pnpm-lock.yaml: ${where} is not a mapping`);
  }
  return value;
}

function stringAt(value: LockfileValue | undefined, where: string): string {
  if (typeof value !== "string") throw new Error(`pnpm-lock.yaml: ${where} is not a string`);
  return value;
}

function splitName(name: string): { group?: string; name: string } {
  if (!name.startsWith("@")) return { name };
  const slash = name.indexOf("/");
  return { group: name.slice(0, slash), name: name.slice(slash + 1) };
}

function purlOf(name: string, version: string): string {
  const parts = splitName(name);
  const namespace = parts.group === undefined ? "" : `${encodeURIComponent(parts.group)}/`;
  return `pkg:npm/${namespace}${encodeURIComponent(parts.name)}@${encodeURIComponent(version)}`;
}

interface Node {
  readonly component: Omit<SbomComponent, "scope">;
  readonly required: Edges;
  readonly optional: Edges;
}

/** Resolves the lockfile into nodes, by bom-ref, starting at the package's own importer. */
class Graph {
  readonly nodes = new Map<string, Node>();

  private readonly input: SbomInput;

  constructor(input: SbomInput) {
    this.input = input;
  }

  importerNode(importer: string): string {
    const pkg = this.input.workspace.get(importer);
    if (pkg === undefined)
      throw new Error(`pnpm-lock.yaml: ${importer} is not a workspace package`);
    const reference = purlOf(pkg.name, pkg.version);
    if (this.nodes.has(reference)) return reference;
    const entry = mapAt(mapAt(this.input.lockfile.importers, "importers")[importer], importer);
    const edges = (field: string): Edges =>
      Object.fromEntries(
        Object.entries(mapAt(entry[field], `${importer} ${field}`)).map(([name, spec]) => [
          name,
          this.resolveImporterSpec(importer, name, mapAt(spec, `${importer} ${name}`).version),
        ]),
      );
    const component = {
      type: "library",
      "bom-ref": reference,
      ...this.named(pkg.name, pkg.version),
    } as const;
    // Entered before its edges are followed, so a cycle ends here instead of recursing forever.
    this.nodes.set(reference, { component, required: {}, optional: {} });
    this.nodes.set(reference, {
      component,
      required: edges("dependencies"),
      optional: edges("optionalDependencies"),
    });
    return reference;
  }

  private named(name: string, version: string) {
    return { ...splitName(name), version, purl: purlOf(name, version) };
  }

  private resolveImporterSpec(importer: string, name: string, version: LockfileValue | undefined) {
    const resolved = stringAt(version, `${importer} ${name} version`);
    if (resolved.startsWith("link:")) {
      return this.importerNode(posix.join(importer, resolved.slice("link:".length)));
    }
    return this.packageNode(name, resolved);
  }

  private packageNode(name: string, resolved: string): string {
    if (/^(file|link|git|https?):/.test(resolved) || resolved.includes("://")) {
      throw new Error(
        `pnpm-lock.yaml: ${name} resolves to ${resolved}, which is not a registry version`,
      );
    }
    const version = resolved.split("(")[0] ?? resolved;
    // pnpm writes an `npm:` alias as the real package's name and version, where a version belongs.
    if (version.includes("@")) {
      throw new Error(
        `pnpm-lock.yaml: ${name} is an npm: alias of ${version}, which the SBOM does not describe`,
      );
    }
    const reference = purlOf(name, version);
    if (this.nodes.has(reference)) return reference;
    const key = `${name}@${version}`;
    const lockedPackage = mapAt(mapAt(this.input.lockfile.packages, "packages")[key], key);
    const integrity = mapAt(lockedPackage.resolution, `${key} resolution`).integrity;
    if (typeof integrity !== "string" || !integrity.startsWith("sha512-")) {
      throw new Error(`pnpm-lock.yaml: ${key} has no sha512 integrity`);
    }
    const snapshotKey = `${name}@${resolved}`;
    const snapshots = mapAt(this.input.lockfile.snapshots, "snapshots");
    if (!Object.hasOwn(snapshots, snapshotKey)) {
      throw new Error(`pnpm-lock.yaml: ${snapshotKey} has no snapshot`);
    }
    const snapshot = mapAt(snapshots[snapshotKey], snapshotKey);
    const placeholder: Node = {
      component: { type: "library", "bom-ref": reference, ...this.named(name, version) },
      required: {},
      optional: {},
    };
    this.nodes.set(reference, placeholder);
    const edges = (field: string): Edges =>
      Object.fromEntries(
        Object.entries(mapAt(snapshot[field], `${key} ${field}`)).map(([dependency, spec]) => [
          dependency,
          this.packageNode(dependency, stringAt(spec, `${key} ${dependency}`)),
        ]),
      );
    this.nodes.set(reference, {
      component: {
        ...placeholder.component,
        hashes: [
          {
            alg: "SHA-512",
            content: Buffer.from(integrity.slice("sha512-".length), "base64").toString("hex"),
          },
        ],
      },
      required: edges("dependencies"),
      optional: edges("optionalDependencies"),
    });
    return reference;
  }
}

/** The bom-refs reachable from `root` through required edges only. */
function requiredFrom(root: string, nodes: ReadonlyMap<string, Node>): Set<string> {
  const reached = new Set<string>();
  const queue = [root];
  for (let reference = queue.shift(); reference !== undefined; reference = queue.shift()) {
    if (reached.has(reference)) continue;
    reached.add(reference);
    queue.push(...Object.values(nodes.get(reference)?.required ?? {}));
  }
  return reached;
}

function nodeAt(nodes: ReadonlyMap<string, Node>, reference: string): Node {
  const node = nodes.get(reference);
  if (node === undefined) throw new Error(`the SBOM graph has no node ${reference}`);
  return node;
}

const byReference = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function packageSbom(input: SbomInput): CycloneDxBom {
  const graph = new Graph(input);
  const root = graph.importerNode(input.importer);
  const rootNode = nodeAt(graph.nodes, root);
  const lockedNames = new Set([
    ...Object.keys(rootNode.required),
    ...Object.keys(rootNode.optional),
  ]);
  for (const name of Object.keys({
    ...input.manifest.dependencies,
    ...input.manifest.optionalDependencies,
  })) {
    if (!lockedNames.has(name)) {
      throw new Error(
        `${input.manifest.name} depends on ${name}, which pnpm-lock.yaml does not resolve for ${input.importer}`,
      );
    }
  }
  const required = requiredFrom(root, graph.nodes);
  const references = [...graph.nodes.keys()]
    .filter((reference) => reference !== root)
    .sort(byReference);
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    version: 1,
    metadata: {
      tools: { components: [{ type: "application", name: TOOL }] },
      component: {
        type: "library",
        "bom-ref": purlOf(input.manifest.name, input.manifest.version),
        ...splitName(input.manifest.name),
        version: input.manifest.version,
        purl: purlOf(input.manifest.name, input.manifest.version),
        hashes: [{ alg: "SHA-512", content: input.tarballSha512 }],
        ...(input.manifest.license === undefined
          ? {}
          : { licenses: [{ expression: input.manifest.license }] }),
      },
    },
    components: references.map((reference) => {
      const { component } = nodeAt(graph.nodes, reference);
      return { ...component, scope: required.has(reference) ? "required" : "optional" };
    }),
    dependencies: [root, ...references].map((reference) => {
      const node = nodeAt(graph.nodes, reference);
      return {
        ref: reference,
        dependsOn: [
          ...new Set([...Object.values(node.required), ...Object.values(node.optional)]),
        ].sort(byReference),
      };
    }),
  };
}

/** `@scope/name` 1.0.0 is scope-name-1.0.0.cdx.json, beside scope-name-1.0.0.tgz. */
export function sbomFileName(name: string, version: string): string {
  const unscoped = name.startsWith("@") ? name.slice(1) : name;
  return `${unscoped.split("/").join("-")}-${version}.cdx.json`;
}
