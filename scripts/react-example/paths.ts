import { tmpdir } from "node:os";
import { join } from "node:path";

/** The React under test, and where example.ts installed and built the example for it. */
export const REACT_MAJOR = process.env.REACT_MAJOR ?? "19";
export const BUILT_EXAMPLE = join(
  process.env.REACT_EXAMPLE_WORK ?? join(tmpdir(), `identgineer-react-example-${REACT_MAJOR}`),
  "project",
  "dist",
);
export const EXAMPLE_PORT = 5775;
