// The files of a release by path and SHA-256. The deploy lists the tree it uploads, has the gate on
// the server list the release it received (sha256sum's own output), and switches to it only when the
// two are the same file for file: the site's pages name each script and style by its integrity, so
// a byte changed on the way would break them.
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkedRelativePath } from "./validate.ts";

/** Each file's path inside the release, `/` apart, with its SHA-256 in hex. */
export type Manifest = ReadonlyMap<string, string>;

/** A remote manifest: the files, and any link the server holds where a file was expected. */
export interface RemoteManifest {
  readonly files: Manifest;
  readonly links: readonly string[];
}

function sortedMap(entries: Iterable<readonly [string, string]>): Map<string, string> {
  return new Map([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function localManifest(directory: string): Manifest {
  const entries: [string, string][] = [];
  const visit = (relative: string): void => {
    for (const raw of readdirSync(join(directory, relative), { encoding: "buffer" })) {
      const name = raw.toString("utf8");
      if (!Buffer.from(name, "utf8").equals(raw)) {
        throw new Error(
          `a name in ${JSON.stringify(relative === "" ? "." : relative)} is not UTF-8 (${raw.toString("hex")}): rename it before releasing`,
        );
      }
      const path = relative === "" ? name : `${relative}/${name}`;
      const stats = lstatSync(join(directory, path));
      if (stats.isSymbolicLink()) {
        throw new Error(`${path} is a link: a release is uploaded as plain files and folders`);
      }
      checkedRelativePath(path);
      if (stats.isDirectory()) visit(path);
      else if (stats.isFile()) {
        const digest = createHash("sha256").update(readFileSync(join(directory, path)));
        entries.push([path, digest.digest("hex")]);
      } else throw new Error(`${path} is neither a file nor a folder`);
    }
  };
  visit("");
  if (entries.length === 0) throw new Error(`${directory} holds no file to release`);
  return sortedMap(entries);
}

const FILE_LINE = /^([0-9a-f]{64}) {2}\.\/(.+)$/;
const LINK_LINE = /^link \.\/(.+)$/;

/** What the gate's `checksums` prints: sha256sum's line for each file, `link ./<path>` for a link. */
export function parseRemoteManifest(text: string): RemoteManifest {
  const files: [string, string][] = [];
  const links: string[] = [];
  const seen = new Set<string>();
  const once = (path: string): string => {
    if (seen.has(path)) throw new Error(`the server listed ${JSON.stringify(path)} twice`);
    seen.add(path);
    return checkedRelativePath(path);
  };
  for (const line of text.split("\n")) {
    if (line === "") continue;
    const file = FILE_LINE.exec(line);
    const link = LINK_LINE.exec(line);
    if (file !== null) files.push([once(file[2] ?? ""), file[1] ?? ""]);
    else if (link !== null) links.push(once(link[1] ?? ""));
    else throw new Error(`cannot read the server's checksum line ${JSON.stringify(line)}`);
  }
  return { files: sortedMap(files), links: links.sort() };
}

/** Every difference between the release and what the server holds; none when they match. */
export function compareManifests(local: Manifest, remote: RemoteManifest): string[] {
  const paths = [...new Set([...local.keys(), ...remote.files.keys()])].sort();
  const differences = paths.flatMap((path) => {
    const mine = local.get(path);
    const theirs = remote.files.get(path);
    if (mine === undefined) return [`${path} is on the server but not in the release`];
    if (theirs === undefined) return [`${path} is missing on the server`];
    return mine === theirs ? [] : [`${path} differs on the server`];
  });
  return [...differences, ...remote.links.map((path) => `${path} is a link on the server`)];
}

/** One SHA-256 over the whole manifest, which the build job hands the deploy job. */
export function manifestDigest(manifest: Manifest): string {
  const hash = createHash("sha256");
  for (const [path, digest] of sortedMap(manifest)) hash.update(`${digest}  ${path}\n`);
  return hash.digest("hex");
}
