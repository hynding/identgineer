// What the compiler of Angular reports about the consumer's components, with their templates checked
// strictly. A template has no `@ts-expect-error`, so a line that must fail says so on the line before
// it, in a comment of TypeScript or of HTML: `<!-- @ng-expect-error TS2322: why -->`. The line after
// must then hold an error of that code, and a marker whose line compiles fails the gate, as an unused
// `@ts-expect-error` does.
import type { CompilerRun } from "./tsc-diagnostics.ts";
import type { Problem } from "./problem.ts";

/** One diagnostic of the compiler of Angular, as the check script prints it. */
export interface AngularDiagnostic {
  /** The file's name, relative to the consumer project. */
  readonly file: string | null;
  readonly line: number | null;
  /** `TS2322`, or `NG8001` for one of Angular's own. */
  readonly code: string;
  readonly message: string;
}

/**
 * Run in the consumer project with the compiler's entry and a tsconfig: it type-checks the files and
 * their templates (nothing is written) and prints the errors as JSON. Angular's own codes are negative
 * in the compiler (-998001 is NG8001), and are printed as Angular writes them.
 */
export const ANGULAR_CHECK_SCRIPT = `
import { relative } from "node:path";
const { readConfiguration, performCompilation } = await import(process.argv[2]);
const config = readConfiguration(process.argv[3]);
const { diagnostics } = performCompilation({ rootNames: config.rootNames, options: config.options });
const text = (message) => (typeof message === "string" ? message : message.messageText);
console.log(JSON.stringify(diagnostics.filter((d) => d.category === 1).map((d) => {
  const at = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : undefined;
  return {
    file: d.file ? relative(process.cwd(), d.file.fileName) : null,
    line: at ? at.line + 1 : null,
    code: d.code < 0 ? "NG" + String(-d.code).slice(2) : "TS" + String(d.code),
    message: text(d.messageText).split("\\n")[0],
  };
})));
`;

const MARKER = /@ng-expect-error ((?:TS|NG)\d+)\b/;

/** The errors a file says it must have: by the line that must hold one, the code it must have. */
export function expectedErrors(text: string): Map<number, string> {
  const expected = new Map<number, string>();
  text.split("\n").forEach((line, index) => {
    const code = MARKER.exec(line)?.[1];
    // Lines count from one, and the marker is about the line after it.
    if (code !== undefined) expected.set(index + 2, code);
  });
  return expected;
}

function located(diagnostic: AngularDiagnostic): string {
  const where =
    diagnostic.file === null ? "" : `${diagnostic.file}(${String(diagnostic.line ?? 0)}): `;
  return `${where}error ${diagnostic.code}: ${diagnostic.message}`;
}

/**
 * Every error the compiler reports is a problem unless a marker expects it, and every marker that no
 * error of its code meets is one too. A run that printed no diagnostics as JSON failed in some other
 * way (a crash, a bad option), and fails with what it printed.
 */
export function angularCheckProblems(
  run: CompilerRun,
  sources: Readonly<Record<string, string>>,
): Problem[] {
  let diagnostics: AngularDiagnostic[];
  try {
    diagnostics = JSON.parse(run.stdout) as AngularDiagnostic[];
  } catch {
    const printed = `${run.stdout}${run.stderr}`.trim();
    return [
      {
        rule: "types",
        message: `the compiler of Angular did not report its diagnostics; it printed: ${printed}`,
      },
    ];
  }
  const problems: Problem[] = [];
  const met = new Set<string>();
  for (const diagnostic of diagnostics) {
    const source = diagnostic.file === null ? undefined : sources[diagnostic.file];
    const expected =
      source === undefined || diagnostic.line === null
        ? undefined
        : expectedErrors(source).get(diagnostic.line);
    if (expected === diagnostic.code) {
      met.add(`${diagnostic.file ?? ""}:${String(diagnostic.line)}`);
      continue;
    }
    problems.push({ rule: "types", message: `templates do not check: ${located(diagnostic)}` });
  }
  for (const [file, text] of Object.entries(sources)) {
    for (const [line, code] of expectedErrors(text)) {
      if (met.has(`${file}:${String(line)}`)) continue;
      problems.push({
        rule: "types",
        message: `${file}(${String(line)}): expected error ${code}, and the line compiles`,
      });
    }
  }
  return problems;
}
