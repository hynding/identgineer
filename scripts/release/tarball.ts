import { gunzipSync } from "node:zlib";

const BLOCK = 512;

export interface PackedManifest {
  readonly name: string;
  readonly version: string;
  readonly private?: unknown;
  readonly license?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly publishConfig?: unknown;
}

function field(block: Buffer, start: number, length: number): string {
  const text = block.toString("utf8", start, start + length);
  const end = text.indexOf("\0");
  return end === -1 ? text : text.slice(0, end);
}

/** The `path` a pax extended header gives the entry after it, if it gives one. */
function paxPath(records: string): string | undefined {
  let path: string | undefined;
  for (let rest = records; rest.length > 0;) {
    const space = rest.indexOf(" ");
    const length = Number.parseInt(rest.slice(0, space), 10);
    if (space <= 0 || !Number.isSafeInteger(length) || length <= space) {
      throw new Error("the tarball has a pax header it cannot read");
    }
    const record = rest.slice(space + 1, length - 1);
    if (record.startsWith("path=")) path = record.slice("path=".length);
    rest = rest.slice(length);
  }
  return path;
}

/** Every regular file of a gzipped tarball, by the path npm would unpack it to, in tarball order. */
function* entries(tarball: Buffer): Generator<{ path: string; body: Buffer }> {
  const tar = gunzipSync(tarball);
  let nextPath: string | undefined;
  for (let offset = 0; offset + BLOCK <= tar.length;) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) return;
    const size = Number.parseInt(field(header, 124, 12).trim() || "0", 8);
    const type = field(header, 156, 1);
    const prefix = field(header, 257, 6).startsWith("ustar") ? field(header, 345, 155) : "";
    const name = field(header, 0, 100);
    const body = tar.subarray(offset + BLOCK, offset + BLOCK + size);
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    if (type === "x") {
      nextPath = paxPath(body.toString("utf8"));
      continue;
    }
    if (type === "g") continue;
    const path = nextPath ?? (prefix === "" ? name : `${prefix}/${name}`);
    nextPath = undefined;
    if (type === "0" || type === "") yield { path, body };
  }
}

/** The bytes of one file of a gzipped tarball, or undefined when the tarball does not hold it. */
export function readTarballEntry(tarball: Buffer, path: string): Buffer | undefined {
  const found = [...entries(tarball)].filter((entry) => entry.path === path);
  if (found.length > 1) throw new Error(`the tarball holds ${path} more than once`);
  return found[0]?.body;
}

/** The package.json a registry would read from a packed tarball. */
export function readPackedManifest(tarball: Buffer): PackedManifest {
  const body = readTarballEntry(tarball, "package/package.json");
  if (body === undefined) throw new Error("the tarball holds no package/package.json");
  return JSON.parse(body.toString("utf8")) as PackedManifest;
}

/** The file name `pnpm pack` gives a package's tarball: `@scope/name` 1.0.0 is scope-name-1.0.0.tgz. */
export function tarballFileName(name: string, version: string): string {
  const unscoped = name.startsWith("@") ? name.slice(1) : name;
  return `${unscoped.split("/").join("-")}-${version}.tgz`;
}
