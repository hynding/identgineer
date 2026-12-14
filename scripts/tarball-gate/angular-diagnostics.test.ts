import { describe, expect, it } from "vitest";
import { angularCheckProblems, expectedErrors } from "./angular-diagnostics.ts";

const SOURCE = [
  'import { Component } from "@angular/core";',
  "@Component({",
  '  selector: "app-page",',
  "  template: `",
  '    <idg-input spellcheck="false" />',
  "    <!-- @ng-expect-error TS2322: spellcheck is a string -->",
  '    <idg-input [spellcheck]="false" />',
  "  `,",
  "})",
  "export class Page {}",
].join("\n");

const run = (diagnostics: object[]) => ({
  status: diagnostics.length === 0 ? 0 : 1,
  stdout: JSON.stringify(diagnostics),
  stderr: "",
});

const spellcheckError = {
  file: "page.ng.ts",
  line: 7,
  code: "TS2322",
  message: "Type 'boolean' is not assignable to type 'string'.",
};

describe("expectedErrors", () => {
  it("reads a marker in a comment of TypeScript or of HTML as an error of that code on the next line", () => {
    expect(expectedErrors(SOURCE)).toEqual(new Map([[7, "TS2322"]]));
    expect(expectedErrors("// @ng-expect-error NG8001: not imported\n<idg-input />")).toEqual(
      new Map([[2, "NG8001"]]),
    );
  });

  it("takes no marker from text that only mentions it", () => {
    expect(expectedErrors("// an @ng-expect-error needs a code\nconst a = 1;")).toEqual(new Map());
  });
});

describe("angularCheckProblems", () => {
  it("passes when every error is one a marker expects, on its line, with its code", () => {
    expect(angularCheckProblems(run([spellcheckError]), { "page.ng.ts": SOURCE })).toEqual([]);
  });

  it("fails a marker whose line compiles, naming the file, the line and the code", () => {
    expect(angularCheckProblems(run([]), { "page.ng.ts": SOURCE })).toEqual([
      { rule: "types", message: "page.ng.ts(7): expected error TS2322, and the line compiles" },
    ]);
  });

  it("fails an error of another code than the marker's, and leaves the marker unmet", () => {
    const other = { ...spellcheckError, code: "NG8002", message: "Can't bind to 'spellcheck'" };
    expect(angularCheckProblems(run([other]), { "page.ng.ts": SOURCE })).toEqual([
      {
        rule: "types",
        message: "templates do not check: page.ng.ts(7): error NG8002: Can't bind to 'spellcheck'",
      },
      { rule: "types", message: "page.ng.ts(7): expected error TS2322, and the line compiles" },
    ]);
  });

  it("fails every error that no marker expects, in a file of its own or none", () => {
    const elsewhere = { ...spellcheckError, line: 5 };
    const global = { file: null, line: null, code: "TS5023", message: "Unknown option" };
    expect(
      angularCheckProblems(run([spellcheckError, elsewhere, global]), { "page.ng.ts": SOURCE }),
    ).toEqual([
      {
        rule: "types",
        message:
          "templates do not check: page.ng.ts(5): error TS2322: Type 'boolean' is not assignable to type 'string'.",
      },
      { rule: "types", message: "templates do not check: error TS5023: Unknown option" },
    ]);
  });

  it("fails a run that printed no diagnostics, with what it printed", () => {
    expect(
      angularCheckProblems({ status: 1, stdout: "", stderr: "Cannot find module" }, {}),
    ).toEqual([
      {
        rule: "types",
        message:
          "the compiler of Angular did not report its diagnostics; it printed: Cannot find module",
      },
    ]);
  });
});
