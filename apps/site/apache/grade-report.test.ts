import { describe, expect, it } from "vitest";
import { gradeReport } from "./grade-report";

const result = (test: string, resultName: string, modifier: number) => ({
  test,
  result: resultName,
  modifier,
});

describe("the grade's report", () => {
  it("passes when every page is A+, naming each page's score and grade", () => {
    expect(
      gradeReport([
        { path: "/", grade: { score: 145, grade: "A+", results: [] } },
        { path: "/docs/", grade: { score: 100, grade: "A+", results: [] } },
      ]),
    ).toEqual({
      passed: true,
      text: [
        "/       145 A+",
        "/docs/  100 A+",
        "Every one of the 2 pages scores A+ by MDN HTTP Observatory 1.7.2 (npm @mdn/mdn-http-observatory, published 2026-10-26), scoring algorithm 6.",
      ].join("\n"),
    });
  });

  it("fails when a page is under A+, naming the results that cost it points", () => {
    expect(
      gradeReport([
        { path: "/", grade: { score: 145, grade: "A+", results: [] } },
        {
          path: "/x/",
          grade: {
            score: 80,
            grade: "B+",
            results: [
              result("redirection", "redirection-to-https", 0),
              result("strict-transport-security", "hsts-not-implemented", -20),
            ],
          },
        },
      ]),
    ).toEqual({
      passed: false,
      text: [
        "/    145 A+",
        "/x/   80 B+  strict-transport-security: hsts-not-implemented (-20)",
        "1 of the 2 pages scores under A+.",
      ].join("\n"),
    });
  });

  it("fails a page graded A, which is under A+", () => {
    expect(gradeReport([{ path: "/", grade: { score: 95, grade: "A", results: [] } }])).toEqual({
      passed: false,
      text: "/   95 A\n1 of the 1 pages scores under A+.",
    });
  });

  it("fails when there is no page to grade", () => {
    expect(gradeReport([])).toEqual({ passed: false, text: "No page was graded." });
  });
});
