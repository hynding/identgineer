import { RULES, type Grade } from "./header-grade.ts";

export interface PageGrade {
  readonly path: string;
  readonly grade: Grade;
}

/** The least score of A+: the build fails a page under it. */
const A_PLUS = 100;

/**
 * The grade of every page as a table, each page's score and grade, and for a page under A+ every
 * result that cost it points; it passes when every page is A+ and there is at least one.
 */
export function gradeReport(pages: readonly PageGrade[]): { passed: boolean; text: string } {
  if (pages.length === 0) return { passed: false, text: "No page was graded." };
  const width = Math.max(...pages.map(({ path }) => path.length)) + 2;
  const failing = pages.filter(({ grade }) => grade.score < A_PLUS);
  const lines = pages.map(({ path, grade }) => {
    const costs = grade.results
      .filter(({ modifier }) => modifier < 0)
      .map(({ test, result, modifier }) => `${test}: ${result} (${String(modifier)})`);
    const row = `${path.padEnd(width)}${String(grade.score).padStart(3)} ${grade.grade}`;
    return grade.score < A_PLUS && costs.length > 0 ? `${row}  ${costs.join("; ")}` : row;
  });
  const summary =
    failing.length === 0
      ? `Every one of the ${String(pages.length)} pages scores A+ by ${RULES}.`
      : `${String(failing.length)} of the ${String(pages.length)} pages scores under A+.`;
  return { passed: failing.length === 0, text: [...lines, summary].join("\n") };
}
