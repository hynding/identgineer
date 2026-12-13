// The errors that mean a user's compiler cannot find what a package points at. The declaration
// files Stencil generates also carry errors of other kinds (a type named but not imported), which a
// consumer who skips the check of libraries never sees; those are listed in docs/PACKAGES.md, not
// hidden here, and this gate holds the line on what it can enforce: every import resolves.
const RESOLUTION_ERRORS = [
  "TS2307",
  "TS2305",
  "TS2724",
  "TS2792",
  "TS2834",
  "TS2835",
  "TS7016",
  "TS1479",
];

export function resolutionDiagnostics(output: string): string[] {
  return output.split("\n").filter((line) => {
    const code = /error (TS\d+):/.exec(line)?.[1];
    if (code === undefined || !RESOLUTION_ERRORS.includes(code)) return false;
    const file = line.split("(")[0] ?? "";
    return !file.includes("node_modules/") || file.includes("node_modules/@identgineer/");
  });
}
