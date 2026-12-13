import { describe, expect, it } from "vitest";
import { resolutionDiagnostics } from "./tsc-diagnostics.ts";

const OUTPUT = [
  "types.ts(2,25): error TS2307: Cannot find module '@identgineer/x/missing' or its corresponding type declarations.",
  "node_modules/@identgineer/a/dist/index.d.ts(1,15): error TS2834: Relative import paths need explicit file extensions.",
  "node_modules/@identgineer/a/dist/components.d.ts(9,24): error TS2304: Cannot find name 'Orientation'.",
  "  The relevant tag was declared here.",
  "node_modules/@stencil/core/internal/x.d.ts(1,1): error TS2307: Cannot find module 'y'.",
].join("\n");

describe("resolutionDiagnostics", () => {
  it("keeps the errors about a module or a file that cannot be found, in the checked files and in the packed ones", () => {
    expect(resolutionDiagnostics(OUTPUT)).toEqual([
      "types.ts(2,25): error TS2307: Cannot find module '@identgineer/x/missing' or its corresponding type declarations.",
      "node_modules/@identgineer/a/dist/index.d.ts(1,15): error TS2834: Relative import paths need explicit file extensions.",
    ]);
  });

  it("drops the errors a third-party package's own declarations have, and ones of other kinds", () => {
    expect(
      resolutionDiagnostics(
        "node_modules/@stencil/core/a.d.ts(1,1): error TS2307: Cannot find module 'y'.",
      ),
    ).toEqual([]);
    expect(
      resolutionDiagnostics("types.ts(1,1): error TS2322: Type 'a' is not assignable to type 'b'."),
    ).toEqual([]);
  });
});
