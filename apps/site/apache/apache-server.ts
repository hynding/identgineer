import { spawn, type ChildProcess } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Where Apache and its modules are: Ubuntu's package's places, unless the environment names others. */
export interface ApacheInstall {
  readonly binary: string;
  readonly modules: string;
  /** Where the libraries it links to are, for an Apache unpacked from its package without installing it. */
  readonly libraries: string | undefined;
}

export function apacheInstall(env: NodeJS.ProcessEnv = process.env): ApacheInstall {
  return {
    binary: env.IDG_APACHE ?? "/usr/sbin/apache2",
    modules: env.IDG_APACHE_MODULES ?? "/usr/lib/apache2/modules",
    libraries: env.IDG_APACHE_LIBRARIES,
  };
}

/**
 * The modules a shared host runs a static site with: the threaded server, access rules, types,
 * headers, rewriting, folder indexes and folder listings (which the site's file turns off).
 */
export const HOST_MODULES = [
  "mpm_event",
  "authz_core",
  "mime",
  "headers",
  "rewrite",
  "dir",
  "autoindex",
] as const;

export interface ApacheOptions {
  readonly install: ApacheInstall;
  /** The built site, served as the host's document root with its `.htaccess` allowed. */
  readonly root: string;
  readonly port: number;
  readonly modules?: readonly string[];
  /** Settings of the host's own for the site's folder, as a host may add them. */
  readonly hostSettings?: readonly string[];
  /** Files of the site, by their path in it, left executable: a CGI script the host runs. */
  readonly scripts?: readonly string[];
  /**
   * The host's server or virtual-host settings, outside the site's folder section, given the path
   * the site is served from (a `<Directory>` for one of its folders, say).
   */
  readonly serverSettings?: (site: string) => readonly string[];
}

export interface RunningApache {
  readonly origin: string;
  /** What Apache logged, for a test that fails to show. */
  readonly errors: () => string;
  readonly stop: () => Promise<void>;
}

/**
 * The server's own settings, as a host's are: the site's folder may be configured by its
 * `.htaccess` in every way (`AllowOverride All`), and no type is known but those the file adds
 * (`TypesConfig` names an empty list), so a type the file forgets is missing rather than guessed.
 */
function configuration(
  install: ApacheInstall,
  root: string,
  folder: string,
  port: number,
  modules: readonly string[],
  hostSettings: readonly string[],
  serverSettings: readonly string[],
): string {
  const asRoot = process.getuid?.() === 0;
  return [
    `ServerRoot "${folder}"`,
    `PidFile "${join(folder, "apache.pid")}"`,
    `ErrorLog "${join(folder, "error.log")}"`,
    "LogLevel warn",
    `Listen 127.0.0.1:${String(port)}`,
    "ServerName 127.0.0.1",
    ...modules.map(
      (name) => `LoadModule ${name}_module "${join(install.modules, `mod_${name}.so`)}"`,
    ),
    // Apache refuses to serve as root, so a run as root (a container) serves as nobody.
    ...(asRoot ? ["User nobody", "Group nogroup"] : []),
    ...(modules.includes("mime") ? [`TypesConfig "${join(folder, "mime.types")}"`] : []),
    `DocumentRoot "${root}"`,
    `<Directory "${root}">`,
    "  AllowOverride All",
    "  Options FollowSymLinks",
    "  Require all granted",
    ...hostSettings.map((setting) => `  ${setting}`),
    "</Directory>",
    ...serverSettings,
    "",
  ].join("\n");
}

/** Resolves once something listens on the port, or rejects when the process ended or never started. */
async function listening(
  port: number,
  process: ChildProcess,
  errors: () => string,
  spawnError: () => Error | undefined,
): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const failed = spawnError();
    if (failed !== undefined) throw failed;
    if (process.exitCode !== null) throw new Error(`Apache ended at once:\n${errors()}`);
    const open = await new Promise<boolean>((resolve) => {
      const socket = connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.end();
        resolve(true);
      });
      socket.once("error", () => {
        resolve(false);
      });
    });
    if (open) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Apache did not listen on ${String(port)} within 15 s:\n${errors()}`);
}

/** Makes a copied tree readable by every user, for Apache serving as nobody. */
function readableByAll(path: string): void {
  chmodSync(path, 0o755);
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    // A link is left as it is: its target is made readable where the walk reaches it.
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) readableByAll(full);
    else chmodSync(full, 0o644);
  }
}

/**
 * Runs a real Apache over a copy of the built site, as a shared host serves it: its own server
 * settings (`configuration`), the site's `.htaccess` doing the rest. The copy is in a folder of its
 * own, which `stop` removes with the server.
 */
export async function startApache({
  install,
  root,
  port,
  modules = HOST_MODULES,
  hostSettings = [],
  scripts = [],
  serverSettings = () => [],
}: ApacheOptions): Promise<RunningApache> {
  const folder = mkdtempSync(join(tmpdir(), "site-apache-"));
  const site = join(folder, "www");
  // A relative link stays relative, so it points into the copy as it did into the site.
  cpSync(root, site, { recursive: true, verbatimSymlinks: true });
  readableByAll(folder);
  for (const script of scripts) chmodSync(join(site, script), 0o755);
  writeFileSync(join(folder, "mime.types"), "");
  writeFileSync(
    join(folder, "apache.conf"),
    configuration(install, site, folder, port, modules, hostSettings, serverSettings(site)),
  );
  const child = spawn(install.binary, ["-f", join(folder, "apache.conf"), "-D", "FOREGROUND"], {
    env: {
      ...(install.libraries === undefined ? {} : { LD_LIBRARY_PATH: install.libraries }),
      PATH: process.env.PATH ?? "",
    },
    stdio: ["ignore", "ignore", "pipe"],
    // A group of its own: the prefork server stops by signalling its whole group, which would
    // otherwise be this process's too.
    detached: true,
  });
  let output = "";
  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  const errors = (): string => {
    let log = "";
    try {
      log = readFileSync(join(folder, "error.log"), "utf8");
    } catch {
      // No log yet: Apache ended before it opened one.
    }
    return `${output}${log}`;
  };
  let spawnError: Error | undefined;
  // A binary that cannot be run is reported as an error, with no exit to wait for.
  const ended = new Promise<void>((resolve) => {
    child.once("exit", () => {
      resolve();
    });
    child.once("error", (error) => {
      spawnError = new Error(
        `Apache could not be started from ${install.binary}: ${error.message}`,
      );
      resolve();
    });
  });
  try {
    await listening(port, child, errors, () => spawnError);
  } catch (error) {
    if (child.exitCode === null && spawnError === undefined) child.kill("SIGTERM");
    await ended;
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    errors,
    stop: async () => {
      if (child.exitCode === null) child.kill("SIGTERM");
      await ended;
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
