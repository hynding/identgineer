import { tmpdir } from "node:os";
import { join } from "node:path";
import { FRAMEWORKS, variantOf, type FrameworkName } from "./frameworks.ts";

type Environment = Record<string, string | undefined>;

/** Where example.ts installed and built the example of a framework, for a variant of it. */
export function exampleWork(name: FrameworkName, variant: string, env: Environment): string {
  const named = env[FRAMEWORKS[name].workVariable];
  return named === undefined || named === ""
    ? join(tmpdir(), `identgineer-${name}-example-${variant}`)
    : named;
}

export function builtExample(name: FrameworkName, env: Environment): string {
  return join(exampleWork(name, variantOf(name, env), env), "project", "dist");
}

/** The port the smoke test serves a built example on; the framework's variable lets a busy one be avoided. */
export function examplePort(name: FrameworkName, env: Environment): number {
  const { defaultPort, portVariable } = FRAMEWORKS[name];
  const text = env[portVariable];
  if (text === undefined || text === "") return defaultPort;
  const port = Number(text);
  if (!/^\d+$/.test(text) || port < 1 || port > 65535) {
    throw new Error(`${portVariable} must be a port from 1 to 65535, not ${JSON.stringify(text)}`);
  }
  return port;
}
