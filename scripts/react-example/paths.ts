import { tmpdir } from "node:os";
import { join } from "node:path";

/** The React under test, and where example.ts installed and built the example for it. */
export const REACT_MAJOR = process.env.REACT_MAJOR ?? "19";
export const BUILT_EXAMPLE = join(
  process.env.REACT_EXAMPLE_WORK ?? join(tmpdir(), `identgineer-react-example-${REACT_MAJOR}`),
  "project",
  "dist",
);
export const DEFAULT_EXAMPLE_PORT = 5775;

/** The port the smoke test serves the built example on; REACT_EXAMPLE_PORT lets a busy one be avoided. */
export function examplePort(env: Record<string, string | undefined>): number {
  const text = env.REACT_EXAMPLE_PORT;
  if (text === undefined || text === "") return DEFAULT_EXAMPLE_PORT;
  const port = Number(text);
  if (!/^\d+$/.test(text) || port < 1 || port > 65535) {
    throw new Error(
      `REACT_EXAMPLE_PORT must be a port from 1 to 65535, not ${JSON.stringify(text)}`,
    );
  }
  return port;
}

export const EXAMPLE_PORT = examplePort(process.env);
