// The gate's operations (remote/deploy-gate.sh) as typed calls. Each checks its arguments before
// anything is sent, and a refusal from the server is an error naming the operation.
import { parseRemoteManifest, type Manifest, type RemoteManifest } from "./manifest.ts";
import { commandLine } from "./shell.ts";
import type { CommandResult, SshTarget, Transport } from "./transport.ts";
import { checkedReleaseId, checkedTarget, type Target } from "./validate.ts";

export interface Release {
  readonly id: string;
  /** Whether its checksums matched the deploy's own: only a sealed release can serve. */
  readonly sealed: boolean;
}

export interface ReleaseState {
  /** Whether the gate takes an upload: only through the rrsync it is given. */
  readonly upload: "rrsync" | "none";
  readonly current: string | undefined;
  readonly previous: string | undefined;
  readonly releases: readonly Release[];
}

/** The Artisan tasks the gate runs in a backend release, each one command. */
export type ArtisanTask =
  | "deployment-check"
  | "migrations-pending"
  | "backup-database"
  | "down"
  | "migrate"
  | "optimize"
  | "storage-link"
  | "up";

const STATE_LINE =
  /^(current|previous) (\S+)$|^release (\S+) (sealed|unsealed)$|^upload (rrsync|none)$/;

export class GateRemote {
  readonly #transport: Transport;

  constructor(transport: Transport) {
    this.#transport = transport;
  }

  async #call(args: readonly string[]): Promise<string> {
    const result = await this.#transport.run(args);
    if (result.status !== 0) {
      const reason = result.stderr.trim() === "" ? "" : `: ${result.stderr.trim()}`;
      throw new Error(
        `the server refused "${args.join(" ")}" (exit ${String(result.status)})${reason}`,
      );
    }
    return result.stdout;
  }

  async status(target: Target): Promise<ReleaseState> {
    const text = await this.#call(["status", checkedTarget(target)]);
    let upload: ReleaseState["upload"] = "none";
    let current: string | undefined;
    let previous: string | undefined;
    const releases: Release[] = [];
    for (const line of text.split("\n")) {
      if (line === "") continue;
      const match = STATE_LINE.exec(line);
      if (match === null)
        throw new Error(`cannot read the server's status line ${JSON.stringify(line)}`);
      if (match[5] === "rrsync") upload = "rrsync";
      else if (match[5] === "none") upload = "none";
      else if (match[1] === "current") current = checkedReleaseId(match[2] ?? "");
      else if (match[1] === "previous") previous = checkedReleaseId(match[2] ?? "");
      else releases.push({ id: checkedReleaseId(match[3] ?? ""), sealed: match[4] === "sealed" });
    }
    return { upload, current, previous, releases };
  }

  async init(target: Target): Promise<void> {
    await this.#call(["init", checkedTarget(target)]);
  }

  async prepare(target: Target, id: string): Promise<void> {
    await this.#call(["prepare", checkedTarget(target), checkedReleaseId(id)]);
  }

  upload(target: Target, id: string, directory: string): Promise<void> {
    return this.#transport.upload(
      directory,
      `${checkedTarget(target)}/releases/${checkedReleaseId(id)}/`,
    );
  }

  async checksums(target: Target, id: string): Promise<RemoteManifest> {
    return parseRemoteManifest(
      await this.#call(["checksums", checkedTarget(target), checkedReleaseId(id)]),
    );
  }

  async seal(target: Target, id: string): Promise<void> {
    await this.#call(["seal", checkedTarget(target), checkedReleaseId(id)]);
  }

  async linkShared(id: string): Promise<void> {
    await this.#call(["link-shared", checkedReleaseId(id)]);
  }

  /** Runs the task, its output in the log, and gives Artisan's exit status. */
  async artisan(id: string, task: ArtisanTask): Promise<number> {
    const result = await this.#transport.run(["artisan", checkedReleaseId(id), task]);
    for (const line of `${result.stdout}${result.stderr}`.split("\n")) {
      if (line.trim() !== "") this.onOutput(`    ${line}`);
    }
    return result.status;
  }

  async switchTo(target: Target, id: string): Promise<void> {
    await this.#call(["switch", checkedTarget(target), checkedReleaseId(id)]);
  }

  /** Points current, and previous (or none), back at the releases they were. */
  async revert(target: Target, current: string, previous: string | undefined): Promise<void> {
    const args = ["revert", checkedTarget(target), checkedReleaseId(current)];
    await this.#call(previous === undefined ? args : [...args, checkedReleaseId(previous)]);
  }

  async remove(target: Target, id: string): Promise<void> {
    await this.#call(["remove", checkedTarget(target), checkedReleaseId(id)]);
  }

  /** Where Artisan's output goes; the deploy sets it to its log. */
  onOutput: (line: string) => void = () => undefined;
}

/** The illustrative releases a dry run's server answers with, as if two were there. */
export const DRY_RUN_STATE =
  "upload rrsync\ncurrent 20000102T000000Z-0000002\nprevious 20000101T000000Z-0000001\nrelease 20000101T000000Z-0000001 sealed\nrelease 20000102T000000Z-0000002 sealed\n";

/**
 * A transport that connects to nothing: it prints each command a live run would send, and answers
 * as a server holding two releases would, every operation succeeding and a migration pending, so
 * the plan shows every step.
 */
export class DryRunTransport implements Transport {
  readonly #target: SshTarget;
  readonly #log: (line: string) => void;
  readonly #manifestOf: (directory: string) => Manifest;
  #uploaded: Manifest = new Map();

  constructor(
    target: SshTarget,
    log: (line: string) => void,
    manifestOf: (directory: string) => Manifest,
  ) {
    this.#target = target;
    this.#log = log;
    this.#manifestOf = manifestOf;
  }

  run(args: readonly string[]): Promise<CommandResult> {
    const { host, port, user } = this.#target;
    this.#log(`  ssh -p ${String(port)} -l ${user} ${host} ${commandLine(args)}`);
    const answer = (stdout: string, status = 0): Promise<CommandResult> =>
      Promise.resolve({ status, stdout, stderr: "" });
    if (args[0] === "status") return answer(DRY_RUN_STATE);
    if (args[0] === "checksums") {
      return answer([...this.#uploaded].map(([path, digest]) => `${digest}  ./${path}\n`).join(""));
    }
    if (args[0] === "artisan" && args[2] === "migrations-pending") return answer("", 2);
    return answer("");
  }

  upload(localDirectory: string, remotePath: string): Promise<void> {
    this.#uploaded = this.#manifestOf(localDirectory);
    this.#log(
      `  rsync --recursive --times --chmod=D755,F644 -e ssh ${localDirectory}/ ${this.#target.host}:${remotePath}`,
    );
    return Promise.resolve();
  }
}
