import { describe, expect, it } from "vitest";
import { typeCheckProblems } from "./tsc-diagnostics.ts";

describe("typeCheckProblems", () => {
  it("passes a compiler run that exited cleanly", () => {
    expect(typeCheckProblems({ status: 0, stdout: "", stderr: "" })).toEqual([]);
  });

  it("reports every error, whatever its kind and whichever file holds it", () => {
    const stdout = [
      "types.ts(2,25): error TS2307: Cannot find module '@identgineer/x/missing' or its corresponding type declarations.",
      "node_modules/@identgineer/a/dist/index.d.ts(1,15): error TS2834: Relative import paths need explicit file extensions.",
      "node_modules/@identgineer/a/dist/index.d.ts(9,24): error TS2304: Cannot find name 'Nope'.",
      "node_modules/@identgineer/a/dist/index.d.ts(10,22): error TS1109: Expression expected.",
      "  The relevant tag was declared here.",
      "node_modules/@stencil/core/internal/x.d.ts(1,1): error TS2307: Cannot find module 'y'.",
    ].join("\n");
    expect(typeCheckProblems({ status: 2, stdout, stderr: "" }).map((p) => p.message)).toEqual([
      "types do not check: types.ts(2,25): error TS2307: Cannot find module '@identgineer/x/missing' or its corresponding type declarations.",
      "types do not check: node_modules/@identgineer/a/dist/index.d.ts(1,15): error TS2834: Relative import paths need explicit file extensions.",
      "types do not check: node_modules/@identgineer/a/dist/index.d.ts(9,24): error TS2304: Cannot find name 'Nope'.",
      "types do not check: node_modules/@identgineer/a/dist/index.d.ts(10,22): error TS1109: Expression expected.\n  The relevant tag was declared here.",
      "types do not check: node_modules/@stencil/core/internal/x.d.ts(1,1): error TS2307: Cannot find module 'y'.",
    ]);
  });

  it("fails a run that exited with an error and printed none, saying what it printed", () => {
    expect(typeCheckProblems({ status: 1, stdout: "", stderr: "boom" })).toEqual([
      { rule: "types", message: "the compiler exited with 1 and no diagnostic; it printed: boom" },
    ]);
    expect(typeCheckProblems({ status: null, stdout: "", stderr: "" })[0]?.message).toContain(
      "did not exit",
    );
  });
});
