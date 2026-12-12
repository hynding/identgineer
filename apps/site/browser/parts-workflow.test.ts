import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PARTS } from "./parts";

const WORKFLOW = readFileSync(
  fileURLToPath(new URL("../../../.github/workflows/ci.yml", import.meta.url)),
  "utf8",
);

/** The parts the browser job's matrix names, in the order it lists them. */
function matrixParts(): string[] {
  const job = WORKFLOW.slice(WORKFLOW.indexOf("\n  site-browser:\n"));
  const list = /\n {8}part:\n((?: {10}- [\w-]+\n)+)/.exec(job);
  expect(list, "the site-browser job has no part matrix").not.toBeNull();
  return (list?.[1] ?? "")
    .trim()
    .split("\n")
    .map((line) => line.replace(/^\s*- /, ""));
}

describe("the workflow's browser matrix", () => {
  it("runs every part of the browser suite, and only those, so no test is left out of CI", () => {
    const named = matrixParts();
    const missing = Object.keys(PARTS).filter((part) => !named.includes(part));
    const unknown = named.filter((part) => !(part in PARTS));
    expect({ missing, unknown }).toEqual({ missing: [], unknown: [] });
  });

  it("names each part once", () => {
    const named = matrixParts();
    expect(new Set(named).size).toBe(named.length);
  });
});
