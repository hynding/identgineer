// Every value the deploy takes from outside (the workflow's inputs, the environment's settings, the
// names of the files it uploads) is held to a strict pattern before it is used, so nothing but
// plain names reaches the server, and the gate there holds them to the same patterns again.

export type Target = "site" | "backend";

/** The UTC time of the run to the second, then the first seven hex digits of the commit. */
export const RELEASE_ID = /^\d{8}T\d{6}Z-[0-9a-f]{7}$/;
/** Lower-case labels of letters and digits with hyphens inside them, one dot apart. */
const HOST_NAME =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
/** A POSIX account name, as useradd takes it. */
const USER = /^[a-z_][a-z0-9_-]{0,31}$/;
const PORT = /^[1-9]\d{0,4}$/;
/** One name in a path: plain characters, not beginning with a hyphen, and not `.` or `..`. */
const NAME = /^(?!-)(?!\.{1,2}$)[A-Za-z0-9._@+,=~-]+$/;
/** The addresses the tests serve from, which alone may be asked for over plain HTTP. */
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

function refuse(what: string, value: string): never {
  throw new Error(`${JSON.stringify(value)} is not ${what}`);
}

export function checkedReleaseId(value: string): string {
  return RELEASE_ID.test(value)
    ? value
    : refuse("a release id (such as 20261216T101500Z-0123abc)", value);
}

export function checkedTarget(value: string): Target {
  if (value === "site" || value === "backend") return value;
  return refuse("a deploy target (site or backend)", value);
}

export function checkedHost(value: string): string {
  if (IPV4.test(value)) return value;
  if (value.length <= 253 && HOST_NAME.test(value)) return value;
  return refuse("a host name or IPv4 address", value);
}

export function checkedUser(value: string): string {
  return USER.test(value) ? value : refuse("an SSH user name", value);
}

export function checkedPort(value: string): number {
  const port = PORT.test(value) ? Number(value) : 0;
  return port >= 1 && port <= 65535 ? port : refuse("a TCP port (1 to 65535)", value);
}

/** The root of an origin over HTTPS (plain HTTP only on this machine's own address). */
export function checkedBaseUrl(value: string): URL {
  if (!URL.canParse(value)) refuse("an absolute address", value);
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") refuse("an https address", value);
  if (url.username !== "" || url.password !== "") refuse("an address without credentials", value);
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "" || /[?#]/.test(value)) {
    refuse("the root address of an origin", value);
  }
  if (url.protocol === "http:" && !LOOPBACK.has(url.hostname)) {
    throw new Error(`${JSON.stringify(value)} must use https`);
  }
  return url;
}

/**
 * Characters a release's names may not hold though printable: a line or paragraph separator splits
 * the checksum line the server prints, and a bidirectional or zero-width one makes a log show a
 * name other than the one there.
 */
function isMisleading(code: number): boolean {
  return (
    (code >= 0x200b && code <= 0x200f) ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff
  );
}

/**
 * What is wrong with a name inside a release, or nothing. Any character is allowed but a control
 * character or a backslash, which sha256sum would print escaped, and the misleading ones above. A
 * release's names reach rsync's file list and sha256sum's output, never a shell or an argument, and
 * Composer's packages ship names such as "Casing rules.md", "Arrays.get().phpt" and
 * "⚡finder-test.blade.php".
 */
function releaseNameProblem(name: string): string | undefined {
  if (name === "" || name === "." || name === "..") return "a name that is empty, . or ..";
  for (let index = 0; index < name.length; index += 1) {
    const code = name.charCodeAt(index);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return "a control character";
    if (name[index] === "\\") return "a backslash";
    if (isMisleading(code)) {
      return `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
    }
  }
  return undefined;
}

/** A path inside a release, as the upload and the checksums name it: names `/` apart. */
export function checkedRelativePath(value: string): string {
  for (const name of value.split("/")) {
    const problem = releaseNameProblem(name);
    if (problem !== undefined) {
      throw new Error(`${JSON.stringify(value)} is not a release file name: it holds ${problem}`);
    }
  }
  return value;
}

/** An absolute path on this machine (the key, the known hosts), of plain names. */
export function checkedLocalPath(value: string): string {
  if (!value.startsWith("/")) refuse("an absolute path", value);
  const names = value.slice(1).split("/");
  if (names.every((name) => NAME.test(name))) return value;
  return refuse("an absolute path of plain names", value);
}
