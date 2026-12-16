// Reads the deploy's settings from its environment (the workflow's `env`, from the GitHub
// environment's variables and secret), checks each, and puts its placeholder in place of any that
// is missing. The key is held only to be written to a file; it never appears in a message.
import { createHmac, timingSafeEqual } from "node:crypto";
import { DEFAULT_PORT, PLACEHOLDERS, type SettingName } from "./settings.ts";
import { checkedBaseUrl, checkedHost, checkedPort, checkedUser } from "./validate.ts";

export type DeployEnvironment = "staging" | "production";

export interface DeployConfig {
  readonly environment: DeployEnvironment;
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly knownHosts: string;
  /** Undefined while the secret is not set. */
  readonly sshKey: string | undefined;
  readonly siteUrl: URL;
  readonly backendUrl: URL;
  /** The settings still at their placeholder. */
  readonly placeholders: readonly PlaceholderName[];
}

export type PlaceholderName = Exclude<SettingName, "DEPLOY_PORT">;

type Environment = Readonly<Record<string, string | undefined>>;

/** Top-level domains reserved for examples and tests (RFC 2606), which no deploy can serve. */
const RESERVED_HOST = /(?:^|\.)(?:example|invalid|test)$/;

function isPlaceholder(value: string): boolean {
  if (/replace[_-]me/i.test(value)) return true;
  return URL.canParse(value) && RESERVED_HOST.test(new URL(value).hostname);
}

/** A dry run unless the value is exactly `false`, as the release's `DRY_RUN` is read. */
export function dryRunFrom(value: string | undefined): boolean {
  return value !== "false";
}

function checked<T>(name: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new Error(`${name}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
}

/** Whether a hashed name (`|1|<salt>|<hash>`, as `ssh-keygen -H` writes it) is the name's. */
function hashesName(field: string, name: string): boolean {
  const [empty, kind, salt, hash, ...rest] = field.split("|");
  if (empty !== "" || kind !== "1" || salt === undefined || hash === undefined || rest.length > 0)
    return false;
  const expected = createHmac("sha1", Buffer.from(salt, "base64")).update(name).digest();
  const given = Buffer.from(hash, "base64");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function knownHostsNaming(text: string, host: string, port: number): string {
  const name = port === 22 ? host : `[${host}]:${String(port)}`;
  const names = (line: string): string[] => (line.trim().split(/\s/)[0] ?? "").split(",");
  const lines = text.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("#"));
  const naming = (line: string): boolean =>
    names(line).some((field) => field === name || hashesName(field, name));
  if (lines.some(naming)) return text;
  throw new Error(`DEPLOY_KNOWN_HOSTS has no line for ${name}, so its key could not be checked`);
}

export function readDeployConfig(environment: Environment): DeployConfig {
  const placeholders: PlaceholderName[] = [];
  const setting = (name: PlaceholderName): string | undefined => {
    const value = environment[name] ?? "";
    if (value === "" || isPlaceholder(value)) {
      placeholders.push(name);
      return undefined;
    }
    return value;
  };
  const target = environment.DEPLOY_ENVIRONMENT ?? "";
  if (target !== "staging" && target !== "production") {
    throw new Error(`DEPLOY_ENVIRONMENT: ${JSON.stringify(target)} is not staging or production`);
  }
  const host = setting("DEPLOY_HOST");
  const user = setting("DEPLOY_USER");
  const knownHosts = setting("DEPLOY_KNOWN_HOSTS");
  const sshKey = setting("DEPLOY_SSH_KEY");
  const siteUrl = setting("DEPLOY_SITE_URL");
  const backendUrl = setting("DEPLOY_BACKEND_URL");
  const portText = environment.DEPLOY_PORT ?? "";
  const port = checked("DEPLOY_PORT", () => checkedPort(portText === "" ? DEFAULT_PORT : portText));
  const checkedHostName =
    host === undefined ? PLACEHOLDERS.DEPLOY_HOST : checked("DEPLOY_HOST", () => checkedHost(host));
  return {
    environment: target,
    host: checkedHostName,
    port,
    user:
      user === undefined
        ? PLACEHOLDERS.DEPLOY_USER
        : checked("DEPLOY_USER", () => checkedUser(user)),
    knownHosts:
      knownHosts === undefined || host === undefined
        ? (knownHosts ?? PLACEHOLDERS.DEPLOY_KNOWN_HOSTS)
        : checked("DEPLOY_KNOWN_HOSTS", () => knownHostsNaming(knownHosts, checkedHostName, port)),
    sshKey,
    siteUrl: checked("DEPLOY_SITE_URL", () =>
      checkedBaseUrl(siteUrl ?? PLACEHOLDERS.DEPLOY_SITE_URL),
    ),
    backendUrl: checked("DEPLOY_BACKEND_URL", () =>
      checkedBaseUrl(backendUrl ?? PLACEHOLDERS.DEPLOY_BACKEND_URL),
    ),
    placeholders,
  };
}

/** Every reason a live run is refused now: each setting still a placeholder. */
export function liveRefusals(config: DeployConfig): string[] {
  return config.placeholders.map((name) =>
    name === "DEPLOY_SSH_KEY"
      ? "DEPLOY_SSH_KEY is not set (the deploy key, an environment secret)"
      : `${name} is still a placeholder (${PLACEHOLDERS[name]})`,
  );
}
