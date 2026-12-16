// How the deploy reaches the server: ssh for the gate's operations, rsync over the same ssh for an
// upload. Each is spawned with an argument array, never through a shell. The host's key is checked
// against the known hosts given (never learned on the way), only the deploy key is offered, and
// nothing is asked interactively. Only PATH, HOME and the locale reach either program, so no secret
// in the deploy's own environment does.
import { spawn } from "node:child_process";
import { commandLine } from "./shell.ts";
import {
  checkedHost,
  checkedLocalPath,
  checkedReleaseId,
  checkedTarget,
  checkedUser,
} from "./validate.ts";

export interface SshTarget {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  /** The deploy key, written for the run alone. */
  readonly keyFile: string;
  readonly knownHostsFile: string;
}

export interface CommandResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface Transport {
  /** Runs one of the gate's operations, given as its arguments. */
  run(args: readonly string[]): Promise<CommandResult>;
  /** Uploads a folder's contents into a release folder (`<target>/releases/<id>/`). */
  upload(localDirectory: string, remotePath: string): Promise<void>;
}

const PLAIN = /^[A-Za-z0-9_./=:@%+,-]+$/;

function sshOptions(target: SshTarget): string[] {
  return [
    "-F",
    "none",
    "-i",
    checkedLocalPath(target.keyFile),
    "-o",
    "IdentitiesOnly=yes",
    "-o",
    "IdentityAgent=none",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    `UserKnownHostsFile=${checkedLocalPath(target.knownHostsFile)}`,
    "-o",
    "GlobalKnownHostsFile=/dev/null",
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=20",
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=4",
    "-p",
    String(target.port),
    "-l",
    checkedUser(target.user),
  ];
}

/** The arguments of `ssh` that run one of the gate's operations on the host. */
export function sshArguments(target: SshTarget, args: readonly string[]): string[] {
  return [...sshOptions(target), "-T", "--", checkedHost(target.host), commandLine(args)];
}

/**
 * The arguments of `rsync` that upload a folder's contents into a release: files and folders, with
 * their times, made readable by the web server, and nothing else changed on the way.
 */
export function rsyncArguments(
  target: SshTarget,
  localDirectory: string,
  remotePath: string,
  ssh: string,
): string[] {
  const [name, releases, id, end, ...rest] = remotePath.split("/");
  if (releases !== "releases" || end !== "" || rest.length > 0) {
    throw new Error(`${JSON.stringify(remotePath)} is not a release folder`);
  }
  try {
    checkedTarget(name ?? "");
    checkedReleaseId(id ?? "");
  } catch (error) {
    throw new Error(`${JSON.stringify(remotePath)} is not a release folder`, { cause: error });
  }
  // rsync splits -e on spaces itself and takes no backslash, so every part must be plain.
  const shell = [ssh, ...sshOptions(target)];
  if (!shell.every((part) => PLAIN.test(part))) {
    throw new Error(`the ssh command for rsync must be plain: ${shell.join(" ")}`);
  }
  return [
    "--recursive",
    "--times",
    "--chmod=D755,F644",
    "-e",
    shell.join(" "),
    "--",
    `${checkedLocalPath(localDirectory)}/`,
    `${checkedHost(target.host)}:${remotePath}`,
  ];
}

/** Runs a program with an argument array, its output collected, within a time limit. */
export function runProgram(
  program: string,
  args: readonly string[],
  timeoutMs: number,
  echo: boolean,
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const environment: Record<string, string> = {};
    for (const name of ["PATH", "HOME", "LANG", "LC_ALL"]) {
      const value = process.env[name];
      if (value !== undefined) environment[name] = value;
    }
    const child = spawn(program, args, {
      env: environment,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: timeoutMs,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
      if (echo) process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
      if (echo) process.stderr.write(chunk);
    });
    child.on("error", reject);
    child.on("close", (status, signal) => {
      resolve({ status: status ?? (signal === null ? 1 : 128), stdout, stderr });
    });
  });
}

export interface SshTransportOptions {
  /** The ssh program (tests give one that acts as sshd would). */
  readonly ssh?: string;
  readonly rsync?: string;
  /** How long one operation may take: a migration is the longest. */
  readonly timeoutMs?: number;
}

export class SshTransport implements Transport {
  readonly #target: SshTarget;
  readonly #ssh: string;
  readonly #rsync: string;
  readonly #timeoutMs: number;

  constructor(target: SshTarget, options: SshTransportOptions = {}) {
    this.#target = target;
    this.#ssh = options.ssh ?? "ssh";
    this.#rsync = options.rsync ?? "rsync";
    this.#timeoutMs = options.timeoutMs ?? 20 * 60_000;
  }

  run(args: readonly string[]): Promise<CommandResult> {
    return runProgram(this.#ssh, sshArguments(this.#target, args), this.#timeoutMs, false);
  }

  async upload(localDirectory: string, remotePath: string): Promise<void> {
    const args = rsyncArguments(this.#target, localDirectory, remotePath, this.#ssh);
    const result = await runProgram(this.#rsync, args, this.#timeoutMs, false);
    if (result.status !== 0) {
      throw new Error(
        `the upload to ${remotePath} failed (rsync ${String(result.status)}): ${result.stderr.trim()}`,
      );
    }
  }
}
