import type { Problem } from "./problem.ts";

export interface CompilerRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Every error the compiler reports about the clean project is a problem: there is no exemption,
 * for a file or a code, because a consumer who does not skip the check of libraries sees them all.
 * A run that failed without printing one (a crash, a bad option) fails too, with what it printed.
 */
export function typeCheckProblems(run: CompilerRun): Problem[] {
  if (run.status === 0) return [];
  // An error's explanation is on the indented lines after it; they stay with it.
  const errors = run.stdout.split(/\n(?! )/).filter((block) => /^[^\n]*\berror TS\d+:/.test(block));
  if (errors.length > 0) {
    return errors.map((line) => ({ rule: "types", message: `types do not check: ${line}` }));
  }
  const printed = `${run.stdout}${run.stderr}`.trim();
  const how =
    run.status === null
      ? "did not exit normally and printed no diagnostic"
      : `exited with ${String(run.status)} and no diagnostic`;
  return [{ rule: "types", message: `the compiler ${how}; it printed: ${printed}` }];
}
